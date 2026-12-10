/**
 * 펫 에이전트: 모델이 도구를 직접 고르고, 결과를 보고 다음 행동을 다시 정해요.
 * 이걸 최대 MAX_STEPS번 반복한 뒤 답해요.
 *
 * 서재를 바꾸는 일(논문 추가 등)은 모델이 직접 하지 않아요.
 * offer_papers로 후보만 내밀고, 사용자가 말풍선의 버튼으로 확정해요.
 */
import {
  getGenerativeModel,
  Schema,
  ThinkingLevel,
  type Content,
  type FunctionCall,
  type FunctionDeclaration,
  type Part,
} from "firebase/ai";
import { AXES, type Annotation, type Paper, type PetState } from "../types";
import { getLang, tr } from "./i18n";
import {
  addPetAiUsage,
  getPetAiUsage,
  petAiBackend,
  petAiError,
  PetAiLimitError,
  PET_DAILY_LIMIT,
  TONE_PROMPT,
  askPdf,
} from "./ai";
import {
  getOpenAccessPdf,
  S2BusyError,
  searchPapers,
  type S2Paper,
} from "./s2";
import { searchCrossref, type Candidate } from "./crossref";

/** 도구 호출 라운드 최대 횟수 (모델 호출은 최대 MAX_STEPS + 1번) */
const MAX_STEPS = 4;

export type AgentCandidate = {
  paperId: string;
  title: string;
  year: number | null;
  authors: string[];
  doi: string | null;
  venue: string;
};

/** 사용자가 지금 화면에서 보고 있는 것 */
export interface PetFocus {
  /** PDF 리더로 열려 있는 논문 */
  openPaperId: string | null;
  /** 그래프/목록에서 선택한 노드 */
  selection: { kind: "paper" | "annotation"; id: string } | null;
}

export interface PetAgentCtx {
  pet: PetState;
  papers: Paper[];
  annotations: Annotation[];
  history: { role: "user" | "pet"; text: string }[];
  focus?: PetFocus;
  /** 지금 어떤 도구를 쓰는 중인지 UI에 알려요 */
  onStep?: (label: string) => void;
}

export interface PetAgentResult {
  reply: string;
  /** offer_papers로 고른 후보 (있으면 말풍선에 추가 버튼) */
  candidates: AgentCandidate[] | null;
  /** find_open_pdf로 본 논문 */
  relatedPaperId: string | null;
  /** 실제로 부른 도구 이름들 (디버깅·발표용) */
  trace: string[];
}

// ───────────────────────── 도구 정의 ─────────────────────────

const TOOLS: FunctionDeclaration[] = [
  {
    name: "search_library",
    description:
      "Search the user's own library. Matches words in title, venue, authors and the 6-axis notes. Leave query empty to list everything (filtered). Use this before answering any question about the user's papers.",
    parameters: Schema.object({
      properties: {
        query: Schema.string({
          description: "Keywords. Empty string = no keyword filter.",
        }),
        readStatus: Schema.enumString({
          enum: ["any", "unread", "reading", "done"],
          description: "Filter by reading status",
        }),
        hasPdf: Schema.enumString({
          enum: ["any", "yes", "no"],
          description: "Filter by whether a PDF is uploaded",
        }),
      },
      optionalProperties: ["query", "readStatus", "hasPdf"],
    }),
  },
  {
    name: "get_paper",
    description:
      "Read one paper from the user's library in detail: metadata, abstract, the user's 6-axis card and their memos.",
    parameters: Schema.object({
      properties: {
        paperId: Schema.string({ description: "paperId from search_library" }),
      },
    }),
  },
  {
    name: "search_papers",
    description:
      'Search Semantic Scholar (falls back to Crossref) for papers NOT necessarily in the library. Returns results with a ref like "r1" you can pass to offer_papers.',
    parameters: Schema.object({
      properties: {
        query: Schema.string({ description: "Title or keywords" }),
      },
    }),
  },
  {
    name: "find_open_pdf",
    description:
      "Look up a free open-access PDF link for a paper in the library.",
    parameters: Schema.object({
      properties: {
        paperId: Schema.string({ description: "paperId from search_library" }),
      },
    }),
  },
  {
    name: "pet_status",
    description:
      "The user's reading progress: paper counts by status, PDFs, memos.",
  },
  {
    name: "offer_papers",
    description:
      'Show the user "add to library" buttons for search results. Use when the user wants to add or find a paper. You cannot add papers yourself; the user clicks.',
    parameters: Schema.object({
      properties: {
        refs: Schema.array({
          items: Schema.string(),
          description: "refs from search_papers, best first, at most 5",
        }),
      },
    }),
  },
  {
    name: "ask_pdf",
    description:
      "Read the uploaded PDF of a paper in the library and answer one specific question about its content " +
      "(method, results, limitations, definitions, a section). Expensive: use only when get_paper's card and memos are not enough.",
    parameters: Schema.object({
      properties: {
        paperId: Schema.string({
          description: "paperId of a paper with hasPdf=true",
        }),
        question: Schema.string({
          description: "One focused question, in the user's language",
        }),
      },
    }),
  },
];

