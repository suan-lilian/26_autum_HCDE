import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore'
import { db } from '../firebase'
import type { Annotation, Paper, PetAction, PetMessage, PetState } from '../types'
import { col } from './db'
import { tr } from './i18n'
import { getOpenAccessPdf, getPaper, parseIdentifier, S2BusyError, S2NotFoundError, searchPapers, type S2Paper } from './s2'
import { getCrossrefByDoi, searchCrossref, type Candidate } from './crossref'
import { petAgent, type PetFocus } from './petAgent'

/** sessionId가 없는 예전 메시지들을 묶는 세션 id */
export const LEGACY_SESSION = 'legacy'
export const sessionOf = (m: Pick<PetMessage, 'sessionId'>) => m.sessionId ?? LEGACY_SESSION
export const newSessionId = () => `s_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** 대화 이름 바꾸기 (빈 이름이면 자동 이름으로 돌아가요) */
export async function renameSession(uid: string, sessionId: string, title: string) {
  const ref = doc(col(uid, 'petSessions'), sessionId)
  const t = title.trim().slice(0, 60)
  if (t) await setDoc(ref, { sessionId, title: t })
  else await deleteDoc(ref)
}

/** 세션 하나의 메시지를 전부 지워요 (Firestore batch는 500개 제한이라 나눠서) */
export async function deleteSession(uid: string, sessionId: string, messages: PetMessage[]) {
  await deleteDoc(doc(col(uid, 'petSessions'), sessionId))
  for (let i = 0; i < messages.length; i += 400) {
    const b = writeBatch(db)
    for (const m of messages.slice(i, i + 400)) b.delete(doc(col(uid, 'petMessages'), m.messageId))
    await b.commit()
  }
}

async function say(
  uid: string,
  sessionId: string,
  role: 'user' | 'pet',
  text: string,
  extra: { action?: PetAction; relatedPaperId?: string | null; candidates?: PetMessage['candidates'] } = {},
) {
  const mref = doc(col(uid, 'petMessages'))
  await setDoc(mref, {
    messageId: mref.id,
    // 예전 세션에 이어 말하면 sessionId 없이 저장해서 같은 묶음에 남겨요
    ...(sessionId !== LEGACY_SESSION ? { sessionId } : {}),
    role,
    text,
    action: extra.action ?? null,
    relatedPaperId: extra.relatedPaperId ?? null,
    ...(extra.candidates ? { candidates: extra.candidates } : {}),
    createdAt: serverTimestamp(),
  })
  return mref.id
}

export const petSay = (uid: string, sessionId: string, text: string) => say(uid, sessionId, 'pet', text)

/** 후보를 추가한 뒤, 메시지에 relatedPaperId를 남겨요. */
export async function markMessagePaper(uid: string, messageId: string, paperId: string) {
  await updateDoc(doc(col(uid, 'petMessages'), messageId), { relatedPaperId: paperId })
}

function toCandidate(p: S2Paper | Candidate) {
  return {
    paperId: p.paperId,
    title: p.title,
    year: p.year ?? null,
    authors: (p.authors ?? []).slice(0, 3).map((a) => a.name),
    doi: p.externalIds?.DOI ?? null,
    venue: p.venue ?? '',
  }
}

const ADD_WORDS = /(논문\s*)?(추가|넣어|찾아|검색|add|search|find)(해\s*줘|줘|해|하기)?(\s+(the\s+)?paper\b)?/gi

/**
 * 펫과의 대화.
 *  - DOI / arXiv / S2 링크 → 바로 그 논문을 제안 (규칙, 모델 안 씀)
 *  - 나머지 → petAgent: 모델이 도구를 골라 쓰고 결과를 보며 몇 번 반복한 뒤 답해요
 *  - 에이전트를 못 쓰면(하루 한도, API 꺼짐 등) 예전 규칙으로: "pdf", "상태", "추가/찾아줘"
 */
export async function handleUserMessage(uid: string, text: string, ctx: { sessionId: string; papers: Paper[]; annotations?: Annotation[]; pet: PetState | null; history?: Pick<PetMessage, 'role' | 'text'>[]; focus?: PetFocus; onStep?: (label: string) => void }) {
  const sid = ctx.sessionId
  await say(uid, sid, 'user', text)
  const t = text.trim()
  try {
    const id = parseIdentifier(t)
    if (id) {
      try {
        const p = await getPaper(id)
        await say(uid, sid, 'pet', tr(`이 논문 맞아요? 「${p.title}」 서재에 넣을까요?`, `Is this the one? Add “${p.title}” to your library?`), { action: 'add_paper', candidates: [toCandidate(p)] })
      } catch (e) {
        // S2에 없거나 바쁘면 DOI는 Crossref에서 찾아요
        const doi = id.startsWith('DOI:') ? id.slice(4) : null
        if (!doi || !(e instanceof S2BusyError || e instanceof S2NotFoundError)) throw e
        const c = await getCrossrefByDoi(doi)
        await say(uid, sid, 'pet', tr(`Semantic Scholar엔 없어서 Crossref에서 찾았어요. 「${c.title}」 서재에 넣을까요?`, `Not on Semantic Scholar, so I found it on Crossref. Add “${c.title}” to your library?`), {
          action: 'add_paper',
          candidates: [toCandidate(c)],
        })
      }
      return
    }

    if (ctx.pet) {
      try {
        const r = await petAgent(t, {
          pet: ctx.pet,
          papers: ctx.papers,
          annotations: ctx.annotations ?? [],
          history: ctx.history ?? [],
          focus: ctx.focus,
          onStep: ctx.onStep,
        })
        if (import.meta.env.DEV) console.debug('[petAgent]', r.trace)
        await say(uid, sid, 'pet', r.reply, {
          action: r.candidates ? 'add_paper' : r.relatedPaperId ? 'find_pdf' : null,
          relatedPaperId: r.relatedPaperId,
          ...(r.candidates ? { candidates: r.candidates } : {}),
        })
        return
      } catch (e) {
        // 한도 초과·API 꺼짐 등 → 아래 규칙으로 처리해요
        console.warn('[petAgent] fallback to rules:', e)
      }
    }

    if (/pdf/i.test(t)) {
      const noPdf = ctx.papers.filter((p) => !p.hasPdf)
      const words = t.replace(/pdf|찾아\s*줘|찾아|구해\s*줘|find/gi, '').trim().toLowerCase()
      const target = (words && noPdf.find((p) => p.title.toLowerCase().includes(words))) || noPdf[0]
      if (!target) {
        await say(uid, sid, 'pet', tr('모든 논문에 PDF가 이미 있어요! 대단해요 ✨', 'Every paper already has a PDF! Amazing ✨'))
        return
      }
      const url = target.paperId.startsWith('manual_') ? null : await getOpenAccessPdf(target.paperId)
      await say(
        uid,
        sid,
        'pet',
        url
          ? tr(
              `「${target.title}」 공개 PDF를 찾았어요!\n${url}\n내려받은 뒤 논문 패널에서 업로드해 주세요.`,
              `Found a free PDF for “${target.title}”!\n${url}\nDownload it, then upload it in the paper panel.`,
            )
          : tr(
              `「${target.title}」는 공개 PDF가 안 보여요. ${target.doi ? `https://doi.org/${target.doi} 에서 받아볼래요?` : '도서관에서 찾아봐야 할 것 같아요.'}`,
              `No free PDF for “${target.title}”. ${target.doi ? `Try https://doi.org/${target.doi}` : 'You may need to check your library.'}`,
            ),
        { action: 'find_pdf', relatedPaperId: target.paperId },
      )
      return
    }

    if (/상태|status|기분/i.test(t)) {
      const pet = ctx.pet
      if (pet) {
        await say(
          uid,
          sid,
          'pet',
          tr(
            `서재에 논문 ${ctx.papers.length}편, 다 읽은 건 ${ctx.papers.filter((p) => p.readStatus === 'done').length}편이에요.`,
            `You have ${ctx.papers.length} papers, ${ctx.papers.filter((p) => p.readStatus === 'done').length} read.`,
          ),
        )
      }
      return
    }

    const isAdd = ADD_WORDS.test(t)
    ADD_WORDS.lastIndex = 0
    const q = t.replace(ADD_WORDS, '').replace(/["“”「」]/g, '').trim()
    if (isAdd) {
      if (!q) {
        await say(uid, sid, 'pet', tr('어떤 논문이요? 제목이나 DOI를 알려주세요!', 'Which paper? Tell me a title or DOI!'))
        return
      }
      await searchAndOffer(uid, sid, q)
      return
    }

    // 예전 규칙: 긴 문장은 논문 제목으로 보고 검색해요
    if (q.length >= 12) {
      await searchAndOffer(uid, sid, q)
      return
    }

    await say(
      uid,
      sid,
      'pet',
      tr(
        '저한테 이렇게 말해보세요!\n• "Attention is all you need 추가해줘"\n• DOI나 arXiv 링크 붙여넣기\n• "PDF 찾아줘"\n• "내 상태 어때?"',
        'Try saying:\n• "add Attention is all you need"\n• paste a DOI or arXiv link\n• "find pdf"\n• "status"',
      ),
    )
  } catch (e) {
    await say(uid, sid, 'pet', tr(`앗, 문제가 생겼어요: ${(e as Error).message}`, `Oops, something went wrong: ${(e as Error).message}`))
  }
}

async function searchAndOffer(uid: string, sid: string, q: string) {
  let results: (S2Paper | Candidate)[]
  try {
    results = await searchPapers(q, 5, true)
  } catch (e) {
    if (!(e instanceof S2BusyError)) throw e
    results = await searchCrossref(q, 5) // S2가 바쁘면 Crossref로
  }
  if (results.length === 0) {
    await say(uid, sid, 'pet', tr(`"${q}"로는 못 찾았어요 😢 Semantic Scholar에 없는 논문이면 '직접 추가'로 넣어주세요.`, `Couldn't find "${q}" 😢 If it's not on Semantic Scholar, use Add manually.`))
    return
  }
  await say(uid, sid, 'pet', tr(`"${q}"로 찾아봤어요. 어떤 걸 넣을까요?`, `Here's what I found for "${q}". Which one?`), { action: 'add_paper', candidates: results.map(toCandidate) })
}
