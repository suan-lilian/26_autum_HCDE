/** Semantic Scholar Graph API — 논문 정보와 인용 관계 */
const BASE = 'https://api.semanticscholar.org/graph/v1'
import { tr } from './i18n'
import type { Reference } from '../types'

const KEY = import.meta.env.VITE_S2_API_KEY as string | undefined

export const PAPER_FIELDS = 'paperId,externalIds,title,authors,year,venue,abstract'

export interface S2Paper {
  paperId: string
  externalIds?: { DOI?: string; ArXiv?: string } | null
  title: string
  authors?: { name: string }[]
  year?: number | null
  venue?: string | null
  abstract?: string | null
}

/**
 * 모든 요청을 한 줄로 세워 1.1초 간격으로 하나씩 보내요.
 * (API key의 기본 한도가 초당 1회라서)
 */
const MIN_GAP_MS = 1100
const BACKOFF_MS = [1500, 3000, 5000, 8000]
let queue: Promise<unknown> = Promise.resolve()
let nextAllowedAt = 0

function schedule<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = nextAllowedAt - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    nextAllowedAt = Date.now() + MIN_GAP_MS
    return task()
  })
  queue = run.catch(() => {})
  return run
}

/** 한도 초과 뒤에는 줄 선 요청 전부가 같이 쉬어요. */
function backOff(ms: number) {
  nextAllowedAt = Math.max(nextAllowedAt, Date.now() + ms)
}

export class S2BusyError extends Error {}
export class S2NotFoundError extends Error {}

async function s2<T>(path: string, attempt = 0, maxRetries = BACKOFF_MS.length): Promise<T> {
  let res: Response | null
  try {
    res = await schedule(() => fetch(`${BASE}${path}`, { headers: KEY ? { 'x-api-key': KEY } : undefined }))
  } catch {
    // Semantic Scholar의 429 응답에는 CORS 헤더가 없어서, 브라우저에선
    // 'CORS 차단' 네트워크 오류로 보여요. 한도 초과로 보고 다시 시도해요.
    res = null
  }
  const limited = res === null || res.status === 429
  if (limited && attempt < maxRetries) {
    backOff(BACKOFF_MS[attempt])
    return s2<T>(path, attempt + 1, maxRetries)
  }
  if (limited) throw new S2BusyError(tr('Semantic Scholar 요청이 몰려 있어요. 잠시 후 다시 시도해 주세요.', 'Semantic Scholar is busy right now. Try again in a moment.'))
  if (res!.status === 404) throw new S2NotFoundError(tr('Semantic Scholar에서 논문을 찾지 못했어요.', "Couldn't find the paper on Semantic Scholar."))
  if (!res!.ok) throw new Error(tr(`Semantic Scholar 오류 (${res!.status})`, `Semantic Scholar error (${res!.status})`))
  return res!.json() as Promise<T>
}

/** quick: 재시도를 2번만 하고 빨리 포기해요 (예비 검색으로 넘어가려고) */
export async function searchPapers(query: string, limit = 6, quick = false): Promise<S2Paper[]> {
  const q = encodeURIComponent(query.trim())
  const data = await s2<{ data?: S2Paper[] }>(`/paper/search?query=${q}&limit=${limit}&fields=${PAPER_FIELDS}`, 0, quick ? 2 : BACKOFF_MS.length)
  return data.data ?? []
}

/**
 * 입력이 DOI / arXiv / S2 URL / S2 paperId면 해당 식별자로 바꿔줘요.
 * 아니면 null (→ 제목 검색으로).
 */
export function parseIdentifier(input: string): string | null {
  const s = input.trim()
  const doi = s.match(/10\.\d{4,9}\/[^\s"<>]+/)
  if (doi) return `DOI:${doi[0].replace(/[.,;)]+$/, '')}`
  const arxiv = s.match(/arxiv\.org\/(?:abs|pdf)\/([\w.]+?)(?:v\d+)?(?:\.pdf)?$/i) ?? s.match(/^arxiv:\s*([\w.]+)$/i)
  if (arxiv) return `ARXIV:${arxiv[1]}`
  const s2url = s.match(/semanticscholar\.org\/paper\/(?:[^/]+\/)?([0-9a-f]{40})/i)
  if (s2url) return s2url[1]
  if (/^[0-9a-f]{40}$/i.test(s)) return s
  return null
}

export async function getPaper(id: string, quick = false): Promise<S2Paper> {
  const get = (x: string) => s2<S2Paper>(`/paper/${encodeURIComponent(x)}?fields=${PAPER_FIELDS}`, 0, quick ? 2 : BACKOFF_MS.length)
  try {
    return await get(id)
  } catch (e) {
    // ACL Anthology 논문(DOI 10.18653/v1/…)은 S2에 DOI 없이 ACL id로만 있는 경우가 많아요.
    const acl = id.match(/^DOI:10\.18653\/v1\/(.+)$/i)
    if (e instanceof S2NotFoundError && acl) return get(`ACL:${acl[1]}`)
    throw e
  }
}

/**
 * 이 논문이 인용한 논문(참고문헌) 목록.
 * 서재 안 모든 논문의 참고문헌만 알면 서재 안의 인용선은 양방향 모두 나와요.
 * (citations 목록은 인용이 많은 논문에서 1000개로 잘려서 쓰지 않아요.)
 */
export async function getReferenceList(paperId: string): Promise<Reference[]> {
  type Cited = { paperId: string | null; title?: string | null; year?: number | null; externalIds?: { DOI?: string } | null }
  const data = await s2<{ data?: { citedPaper: Cited | null }[] }>(
    `/paper/${encodeURIComponent(paperId)}/references?limit=1000&fields=paperId,title,year,externalIds`,
  )
  return (data.data ?? [])
    .map((d) => d.citedPaper)
    .filter((c): c is Cited => !!c && !!(c.paperId || c.title))
    .map((c) => ({ paperId: c.paperId ?? null, title: c.title ?? tr('(제목 없음)', '(untitled)'), year: c.year ?? null, doi: c.externalIds?.DOI ?? null }))
}

export function isManualId(paperId: string) {
  return paperId.startsWith('manual_')
}

/** 공개 PDF 링크 (있으면) */
export async function getOpenAccessPdf(paperId: string): Promise<string | null> {
  const data = await s2<{ openAccessPdf?: { url?: string } | null }>(`/paper/${paperId}?fields=openAccessPdf`)
  return data.openAccessPdf?.url || null
}
