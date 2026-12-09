/**
 * Crossref REST API — Semantic Scholar가 한도 초과(429)로 막힐 때 쓰는 예비 검색.
 * 키가 필요 없고 브라우저에서 바로 호출할 수 있어요(CORS 허용).
 * 결과는 S2Paper 모양으로 바꾸되 paperId는 비워 두고 DOI만 채워요.
 */
import type { S2Paper } from './s2'
import type { Reference } from '../types'
import { tr } from './i18n'

export type Candidate = S2Paper & { fromCrossref?: boolean }

const BASE = 'https://api.crossref.org/works'
const SELECT = 'DOI,title,author,issued,container-title,abstract'

interface CrossrefItem {
  DOI: string
  title?: string[]
  author?: { given?: string; family?: string; name?: string }[]
  issued?: { 'date-parts'?: (number | null)[][] }
  'container-title'?: string[]
  abstract?: string
}

function toCandidate(i: CrossrefItem): Candidate {
  return {
    paperId: '',
    fromCrossref: true,
    externalIds: { DOI: i.DOI },
    title: i.title?.[0] ?? tr('(제목 없음)', '(untitled)'),
    authors: (i.author ?? []).map((a) => ({ name: a.name ?? [a.given, a.family].filter(Boolean).join(' ') })),
    year: i.issued?.['date-parts']?.[0]?.[0] ?? null,
    venue: i['container-title']?.[0] ?? '',
    abstract: i.abstract ? i.abstract.replace(/<[^>]+>/g, '').trim() : '',
  }
}

export async function searchCrossref(query: string, limit = 8): Promise<Candidate[]> {
  const res = await fetch(`${BASE}?query.bibliographic=${encodeURIComponent(query.trim())}&rows=${limit}&select=${SELECT}`)
  if (!res.ok) throw new Error(tr(`Crossref 검색 오류 (${res.status})`, `Crossref search error (${res.status})`))
  const data = (await res.json()) as { message: { items: CrossrefItem[] } }
  return data.message.items.filter((i) => i.title?.[0]).map(toCandidate)
}

export async function getCrossrefByDoi(doi: string): Promise<Candidate> {
  const res = await fetch(`${BASE}/${encodeURIComponent(doi)}`)
  if (res.status === 404) throw new Error(tr('이 DOI를 찾지 못했어요.', "Couldn't find this DOI."))
  if (!res.ok) throw new Error(tr(`Crossref 오류 (${res.status})`, `Crossref error (${res.status})`))
  const data = (await res.json()) as { message: CrossrefItem }
  return toCandidate(data.message)
}

// ── 참고문헌 (Semantic Scholar가 출판사 요청으로 참고문헌을 숨긴 논문용) ──
interface CrossrefRef {
  DOI?: string
  'article-title'?: string
  'volume-title'?: string
  'series-title'?: string
  unstructured?: string
  year?: string
}

export const normDoi = (d: string | null | undefined) => (d ? d.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '') : null)

/**
 * Crossref에 출판사가 올린 참고문헌 목록. ACM·IEEE 논문은 Semantic Scholar에서는 비어 있어도 여기엔 있는 경우가 많아요.
 * DOI만 있고 제목이 없는 항목은 한 번 더 묶어서 제목을 찾아와요.
 */
export async function getCrossrefReferences(doi: string): Promise<Reference[]> {
  const res = await fetch(`${BASE}/${encodeURIComponent(doi)}`)
  if (res.status === 404) return []
  if (!res.ok) throw new Error(tr(`Crossref 오류 (${res.status})`, `Crossref error (${res.status})`))
  const refs = ((await res.json()) as { message: { reference?: CrossrefRef[] } }).message.reference ?? []

  const list: Reference[] = refs.map((r) => {
    const title = r['article-title'] ?? r['volume-title'] ?? r['series-title'] ?? r.unstructured ?? ''
    const y = r.year ? parseInt(r.year, 10) : NaN
    return { paperId: null, title: title.replace(/\s+/g, ' ').trim(), year: Number.isFinite(y) ? y : null, doi: normDoi(r.DOI) }
  })

  // 제목 없는 DOI는 50개씩 묶어서 제목·연도를 채워요.
  const missing = [...new Set(list.filter((r) => !r.title && r.doi).map((r) => r.doi!))]
  const found = new Map<string, { title: string; year: number | null }>()
  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50)
    const filter = chunk.map((d) => `doi:${d}`).join(',')
    try {
      const r = await fetch(`${BASE}?filter=${encodeURIComponent(filter)}&rows=${chunk.length}&select=DOI,title,issued`)
      if (!r.ok) continue
      const items = ((await r.json()) as { message: { items: CrossrefItem[] } }).message.items
      for (const it of items) found.set(normDoi(it.DOI)!, { title: it.title?.[0] ?? '', year: it.issued?.['date-parts']?.[0]?.[0] ?? null })
    } catch {
      /* 제목 없이 DOI로 보여줘요 */
    }
  }
  return list
    .map((r) => {
      if (r.title || !r.doi) return r
      const f = found.get(r.doi)
      return { ...r, title: f?.title || `doi:${r.doi}`, year: r.year ?? f?.year ?? null }
    })
    .filter((r) => r.title)
}

const normTitle = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** 제목으로 DOI 찾기. 제목이 (거의) 똑같은 결과만 받아들여요. */
export async function findDoiByTitle(title: string): Promise<string | null> {
  const want = normTitle(title)
  if (want.length < 8) return null
  const items = await searchCrossref(title, 5)
  const hit = items.find((c) => {
    const got = normTitle(c.title)
    return got === want || (got.length > 20 && (got.startsWith(want) || want.startsWith(got)))
  })
  return normDoi(hit?.externalIds?.DOI)
}
