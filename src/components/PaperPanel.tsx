import { useState } from 'react'
import {
  addAnnotation,
  addPaperFromS2,
  addUserCitation,
  deleteCitation,
  deletePaper,
  refreshCitations,
  removePdf,
  setReadStatus,
  updateAxis,
  uploadPdf,
} from '../lib/db'
import { draftAxesFromPdf } from '../lib/ai'
import { getPaper, isManualId } from '../lib/s2'
import { normDoi } from '../lib/crossref'
import { AXES, AXIS_META, type Annotation, type Citation, type Axis, type Link, type Paper, type ReadStatus, type Reference } from '../types'
import AxisPicker from './AxisPicker'
import { statusLabel, tr } from '../lib/i18n'
import type { Selection } from './GraphView'

interface Props {
  uid: string
  paper: Paper
  papers: Paper[]
  citations: Citation[]
  annotations: Annotation[]
  links: Link[]
  onSelect: (s: Selection) => void
  onOpenReader: () => void
}

const STATUSES: ReadStatus[] = ['unread', 'reading', 'done']

export default function PaperPanel({ uid, paper, papers, citations, annotations, links, onSelect, onOpenReader }: Props) {
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [noteAxis, setNoteAxis] = useState<Axis | null>(null)
  const [citeTarget, setCiteTarget] = useState('')
  const [draft, setDraft] = useState<{ paperId: string; axes: Partial<Record<Axis, string>> } | null>(null)
  const axDraft = draft?.paperId === paper.paperId ? draft.axes : {}
  const [citeDir, setCiteDir] = useState<'out' | 'in'>('out')

  const byId = new Map(papers.map((p) => [p.paperId, p]))
  const byDoi = new Map(papers.filter((p) => p.doi).map((p) => [normDoi(p.doi)!, p.paperId]))
  /** 참고문헌이 서재의 어느 논문인지 (S2 id 또는 DOI로) */
  const libIdOf = (r: Reference) => (r.paperId && byId.has(r.paperId) ? r.paperId : (r.doi && byDoi.get(normDoi(r.doi)!)) || null)
  const userCites = citations.filter((c) => c.source === 'user' && (c.fromPaperId === paper.paperId || c.toPaperId === paper.paperId))
  const myAnns = annotations.filter((a) => a.paperId === paper.paperId)
  const inboundLinks = links.filter((l) => l.targetType === 'paper' && l.targetId === paper.paperId)
  const annById = new Map(annotations.map((a) => [a.annotationId, a]))

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label)
    setMsg(null)
    try {
      await fn()
    } catch (e) {
      setMsg((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="panel">
      <div className="panel-kicker">{tr('논문', 'Paper')} {paper.hasPdf ? '' : tr('· PDF 없음', '· No PDF')}</div>
      <h2 className="panel-title">{paper.title}</h2>
      <div className="meta">
        {paper.authors.slice(0, 6).join(', ')}
        {paper.authors.length > 6 ? tr(' 외', ' et al.') : ''}
      </div>
      <div className="meta">
        {[paper.year, paper.venue].filter(Boolean).join(' · ')}
        {paper.doi && (
          <>
            {' · '}
            <a href={`https://doi.org/${paper.doi}`} target="_blank" rel="noreferrer">DOI</a>
          </>
        )}
        {!isManualId(paper.paperId) && (
          <>
            {' · '}
            <a href={`https://www.semanticscholar.org/paper/${paper.paperId}`} target="_blank" rel="noreferrer">S2</a>
          </>
        )}
      </div>

      <div className="seg">
        {STATUSES.map((s) => (
          <button key={s} className={paper.readStatus === s ? 'on' : ''} onClick={() => run('status', () => setReadStatus(uid, paper, s))}>
            {statusLabel(s)}
          </button>
        ))}
      </div>

      <section>
        <h3>PDF</h3>
        {paper.hasPdf ? (
          <div className="row">
            <button className="primary" onClick={onOpenReader}>📖 {tr('읽고 하이라이트하기', 'Read & highlight')}</button>
            <button className="ghost danger" disabled={!!busy} onClick={() => confirm(tr('PDF를 삭제할까요? (메모는 남아요)', 'Delete the PDF? (Memos are kept.)')) && run('pdf', () => removePdf(uid, paper))}>{tr('삭제', 'Delete')}</button>
          </div>
        ) : (
          <label className="upload">
            {busy === 'pdf' ? tr('업로드 중…', 'Uploading…') : tr('PDF 업로드', 'Upload PDF')}
            <input
              type="file"
              accept="application/pdf"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) run('pdf', () => uploadPdf(uid, paper.paperId, f))
                e.target.value = ''
              }}
            />
          </label>
        )}
      </section>

      <section>
        <div className="section-head">
          <h3>{tr('6축 카드', '6-axis card')}</h3>
          {paper.hasPdf ? (
            <button
              className="ghost small"
              disabled={!!busy}
              title={tr('PDF를 Gemini가 읽고 6칸 초안을 만들어요. 확인한 뒤 적용하세요.', 'Gemini reads the PDF and drafts all six fields. Review before applying.')}
              onClick={() =>
                run('ai', async () => {
                  const axes = await draftAxesFromPdf(paper)
                  setDraft({ paperId: paper.paperId, axes })
                  setMsg(tr('AI 초안이 나왔어요. 각 칸 아래에서 확인하고 적용하세요.', 'AI draft ready. Review and apply it under each field.'))
                })
              }
            >
              {busy === 'ai' ? tr('PDF 읽는 중…', 'Reading PDF…') : tr('✨ PDF로 AI 초안', '✨ AI draft from PDF')}
            </button>
          ) : (
            <span className="meta">{tr('PDF를 올리면 AI 초안을 쓸 수 있어요', 'Upload a PDF to get an AI draft')}</span>
          )}
        </div>
        {Object.keys(axDraft).length > 0 && (
          <div className="row draft-bar">
            <span className="meta">{tr(`AI 초안 ${Object.keys(axDraft).length}칸`, `AI draft: ${Object.keys(axDraft).length} fields`)}</span>
            <button
              className="small"
              onClick={() =>
                run('apply', async () => {
                  const empty = AXES.filter((a) => axDraft[a] && !(paper.axes[a] ?? '').trim())
                  for (const a of empty) await updateAxis(uid, paper.paperId, a, axDraft[a]!)
                  setDraft(null)
                  setMsg(tr(`빈 칸 ${empty.length}개에 초안을 넣었어요. 이미 쓴 칸은 그대로예요.`, `Filled ${empty.length} empty fields. Fields you already wrote are unchanged.`))
                })
              }
            >
              {tr('빈 칸에 모두 적용', 'Apply to empty fields')}
            </button>
            <button className="ghost small" onClick={() => setDraft(null)}>{tr('초안 버리기', 'Discard draft')}</button>
          </div>
        )}
        <div className="axes">
          {AXES.map((a) => {
            const tagged = myAnns.filter((x) => x.axis === a).length
            return (
              <label key={a} className="axis-card" style={{ '--axis': AXIS_META[a].color } as React.CSSProperties}>
                <span className="axis-name">
                  {AXIS_META[a].label} <small>{AXIS_META[a].hint}</small>
                  {tagged > 0 && <span className="pill">{tr('메모', 'Memos')} {tagged}</span>}
                </span>
                <textarea
                  key={`${paper.paperId}-${a}-${paper.axes[a] ?? ''}`}
                  defaultValue={paper.axes[a] ?? ''}
                  rows={2}
                  placeholder="…"
                  onBlur={(e) => {
                    if (e.target.value !== (paper.axes[a] ?? '')) run('axis', () => updateAxis(uid, paper.paperId, a, e.target.value))
                  }}
                />
                {axDraft[a] && (
                  <div className="axis-draft">
                    <span>✨ {axDraft[a]}</span>
                    <div className="row">
                      <button
                        type="button"
                        className="small"
                        onClick={(e) => {
                          e.preventDefault()
                          const text = axDraft[a]!
                          run('axis', () => updateAxis(uid, paper.paperId, a, text)).then(() =>
                            setDraft((d) => (d ? { ...d, axes: { ...d.axes, [a]: undefined } } : d)),
                          )
                        }}
                      >
                        {(paper.axes[a] ?? '').trim() ? tr('덮어쓰기', 'Replace') : tr('적용', 'Apply')}
                      </button>
                      <button
                        type="button"
                        className="ghost small"
                        onClick={(e) => {
                          e.preventDefault()
                          setDraft((d) => (d ? { ...d, axes: { ...d.axes, [a]: undefined } } : d))
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                )}
              </label>
            )
          })}
        </div>
      </section>

      {(
        <section>
          <div className="section-head">
            <h3>
              {tr('참고문헌', 'References')} {paper.refs ? `(${paper.refs.length})` : ''}
              {paper.refs && <small className="meta"> · {tr('서재에 있음', 'In library')} {paper.refs.filter((r) => libIdOf(r)).length}</small>}
            </h3>
            <button
              className="ghost small"
              disabled={!!busy}
              onClick={() =>
                run('refresh', async () => {
                  const n = await refreshCitations(uid, paper.paperId, papers, citations)
                  setMsg(tr(`참고문헌을 불러왔어요. 서재 안 인용선 ${n}개.`, `References loaded. ${n} citation lines in your library.`))
                })
              }
            >
              {busy === 'refresh' ? tr('불러오는 중…', 'Loading…') : paper.refs ? tr('↻ 다시 불러오기', '↻ Reload') : tr('참고문헌 불러오기', 'Load references')}
            </button>
          </div>
          {paper.refs ? (
            <RefList
              refs={paper.refs}
              libIdOf={libIdOf}
              busy={busy}
              onSelect={onSelect}
              onAdd={(r) =>
                run(`add-${r.paperId ?? r.doi}`, async () => {
                  const full = await getPaper(r.paperId ?? `DOI:${r.doi}`)
                  const { citations: pending } = await addPaperFromS2(uid, full, papers)
                  const n = await (pending ?? Promise.resolve(0))
                  setMsg(tr(`「${full.title.slice(0, 40)}」을 서재에 추가했어요. 인용선 ${n}개.`, `Added “${full.title.slice(0, 40)}” to your library. ${n} citation lines.`))
                })
              }
            />
          ) : (
            <p className="hint">{tr('아직 참고문헌을 불러오지 않았어요.', "References haven't been loaded yet.")}</p>
          )}
          <p className="hint">{tr('서재에 등록한 논문만 그래프에 회색 선으로 이어져요. + 버튼으로 바로 등록할 수 있어요.', 'Only papers in your library are linked with gray lines. Use + to add one.')}</p>
        </section>
      )}

      <section>
        <h3>{tr('직접 표시한 인용', 'Citations you marked')} ({userCites.length})</h3>
        {userCites.length > 0 && (
          <ul className="user-cites">
            {userCites.map((c) => {
              const out = c.fromPaperId === paper.paperId
              const other = out ? c.toPaperId : c.fromPaperId
              return (
                <li key={c.citationId}>
                  <span className="meta">{out ? tr('→ 인용', '→ cites') : tr('← 인용됨', '← cited by')}</span>
                  <button className="linklike" onClick={() => onSelect({ kind: 'paper', id: other })}>
                    {byId.get(other)?.title ?? other}
                  </button>
                  <button className="ghost small" title={tr('직접 표시한 인용 삭제', 'Delete marked citation')} onClick={() => run('cite', () => deleteCitation(uid, c.citationId))}>✕</button>
                </li>
              )
            })}
          </ul>
        )}
        <form
          className="row cite-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!citeTarget) return
            const [from, to] = citeDir === 'out' ? [paper.paperId, citeTarget] : [citeTarget, paper.paperId]
            run('cite', () => addUserCitation(uid, from, to)).then(() => setCiteTarget(''))
          }}
        >
          <select value={citeDir} onChange={(e) => setCiteDir(e.target.value as 'out' | 'in')}>
            <option value="out">{tr('이 논문이 인용 →', 'This paper cites →')}</option>
            <option value="in">{tr('← 이 논문을 인용', '← Cites this paper')}</option>
          </select>
          <select value={citeTarget} onChange={(e) => setCiteTarget(e.target.value)}>
            <option value="">{tr('서재의 논문 선택…', 'Pick a paper in your library…')}</option>
            {papers
              .filter((p) => p.paperId !== paper.paperId)
              .map((p) => (
                <option key={p.paperId} value={p.paperId}>
                  {p.title.slice(0, 60)}
                </option>
              ))}
          </select>
          <button disabled={!citeTarget}>{tr('표시', 'Mark')}</button>
        </form>
        <p className="hint">{tr('API가 놓친 인용(KCI, 학위논문 등)을 직접 이어요. 그래프에 회색 점선으로 보여요.', 'Add citations the API missed (theses, local journals, etc.). Shown as gray dashed lines.')}</p>
      </section>

      <section>
        <h3>{tr('메모', 'Memos')} ({myAnns.length})</h3>
        <ul className="ann-list">
          {myAnns.map((a) => (
            <li key={a.annotationId} onClick={() => onSelect({ kind: 'annotation', id: a.annotationId })} style={{ borderLeftColor: a.color }}>
              {a.highlightText ? <q>{a.highlightText.slice(0, 120)}</q> : <em>{tr('논문 전체 메모', 'Whole-paper memo')}</em>}
              {a.comment && <div>{a.comment}</div>}
              <div className="meta">
                {a.axis && <span className="pill" style={{ background: AXIS_META[a.axis].color + '33' }}>{AXIS_META[a.axis].label}</span>}
                {a.pageNumber ? ` p.${a.pageNumber}` : ''}
                {links.some((l) => l.sourceId === a.annotationId) && ' · 🔗'}
              </div>
            </li>
          ))}
        </ul>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (!note.trim()) return
            run('note', () =>
              addAnnotation(uid, { paperId: paper.paperId, pageNumber: null, highlightText: null, comment: note.trim(), position: null, axis: noteAxis }),
            ).then(() => {
              setNote('')
              setNoteAxis(null)
            })
          }}
        >
          <textarea rows={2} placeholder={tr('하이라이트 없이 논문 전체에 메모 남기기', 'Leave a memo on the whole paper (no highlight)')} value={note} onChange={(e) => setNote(e.target.value)} />
          <AxisPicker value={noteAxis} onChange={setNoteAxis} />
          <button disabled={!note.trim()}>{tr('메모 추가', 'Add memo')}</button>
        </form>
      </section>

      {inboundLinks.length > 0 && (
        <section>
          <h3>{tr('이 논문으로 이어진 해석', 'Interpretations linked to this paper')}</h3>
          <ul className="ann-list">
            {inboundLinks.map((l) => {
              const src = annById.get(l.sourceId)
              const srcPaper = src && byId.get(src.paperId)
              return (
                <li key={l.linkId} onClick={() => onSelect({ kind: 'annotation', id: l.sourceId })} style={{ borderLeftColor: '#f5c518' }}>
                  <b>{l.label || tr('(설명 없음)', '(no note)')}</b>
                  <div className="meta">from 「{srcPaper?.title.slice(0, 50) ?? '?'}」 {src?.highlightText ? `— "${src.highlightText.slice(0, 60)}"` : ''}</div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {msg && <p className="hint">{msg}</p>}

      <button
        className="ghost danger full"
        onClick={() =>
          confirm(tr('이 논문과 연결된 인용·메모·연결을 모두 삭제할까요?', 'Delete this paper and all its citations, memos, and links?')) &&
          run('del', async () => {
            await deletePaper(uid, paper, { citations, annotations, links })
            onSelect(null)
          })
        }
      >
        {tr('논문 삭제', 'Delete paper')}
      </button>
    </div>
  )
}

function RefList({
  refs,
  libIdOf,
  busy,
  onSelect,
  onAdd,
}: {
  refs: Reference[]
  libIdOf: (r: Reference) => string | null
  busy: string | null
  onSelect: (s: Selection) => void
  onAdd: (r: Reference) => void
}) {
  const [q, setQ] = useState('')
  const inLib = (r: Reference) => !!libIdOf(r)
  const shown = refs
    .filter((r) => !q || r.title.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(inLib(b)) - Number(inLib(a)))
  return (
    <div className="ref-list">
      {refs.length > 10 && <input placeholder={tr('참고문헌 제목 검색', 'Search references')} value={q} onChange={(e) => setQ(e.target.value)} />}
      <ul>
        {shown.map((r, i) => {
          const href = r.paperId ? `https://www.semanticscholar.org/paper/${r.paperId}` : r.doi ? `https://doi.org/${r.doi}` : null
          return (
            <li key={r.paperId ?? r.doi ?? `${i}-${r.title}`} className={inLib(r) ? 'in-lib' : ''}>
              {inLib(r) ? (
                <button className="linklike" onClick={() => onSelect({ kind: 'paper', id: libIdOf(r)! })} title={tr('그래프에서 보기', 'Show in graph')}>
                  ✓ {r.title}
                </button>
              ) : href ? (
                <a href={href} target="_blank" rel="noreferrer">{r.title}</a>
              ) : (
                <span>{r.title}</span>
              )}
              {r.year && <span className="meta"> {r.year}</span>}
              {!inLib(r) && (r.paperId || r.doi) && (
                <button className="ghost small" disabled={!!busy} title={tr('서재에 등록하고 그래프에 잇기', 'Add to library and link in graph')} onClick={() => onAdd(r)}>
                  {busy === `add-${r.paperId ?? r.doi}` ? '…' : '+'}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
