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

const PDF_MAX_BYTES = 50 * 1024 * 1024;
const INLINE_MAX_BYTES = 14 * 1024 * 1024;

const isQuotaError = (e: unknown) =>
  /429|quota|RESOURCE_EXHAUSTED/i.test((e as Error)?.message ?? "");

const inlineCache = new Map<string, string>();

async function inlinePdfPart(paper: Paper, path: string): Promise<Part> {
  let data = inlineCache.get(paper.paperId);
  if (!data) {
    data = await blobToBase64(await getBlob(storageRef(storage, path)));
    inlineCache.set(paper.paperId, data);
    if (inlineCache.size > 3)
      inlineCache.delete(inlineCache.keys().next().value!);
  }
  return {
    type: "inlineData",
    inlineData: { mimeType: "application/pdf", data },
  };
}

async function withPdf<T>(
  paper: Paper,
  run: (pdf: Part) => Promise<T>,
): Promise<T> {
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
    if (import.meta.env.DEV)
      console.warn("[ai] gs:// PDF failed, sending inline:", e);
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
        getLang() === "en" ? PROMPT_EN : PROMPT_KO,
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
  } catch {}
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

export function petAiBackend() {
  return {
    ai: getAI(app, { backend: new AgentPlatformBackend(LOCATION) }),
    model: MODEL,
  };
}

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

export const PDF_QA_DAILY_LIMIT = 20;
const PDF_KEY = "petPdfUsage";
function pdfUsedToday(): number {
  try {
    const u = JSON.parse(localStorage.getItem(PDF_KEY) ?? "") as {
      day: string;
      n: number;
    };
    if (u.day === today()) return u.n;
  } catch {}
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
