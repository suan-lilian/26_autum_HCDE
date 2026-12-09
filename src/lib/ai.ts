/**
 * Firebase AI Logic(Gemini)로 PDF를 읽고 6축 카드 초안을 만들어요.
 * 브라우저에서 바로 부르지만 API 키는 Firebase가 서버 쪽에서 관리해요(Cloud Function 불필요).
 * Firebase 콘솔 → AI Logic → 설정에서 "Vertex AI Gemini API"를 켜야 동작해요.
 */
import {
  AgentPlatformBackend,
  getAI,
  getGenerativeModel,
  Schema,
  ThinkingLevel,
} from "firebase/ai";
import { getBlob, ref as storageRef } from "firebase/storage";
import { app, storage } from "../firebase";
import { AXES, AXIS_META, type Axis, type Paper, type PetTone } from "../types";
import { getLang, tr } from "./i18n";

const MODEL = "gemini-3.5-flash";
const LOCATION = "global";

let model: ReturnType<typeof getGenerativeModel> | null = null;
function getModel() {
  if (!model) {
    // Vertex AI(Agent Platform) 경로: Google Cloud 결제 계정으로 청구돼서 $300 무료 크레딧을 써요.
    // (Gemini Developer API 경로는 AI Studio 선불 크레딧이 따로 있어야 해서 쓰지 않아요.)
    const ai = getAI(app, { backend: new AgentPlatformBackend(LOCATION) });
    model = getGenerativeModel(ai, {
      model: MODEL,
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: Schema.object({
          properties: Object.fromEntries(
            AXES.map((a) => [
              a,
              Schema.string({ description: AXIS_META[a].hint }),
            ]),
          ),
        }),
      },
    });
  }
  return model;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

const PROMPT_KO = `첨부한 논문 PDF를 읽고, 문헌 정리용 6축 카드 초안을 한국어로 써 주세요.
각 칸은 1~3문장으로, 논문에 실제로 쓰인 내용만 근거로 하세요. 논문에서 찾을 수 없으면 "논문에서 찾지 못함"이라고 쓰세요.
- novelty: 이 논문이 새롭게 제시한 것
- significance: 왜 중요한지
- gap: 기존 연구의 어떤 빈틈(문헌 갭)을 짚었는지
- approach: 그 빈틈을 어떤 방법으로 메웠는지
- results: 무엇을 밝혀냈는지(주요 결과)
- data: 어떤 데이터·참여자·자료를 썼는지`;

const PROMPT_EN = `Read the attached paper PDF and draft a 6-axis literature-review card in English.
Write 1-3 sentences per field, based only on what the paper actually says. If the paper doesn't say, write "Not found in the paper".
- novelty: what this paper newly contributes
- significance: why it matters
- gap: which gap in prior work it addresses
- approach: how it fills that gap
- results: what it found (main results)
- data: what data, participants, or materials it used`;

export async function draftAxesFromPdf(
  paper: Paper,
): Promise<Partial<Record<Axis, string>>> {
  if (!paper.pdfPath) throw new Error(tr("PDF가 없어요.", "No PDF."));
  const blob = await getBlob(storageRef(storage, paper.pdfPath));
  if (blob.size > 18 * 1024 * 1024)
    throw new Error(tr("PDF가 18MB보다 커서 AI가 읽을 수 없어요.", "The PDF is over 18 MB, too large for the AI to read."));
  const data = await blobToBase64(blob);
  let text: string;
  try {
    const res = await getModel().generateContent([
      { type: "inlineData", inlineData: { mimeType: "application/pdf", data } },
      getLang() === "en" ? PROMPT_EN : PROMPT_KO, // 지금 언어로 초안을 써요
    ]);
    text = res.response.text();
  } catch (e) {
    const m = (e as Error).message ?? "";
    if (
      /api-not-enabled|api-not-enable|AI Logic|firebasevertexai|PERMISSION_DENIED|403/i.test(
        m,
      )
    )
      throw new Error(
        tr(
          "Firebase 콘솔 → AI Logic → 설정에서 Vertex AI Gemini API를 먼저 켜 주세요.",
          "Turn on the Vertex AI Gemini API first: Firebase console → AI Logic → Settings.",
        ),
      );
    if (/429|quota|RESOURCE_EXHAUSTED/i.test(m))
      throw new Error(
        tr("Gemini 사용량 한도에 걸렸어요. 잠시 후 다시 시도해 주세요.", "Hit the Gemini usage limit. Try again in a moment."),
      );
    throw new Error(tr(`AI 초안을 만들지 못했어요: ${m}`, `Couldn't create the AI draft: ${m}`));
  }
  const parsed = JSON.parse(text) as Record<string, unknown>;
  const out: Partial<Record<Axis, string>> = {};
  for (const a of AXES)
    if (typeof parsed[a] === "string" && parsed[a])
      out[a] = (parsed[a] as string).trim();
  return out;
}