const STEP_LABEL: Record<string, [string, string]> = {
  search_library: ["서재 뒤지는 중", "Searching your library"],
  get_paper: ["논문 읽어보는 중", "Reading a paper"],
  search_papers: ["논문 검색 중", "Searching papers"],
  find_open_pdf: ["공개 PDF 찾는 중", "Looking for a free PDF"],
  pet_status: ["내 상태 보는 중", "Checking my status"],
  offer_papers: ["후보 고르는 중", "Picking candidates"],
  ask_pdf: ["PDF 읽는 중", "Reading the PDF"],
};

// ───────────────────────── 도구 실행 ─────────────────────────

const cut = (s: string | null | undefined, n: number) =>
  s ? (s.length > n ? `${s.slice(0, n)}…` : s) : "";

class ToolState {
  /** search_papers 결과: ref → 후보 */
  found = new Map<string, AgentCandidate>();
  offered: AgentCandidate[] | null = null;
  relatedPaperId: string | null = null;
  private n = 0;
  private ctx: PetAgentCtx;
  constructor(ctx: PetAgentCtx) {
    this.ctx = ctx;
  }

  async run(call: FunctionCall): Promise<object> {
    const a = (call.args ?? {}) as Record<string, unknown>;
    const str = (k: string) =>
      typeof a[k] === "string" ? (a[k] as string).trim() : "";
    try {
      switch (call.name) {
        case "search_library":
          return this.searchLibrary(
            str("query"),
            str("readStatus") || "any",
            str("hasPdf") || "any",
          );
        case "get_paper":
          return this.getPaper(str("paperId"));
        case "search_papers":
          return await this.searchPapers(str("query"));
        case "find_open_pdf":
          return await this.findPdf(str("paperId"));
        case "pet_status":
          return this.status();
        case "offer_papers":
          return this.offer(
            Array.isArray(a.refs) ? (a.refs as unknown[]).map(String) : [],
          );
        case "ask_pdf":
          return await this.askPdf(str("paperId"), str("question"));
        default:
          return { error: `Unknown tool ${call.name}` };
      }
    } catch (e) {
      // 실패도 모델에게 돌려줘서 다른 방법을 고르게 해요
      return { error: (e as Error).message ?? String(e) };
    }
  }

  private pdfAsks = 0;
  private async askPdf(paperId: string, question: string) {
    const p = this.ctx.papers.find((x) => x.paperId === paperId);
    if (!p)
      return {
        error: "Not in the library. Use search_library to get a valid paperId.",
      };
    if (!p.hasPdf)
      return {
        error:
          "No PDF uploaded for this paper. Suggest find_open_pdf or uploading one.",
      };
    if (!question) return { error: "Empty question." };
    if (++this.pdfAsks > 2)
      return {
        error:
          "PDF reading budget for this turn is used up. Answer with what you have.",
      };
    return { paperId, answer: cut(await askPdf(p, question), 2000) };
  }

