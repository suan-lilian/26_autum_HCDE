import { useState } from 'react'
import { addManualPaper, addPaperByDoi, addPaperFromS2 } from '../lib/db'
import { getCrossrefByDoi, searchCrossref, type Candidate } from '../lib/crossref'
import { getPaper, parseIdentifier, S2BusyError, S2NotFoundError, searchPapers } from '../lib/s2'
import type { Paper } from '../types'
import { tr } from '../lib/i18n'

interface Props {
  uid: string
  papers: Paper[]
  onClose: () => void
  onAdded: (paperId: string, citations?: Promise<number> | null) => void
}

export default function AddPaperDialog({ uid, papers, onClose, onAdded }: Props) {
  const [tab, setTab] = useState<'search' | 'manual'>('search')
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Candidate[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [manual, setManual] = useState({ title: '', authors: '', year: '', venue: '', doi: '' })
  const have = new Set(papers.map((p) => p.paperId))
  const haveDoi = new Set(papers.map((p) => p.doi?.toLowerCase()).filter(Boolean))
  const isHave = (r: Candidate) => (r.paperId && have.has(r.paperId)) || haveDoi.has(r.externalIds?.DOI?.toLowerCase())

  async function search(e: React.FormEvent) {
    e.preventDefault()
    if (!q.trim()) return
    setBusy(true)
    setErr(null)
    setNotice(null)
    setResults([])
    const id = parseIdentifier(q)
    try {
      setResults(id ? [await getPaper(id, true)] : await searchPapers(q, 8, true))
    } catch (e) {
      const notFoundDoi = e instanceof S2NotFoundError && id?.startsWith('DOI:')
      if (!(e instanceof S2BusyError) && !notFoundDoi) {
        setErr((e as Error).message)
        return
      }
      // Semantic Scholar가 막히면 Crossref로 대신 찾아요
      try {
        const doi = id?.startsWith('DOI:') ? id.slice(4) : null
        if (id && !doi) throw new Error(tr('Semantic Scholar가 바빠요. arXiv/S2 링크 대신 제목이나 DOI로 찾아보세요.', 'Semantic Scholar is busy. Try a title or DOI instead of an arXiv/S2 link.'))
        setResults(doi ? [await getCrossrefByDoi(doi)] : await searchCrossref(q, 8))
        setNotice(
          notFoundDoi
            ? tr('Semantic Scholar에 없는 DOI라서 Crossref에서 찾았어요. 참고문헌도 Crossref에서 받아요.', "This DOI isn't on Semantic Scholar, so I found it on Crossref. References will come from Crossref too.")
            : tr('Semantic Scholar가 지금 바빠서 Crossref 검색 결과를 보여드려요. 추가할 때 Semantic Scholar 정보를 다시 찾아봐요.', "Semantic Scholar is busy, so these are Crossref results. I'll look it up on Semantic Scholar again when you add it."),
        )
      } catch (e2) {
        setErr((e2 as Error).message)
      }
    } finally {
      setBusy(false)
    }
  }

  async function add(c: Candidate) {
    setBusy(true)
    setErr(null)
    try {
      if (!c.fromCrossref) {
        const r = await addPaperFromS2(uid, c, papers)
        onAdded(c.paperId, r.citations)
        return
      }
      // Crossref 결과: DOI로 Semantic Scholar 논문을 찾아 등록 → 참고문헌·인용선까지 연결돼요
      const r = await addPaperByDoi(
        uid,
        { doi: c.externalIds!.DOI!, title: c.title, authors: (c.authors ?? []).map((a) => a.name), year: c.year ?? null, venue: c.venue ?? '' },
        papers,
      )
      onAdded(r.paperId, r.citations ?? undefined)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function addManual(e: React.FormEvent) {
    e.preventDefault()
    if (!manual.title.trim()) return
    setBusy(true)
    try {
      const id = await addManualPaper(uid, {
        title: manual.title.trim(),
        authors: manual.authors.split(/[,;]/).map((s) => s.trim()).filter(Boolean),
        year: manual.year ? Number(manual.year) : null,
        venue: manual.venue.trim(),
        doi: manual.doi.trim() || null,
      })
      onAdded(id)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{tr('논문 추가', 'Add paper')}</h2>
          <button className="ghost" onClick={onClose}>✕</button>
        </div>
        <div className="tabs">
          <button className={tab === 'search' ? 'on' : ''} onClick={() => setTab('search')}>{tr('논문 검색', 'Search')}</button>
          <button className={tab === 'manual' ? 'on' : ''} onClick={() => setTab('manual')}>{tr('직접 추가', 'Add manually')}</button>
        </div>

        {tab === 'search' ? (
          <>
            <form onSubmit={search} className="row">
              <input autoFocus placeholder={tr('제목, DOI, arXiv 링크…', 'Title, DOI, arXiv link…')} value={q} onChange={(e) => setQ(e.target.value)} />
              <button disabled={busy}>{busy ? '…' : tr('검색', 'Search')}</button>
            </form>
            {busy && <p className="hint">{tr('찾는 중… Semantic Scholar가 바쁘면 몇 초 더 걸려요.', 'Searching… may take a few more seconds if Semantic Scholar is busy.')}</p>}
            {notice && <p className="hint">{notice}</p>}
            <ul className="result-list">
              {results.map((r) => (
                <li key={r.paperId || r.externalIds?.DOI}>
                  <div>
                    <div className="title">{r.title}</div>
                    <div className="meta">
                      {(r.authors ?? []).slice(0, 3).map((a) => a.name).join(', ')}
                      {r.year ? ` · ${r.year}` : ''}
                      {r.venue ? ` · ${r.venue}` : ''}
                    </div>
                  </div>
                  {isHave(r) ? (
                    <span className="pill">{tr('이미 있음', 'Already added')}</span>
                  ) : (
                    <button disabled={busy} onClick={() => add(r)}>{tr('추가', 'Add')}</button>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <form onSubmit={addManual} className="stack">
            <p className="hint">{tr('KCI 논문, 학위논문처럼 Semantic Scholar에 없는 논문은 직접 넣고, 인용은 논문 패널에서 직접 표시해요.', "Add papers Semantic Scholar doesn't have (theses, local journals) by hand, and mark their citations in the paper panel.")}</p>
            <input placeholder={tr('제목 *', 'Title *')} value={manual.title} onChange={(e) => setManual({ ...manual, title: e.target.value })} />
            <input placeholder={tr('저자 (쉼표로 구분)', 'Authors (comma-separated)')} value={manual.authors} onChange={(e) => setManual({ ...manual, authors: e.target.value })} />
            <div className="row">
              <input placeholder={tr('연도', 'Year')} inputMode="numeric" value={manual.year} onChange={(e) => setManual({ ...manual, year: e.target.value.replace(/\D/g, '') })} />
              <input placeholder={tr('학술지 / 학교', 'Journal / school')} value={manual.venue} onChange={(e) => setManual({ ...manual, venue: e.target.value })} />
            </div>
            <input placeholder={tr('DOI (선택)', 'DOI (optional)')} value={manual.doi} onChange={(e) => setManual({ ...manual, doi: e.target.value })} />
            <button disabled={busy || !manual.title.trim()}>{tr('추가', 'Add')}</button>
          </form>
        )}
        {err && <p className="error">{err}</p>}
      </div>
    </div>
  )
}
