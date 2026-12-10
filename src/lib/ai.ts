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
  type Part,
} from "firebase/ai";
import { getBlob, getMetadata, ref as storageRef } from "firebase/storage";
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

// ───────────────────────── PDF를 Gemini에 넘기기 ─────────────────────────
// 기본은 Storage 경로(gs://)만 넘겨요: 브라우저가 PDF를 내려받지 않고, 요청 크기 한도(약 20MB)에도 안 걸려요.
// Gemini가 PDF를 받는 한도는 50MB예요. Storage 보안 규칙이 그대로 적용돼서 내 파일만 읽혀요.
// gs:// 경로가 실패하면(설정 문제 등) 작은 PDF는 예전처럼 base64로 직접 보내요.
const PDF_MAX_BYTES = 50 * 1024 * 1024;
const INLINE_MAX_BYTES = 14 * 1024 * 1024; // base64로 33% 커져도 20MB 안쪽

const isQuotaError = (e: unknown) =>
  /429|quota|RESOURCE_EXHAUSTED/i.test((e as Error)?.message ?? "");

// 같은 논문을 연달아 물어볼 때 Storage에서 다시 받지 않게 (최근 3개만, 대체 경로용)
const inlineCache = new Map<string, string>();

async function inlinePdfPart(paper: Paper, path: string): Promise<Part> {
  let data = inlineCache.get(paper.paperId);
  if (!data) {
    data = await blobToBase64(await getBlob(storageRef(storage, path)));
    inlineCache.set(paper.paperId, data);
    if (inlineCache.size > 3) inlineCache.delete(inlineCache.keys().next().value!);
  }
  return { type: "inlineData", inlineData: { mimeType: "application/pdf", data } };
}

/** 논문 PDF를 붙여서 Gemini를 불러요. gs:// 경로로 먼저, 안 되면 작은 PDF만 base64로. */
async function withPdf<T>(paper: Paper, run: (pdf: Part) => Promise<T>): Promise<T> {
  if (!paper.pdfPath) throw new Error(tr("PDF가 없어요.", "No PDF."));
  const ref = storageRef(storage, paper.pdfPath);
  const { size } = await getMetadata(ref);
  if (size > PDF_MAX_BYTES)
    throw new Error(
      tr(
        "PDF가 50MB보다 커서 AI가 읽을 수 없어요.",
        "The PDF is over 50 MB, too large for the AI to read.",
      ),
    );
  try {
    return await run({
      type: "fileData",
      fileData: { mimeType: "application/pdf", fileUri: ref.toString() },
    });
  } catch (e) {
    if (isQuotaError(e) || size > INLINE_MAX_BYTES) throw e;
    if (import.meta.env.DEV) console.warn("[ai] gs:// PDF failed, sending inline:", e);
    return run(await inlinePdfPart(paper, paper.pdfPath));
  }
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
  let text: string;
  try {
    text = await withPdf(paper, async (pdf) => {
      const res = await getModel().generateContent([
        pdf,
        getLang() === "en" ? PROMPT_EN : PROMPT_KO, // 지금 언어로 초안을 써요
      ]);
      return res.response.text();
    });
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
        tr(
          "Gemini 사용량 한도에 걸렸어요. 잠시 후 다시 시도해 주세요.",
          "Hit the Gemini usage limit. Try again in a moment.",
        ),
      );
    throw new Error(
      tr(
        `AI 초안을 만들지 못했어요: ${m}`,
        `Couldn't create the AI draft: ${m}`,
      ),
    );
  }
  const parsed = JSON.parse(text) as Record<string, unknown>;
  const out: Partial<Record<Axis, string>> = {};
  for (const a of AXES)
    if (typeof parsed[a] === "string" && parsed[a])
      out[a] = (parsed[a] as string).trim();
  return out;
}

export const PET_DAILY_LIMIT = 80;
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
export function addPetAiUsage(tokens: number) {
  const u = getPetAiUsage();
  localStorage.setItem(
    USAGE_KEY,
    JSON.stringify({ ...u, calls: u.calls + 1, tokens: u.tokens + tokens }),
  );
}

export class PetAiLimitError extends Error {}

export const TONE_PROMPT: Record<PetTone, { ko: string; en: string }> = {
  friendly: { ko: "다정하고 밝은 해요체", en: "warm and cheerful" },
  calm: {
    ko: "차분하고 담백한 해요체, 이모지는 거의 쓰지 않기",
    en: "calm and concise, almost no emoji",
  },
  playful: { ko: "장난스럽고 귀여운 반말", en: "playful and cute, casual" },
};

/** 펫 에이전트가 쓰는 Gemini 모델 설정 (같은 백엔드·모델) */
export function petAiBackend() {
  return {
    ai: getAI(app, { backend: new AgentPlatformBackend(LOCATION) }),
    model: MODEL,
  };
}

/** Gemini 에러를 사람이 읽을 말로 바꿔요 */
export function petAiError(e: unknown): Error {
  const m = (e as Error)?.message ?? "";
  if (/429|quota|RESOURCE_EXHAUSTED/i.test(m))
    return new Error(
      tr(
        "Gemini 사용량 한도에 걸렸어요. 잠시 후 다시 말 걸어 주세요.",
        "Hit the Gemini usage limit. Try again in a moment.",
      ),
    );
  return new Error(
    tr(`Gemini가 답하지 못했어요: ${m}`, `Gemini couldn't reply: ${m}`),
  );
}

// ───────────────────────── PDF 질문 (에이전트 도구용) ─────────────────────────
// PDF를 통째로 보내서 비싸요: 하루 PDF_QA_DAILY_LIMIT번까지만.
export const PDF_QA_DAILY_LIMIT = 20;
const PDF_KEY = "petPdfUsage";
function pdfUsedToday(): number {
  try {
    const u = JSON.parse(localStorage.getItem(PDF_KEY) ?? "") as {
      day: string;
      n: number;
    };
    if (u.day === today()) return u.n;
  } catch {
    /* 처음 */
  }
  return 0;
}

export async function askPdf(paper: Paper, question: string): Promise<string> {
  if (!paper.pdfPath) throw new Error("This paper has no PDF uploaded.");
  if (pdfUsedToday() >= PDF_QA_DAILY_LIMIT)
    throw new Error(
      "Daily limit for PDF questions reached. Answer from the card and memos instead.",
    );

  const { ai, model } = petAiBackend();
  const qa = getGenerativeModel(ai, {
    model,
    generationConfig: {
      // 생각(thinking) 토큰도 이 한도에 들어가서 넉넉히 줘요
      maxOutputTokens: 1500,
      temperature: 0.2,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });
  const res = await withPdf(paper, (pdf) =>
    qa.generateContent([
      pdf,
      `Answer the question using only the attached paper. Mention the section or page when you can.
If the paper does not say, answer "Not stated in the paper."
Question: ${question.slice(0, 500)}`,
    ]),
  );
  localStorage.setItem(
    PDF_KEY,
    JSON.stringify({ day: today(), n: pdfUsedToday() + 1 }),
  );
  addPetAiUsage(res.response.usageMetadata?.totalTokenCount ?? 0);
  return res.response.text().trim();
}