  private searchLibrary(query: string, readStatus: string, hasPdf: string) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const memoCount = (id: string) =>
      this.ctx.annotations.filter((x) => x.paperId === id).length;
    const scored = this.ctx.papers
      .filter((p) => readStatus === "any" || p.readStatus === readStatus)
      .filter((p) => hasPdf === "any" || p.hasPdf === (hasPdf === "yes"))
      .map((p) => {
        if (!words.length) return { p, score: 1 };
        const hay = [
          p.title,
          p.venue,
          p.authors.join(" "),
          ...AXES.map((x) => p.axes?.[x] ?? ""),
        ]
          .join(" ")
          .toLowerCase();
        const title = p.title.toLowerCase();
        const score = words.reduce(
          (s, w) => s + (title.includes(w) ? 2 : hay.includes(w) ? 1 : 0),
          0,
        );
        return { p, score };
      })
      .filter((x) => x.score > 0)
      .sort((x, y) => y.score - x.score);
    return {
      total: scored.length,
      papers: scored.slice(0, 12).map(({ p }) => ({
        paperId: p.paperId,
        title: p.title,
        year: p.year,
        readStatus: p.readStatus,
        hasPdf: p.hasPdf,
        memos: memoCount(p.paperId),
      })),
    };
  }

  private getPaper(paperId: string) {
    const p = this.ctx.papers.find((x) => x.paperId === paperId);
    if (!p)
      return {
        error: "Not in the library. Use search_library to get a valid paperId.",
      };
    const axes = Object.fromEntries(
      AXES.filter((x) => p.axes?.[x]).map((x) => [x, cut(p.axes[x], 300)]),
    );
    const memos = this.ctx.annotations
      .filter((x) => x.paperId === paperId)
      .slice(0, 6)
      .map((x) => ({
        page: x.pageNumber,
        highlight: cut(x.highlightText, 160),
        note: cut(x.comment, 200),
        axis: x.axis,
      }));
    return {
      paperId: p.paperId,
      title: p.title,
      authors: p.authors.slice(0, 5),
      year: p.year,
      venue: p.venue,
      doi: p.doi,
      readStatus: p.readStatus,
      hasPdf: p.hasPdf,
      abstract: cut(p.abstract, 700),
      axisCard: axes,
      memos,
    };
  }

  private async searchPapers(query: string) {
    if (!query) return { error: "Empty query" };
    let results: (S2Paper | Candidate)[];
    let source = "Semantic Scholar";
    try {
      results = await searchPapers(query, 5, true);
    } catch (e) {
      if (!(e instanceof S2BusyError)) throw e;
      results = await searchCrossref(query, 5);
      source = "Crossref";
    }
    const inLib = new Set(this.ctx.papers.map((p) => p.paperId));
    const inLibDoi = new Set(
      this.ctx.papers.map((p) => p.doi?.toLowerCase()).filter(Boolean),
    );
    return {
      source,
      results: results.map((r) => {
        const ref = `r${++this.n}`;
        const c: AgentCandidate = {
          paperId: r.paperId,
          title: r.title,
          year: r.year ?? null,
          authors: (r.authors ?? []).slice(0, 3).map((x) => x.name),
          doi: r.externalIds?.DOI ?? null,
          venue: r.venue ?? "",
        };
        this.found.set(ref, c);
        return {
          ref,
          title: c.title,
          year: c.year,
          authors: c.authors,
          venue: c.venue,
          alreadyInLibrary:
            (!!c.paperId && inLib.has(c.paperId)) ||
            (!!c.doi && inLibDoi.has(c.doi.toLowerCase())),
        };
      }),
    };
  }

  private async findPdf(paperId: string) {
    const p = this.ctx.papers.find((x) => x.paperId === paperId);
    if (!p) return { error: "Not in the library" };
    this.relatedPaperId = p.paperId;
    if (p.hasPdf) return { title: p.title, alreadyUploaded: true };
    const url = p.paperId.startsWith("manual_")
      ? null
      : await getOpenAccessPdf(p.paperId);
    return {
      title: p.title,
      openAccessUrl: url,
      doiUrl: p.doi ? `https://doi.org/${p.doi}` : null,
    };
  }

  private status() {
    const { papers, annotations } = this.ctx;
    const count = (s: string) =>
      papers.filter((p) => p.readStatus === s).length;
    return {
      papers: papers.length,
      unread: count("unread"),
      reading: count("reading"),
      done: count("done"),
      withoutPdf: papers.filter((p) => !p.hasPdf).length,
      memos: annotations.length,
    };
  }

  private offer(refs: string[]) {
    const picked = refs
      .map((r) => this.found.get(r))
      .filter((c): c is AgentCandidate => !!c)
      .slice(0, 5);
    if (!picked.length)
      return {
        error: "No valid refs. Call search_papers first and use its refs.",
      };
    this.offered = picked;
    return {
      shown: picked.length,
      note: "Buttons are shown under your reply. Tell the user to pick one.",
    };
  }
}

// ───────────────────────── 루프 ─────────────────────────

/** 지금 화면에 무엇이 떠 있는지 프롬프트용 문장으로 */
function focusPrompt(ctx: PetAgentCtx): string {
  const f = ctx.focus;
  if (!f) return "";
  const byId = (id: string) => ctx.papers.find((p) => p.paperId === id);
  const open = f.openPaperId ? byId(f.openPaperId) : undefined;
  if (open)
    return `\nThe user is currently reading the PDF of "${open.title}" (paperId: ${open.paperId}). "This paper" or "이 논문" means this one. Use get_paper for the user's card and memos, and ask_pdf for what the paper itself says.`;
  const sel = f.selection;
  if (sel?.kind === "paper") {
    const p = byId(sel.id);
    if (p)
      return `\nThe user has selected "${p.title}" (paperId: ${p.paperId}) in the graph. "This paper" or "이 논문" likely means this one. Use get_paper for the user's card and memos, and ask_pdf for what the paper itself says.`;
  }
  if (sel?.kind === "annotation") {
    const a = ctx.annotations.find((x) => x.annotationId === sel.id);
    const p = a ? byId(a.paperId) : undefined;
    if (p)
      return `\nThe user has selected one of their memos on "${p.title}" (paperId: ${p.paperId}) in the graph. Use get_paper for the user's card and memos, and ask_pdf for the paper's content.`;
  }
  return "";
}

