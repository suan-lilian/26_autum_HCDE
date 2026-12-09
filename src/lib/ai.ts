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
} from "firebase/ai";
import { getBlob, ref as storageRef } from "firebase/storage";
import { app, storage } from "../firebase";
import { AXES, AXIS_META, type Axis, type Paper } from "../types";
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