// ───────────────────────── 펫 대화 (Gemini) ─────────────────────────
// 규칙으로 못 알아들은 말만 Gemini가 받아요. 비용이 새지 않게:
//  - 생각(thinking) 최소, 답은 최대 400토큰
//  - 최근 대화 6개 + 서재 요약(논문 제목 최대 15개)만 보내요
//  - 하루 PET_DAILY_LIMIT번까지만 (브라우저 localStorage 기준). 넘으면 규칙 기반 안내로 돌아가요.
export const PET_DAILY_LIMIT = 40;
const USAGE_KEY = "petAiUsage";

type Usage = { day: string; calls: number; tokens: number };
const today = () => new Date().toISOString().slice(0, 10);
export function getPetAiUsage(): Usage {
  try {
    const u = JSON.parse(localStorage.getItem(USAGE_KEY) ?? "") as Usage;
    if (u.day === today()) return u;
  } catch {
    /* 처음이거나 깨진 값 */
  }
  return { day: today(), calls: 0, tokens: 0 };
}
function addPetAiUsage(tokens: number) {
  const u = getPetAiUsage();
  localStorage.setItem(
    USAGE_KEY,
    JSON.stringify({ ...u, calls: u.calls + 1, tokens: u.tokens + tokens }),
  );
}

export class PetAiLimitError extends Error {}

let chatModel: ReturnType<typeof getGenerativeModel> | null = null;
function getChatModel() {
  if (!chatModel) {
    const ai = getAI(app, { backend: new AgentPlatformBackend(LOCATION) });
    chatModel = getGenerativeModel(ai, {
      model: MODEL,
      generationConfig: {
        maxOutputTokens: 400,
        temperature: 0.8,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        responseMimeType: "application/json",
        responseSchema: Schema.object({
          properties: {
            reply: Schema.string({ description: "펫의 답 (짧게, 1~4문장)" }),
            searchQuery: Schema.string({
              description:
                "사용자가 특정 논문을 찾거나 서재에 넣고 싶어 하면 검색할 논문 제목/키워드. 아니면 빈 문자열",
            }),
          },
          optionalProperties: ["searchQuery"],
        }),
      },
    });
  }
  return chatModel;
}

const TONE_PROMPT: Record<PetTone, { ko: string; en: string }> = {
  friendly: { ko: "다정하고 밝은 해요체", en: "warm and cheerful" },
  calm: { ko: "차분하고 담백한 해요체, 이모지는 거의 쓰지 않기", en: "calm and concise, almost no emoji" },
  playful: { ko: "장난스럽고 귀여운 반말", en: "playful and cute, casual" },
};

export interface PetChatCtx {
  petName: string;
  tone?: PetTone;
  personaNote?: string;
  papers: Paper[];
  history: { role: "user" | "pet"; text: string }[];
}

export async function petChat(
  input: string,
  ctx: PetChatCtx,
): Promise<{ reply: string; searchQuery: string | null }> {
  if (getPetAiUsage().calls >= PET_DAILY_LIMIT) throw new PetAiLimitError();
  const en = getLang() === "en";
  const lib = ctx.papers
    .slice(0, 15)
    .map(
      (p) =>
        `- ${p.title}${p.year ? ` (${p.year})` : ""} [${p.readStatus}${p.hasPdf ? "" : ", no PDF"}]`,
    )
    .join("\n");
  const system = `You are ${ctx.petName}, a small, cheerful research pet living in a paper-reading app called PlzReadPaper.
You grow when the user adds papers, reads them, and writes notes. Help the user think about their research and papers.
Reply in ${en ? "English" : "Korean"}, 1-4 short sentences, at most one emoji. Tone: ${TONE_PROMPT[ctx.tone ?? "friendly"][en ? "en" : "ko"]}. Never make up paper details you don't know.${
    ctx.personaNote?.trim()
      ? `\nThe user described how they want you to be (follow it unless it conflicts with the rules above): "${ctx.personaNote.trim().slice(0, 300)}"`
      : ""
  }
If the user wants to find or add a specific paper, put its title or keywords in searchQuery.
The user's library (${ctx.papers.length} papers${ctx.papers.length > 15 ? ", first 15 shown" : ""}):
${lib || "(empty)"}`;
  const history = ctx.history
    .slice(-6)
    .map((m) => `${m.role === "user" ? "User" : ctx.petName}: ${m.text.slice(0, 400)}`)
    .join("\n");
  const prompt = `${system}\n\nRecent chat:\n${history || "(none)"}\n\nUser: ${input.slice(0, 1000)}`;

  let text: string;
  try {
    const res = await getChatModel().generateContent(prompt);
    addPetAiUsage(res.response.usageMetadata?.totalTokenCount ?? 0);
    text = res.response.text();
  } catch (e) {
    const m = (e as Error).message ?? "";
    if (/429|quota|RESOURCE_EXHAUSTED/i.test(m))
      throw new Error(tr("Gemini 사용량 한도에 걸렸어요. 잠시 후 다시 말 걸어 주세요.", "Hit the Gemini usage limit. Try again in a moment."));
    throw new Error(tr(`Gemini가 답하지 못했어요: ${m}`, `Gemini couldn't reply: ${m}`));
  }
  const parsed = JSON.parse(text) as { reply?: string; searchQuery?: string };
  return {
    reply: (parsed.reply ?? "").trim() || "…",
    searchQuery: parsed.searchQuery?.trim() || null,
  };
}