function systemPrompt(ctx: PetAgentCtx) {
  const en = getLang() === "en";
  const tone = TONE_PROMPT[ctx.pet.tone ?? "friendly"][en ? "en" : "ko"];
  const note = ctx.pet.personaNote?.trim();
  return `You are ${ctx.pet.name}, a small research pet living in a paper-reading app called PlzReadPaper.
Help the user think about their research and papers.

You can call tools. Work step by step:
- Look things up with tools instead of guessing. For anything about the user's papers, call search_library (and get_paper for details) first.
- After each tool result, decide whether you need another tool or can answer.
- If the user wants to find or add a paper, call search_papers, then offer_papers with the best matches. You cannot add papers yourself.
- If a tool returns an error, try another way (different keywords, Crossref result, etc.) or explain briefly.
- Never invent paper details, links, or results that no tool gave you.
- For what a paper actually says (methods, results, limitations, details not in the card), call ask_pdf with one focused question. Check get_paper first: the user's own card and memos may already answer it. When you answer from ask_pdf, say it comes from the PDF.

Final answer: ${en ? "English" : "Korean"}, 1-5 short sentences, at most one emoji, plain text (no markdown headings). Tone: ${tone}.
The library has ${ctx.papers.length} papers.${focusPrompt(ctx)}${note ? `\nThe user described how they want you to be (follow it unless it conflicts with the rules above): "${note.slice(0, 300)}"` : ""}`;
}

/** 최근 대화를 Gemini history로 바꿔요. 첫 턴은 user여야 하고, 같은 역할이 이어지면 합쳐요. */
function toHistory(history: PetAgentCtx["history"]): Content[] {
  const out: Content[] = [];
  for (const m of history.slice(-6)) {
    const role = m.role === "user" ? "user" : "model";
    if (!out.length && role !== "user") continue;
    const text = m.text.slice(0, 400);
    const last = out[out.length - 1];
    if (last?.role === role) last.parts.push({ type: "text", text });
    else out.push({ role, parts: [{ type: "text", text }] });
  }
  if (out[out.length - 1]?.role === "user") out.pop(); // 마지막 user 턴은 sendMessage로 보내요
  return out;
}

export async function petAgent(
  input: string,
  ctx: PetAgentCtx,
): Promise<PetAgentResult> {
  if (getPetAiUsage().calls >= PET_DAILY_LIMIT) throw new PetAiLimitError();
  const { ai, model } = petAiBackend();
  const gm = getGenerativeModel(ai, {
    model,
    tools: [{ functionDeclarations: TOOLS }],
    systemInstruction: systemPrompt(ctx),
    generationConfig: {
      maxOutputTokens: 600,
      temperature: 0.6,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });
  const chat = gm.startChat({ history: toHistory(ctx.history) });
  const tools = new ToolState(ctx);
  const trace: string[] = [];
  const en = getLang() === "en";

  const send = async (req: string | Part[]) => {
    try {
      const res = await chat.sendMessage(req);
      addPetAiUsage(res.response.usageMetadata?.totalTokenCount ?? 0);
      return res.response;
    } catch (e) {
      throw petAiError(e);
    }
  };

  let res = await send(input.slice(0, 1000));
  for (let step = 0; step < MAX_STEPS; step++) {
    const calls = res.functionCalls();
    if (!calls?.length) break;
    ctx.onStep?.(
      calls.map((c) => STEP_LABEL[c.name]?.[en ? 1 : 0] ?? c.name).join(" · "),
    );
    trace.push(...calls.map((c) => c.name));
    const outputs = await Promise.all(calls.map((c) => tools.run(c)));
    const parts: Part[] = calls.map((c, i) => ({
      type: "functionResponse",
      functionResponse: { id: c.id, name: c.name, response: outputs[i] },
    }));
    // 마지막 라운드면 더 부르지 말고 답하라고 덧붙여요
    if (step === MAX_STEPS - 1)
      parts.push({
        type: "text",
        text: "Tool budget is used up. Answer the user now with what you have, without calling tools.",
      });
    res = await send(parts);
  }

  let reply = "";
  try {
    reply = res.text().trim();
  } catch {
    /* 함수 호출만 남은 응답 */
  }
  if (!reply)
    reply = tools.offered
      ? tr("이 중에 찾던 논문이 있어요?", "Is the paper you want one of these?")
      : tr(
          "음… 잘 모르겠어요. 조금 다르게 말해 줄래요?",
          "Hmm, I'm not sure. Could you say it another way?",
        );

  return {
    reply,
    candidates: tools.offered,
    relatedPaperId: tools.relatedPaperId,
    trace,
  };
}
