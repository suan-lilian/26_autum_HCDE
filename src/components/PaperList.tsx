import { useMemo, useState } from 'react'
import { setReadStatus } from '../lib/db'
import { AXES, AXIS_META, type Annotation, type Citation, type Paper, type ReadStatus } from '../types'
import type { Selection } from './GraphView'
import { statusLabel, tr } from '../lib/i18n'

interface Props {
  uid: string
  papers: Paper[]
  citations: Citation[]
  annotations: Annotation[]
  selection: Selection
  onSelect: (s: Selection) => void
  /** 더블클릭: PDF 열기 */
  onOpen: (s: NonNullable<Selection>) => void
}

type SortKey = 'title' | 'year' | 'venue' | 'status' | 'axes' | 'memos' | 'cites' | 'added'

const STATUS_ORDER: Record<ReadStatus, number> = { reading: 0, unread: 1, done: 2 }

export default function PaperList({ uid, papers, citations, annotations, selection, onSelect, onOpen }: Props) {
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<ReadStatus | 'all'>('all')
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'added', dir: -1 })

  const memoCount = useMemo(() => {
    const m = new Map<string, number>()
    for (const a of annotations) m.set(a.paperId, (m.get(a.paperId) ?? 0) + 1)
    return m
  }, [annotations])

  // 서재 안 인용선 수 (인용한 것 + 인용된 것)
  const citeCount = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of citations) {
      m.set(c.fromPaperId, (m.get(c.fromPaperId) ?? 0) + 1)
      m.set(c.toPaperId, (m.get(c.toPaperId) ?? 0) + 1)
    }
    return m
  }, [citations])

  const filled = (p: Paper) => AXES.filter((a) => p.axes?.[a]?.trim()).length

  const rows = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const list = papers.filter((p) => {
      if (status !== 'all' && p.readStatus !== status) return false
      if (!words.length) return true
      const hay = [p.title, p.authors.join(' '), p.venue, p.year ?? '', p.doi ?? ''].join(' ').toLowerCase()
      return words.every((w) => hay.includes(w))
    })
    const val = (p: Paper): string | number => {
      switch (sort.key) {
        case 'title': return p.title.toLowerCase()
        case 'year': return p.year ?? -1
        case 'venue': return (p.venue || '').toLowerCase()
        case 'status': return STATUS_ORDER[p.readStatus]
        case 'axes': return filled(p)
        case 'memos': return memoCount.get(p.paperId) ?? 0
        case 'cites': return citeCount.get(p.paperId) ?? 0
        case 'added': return p.addedAt?.toMillis?.() ?? 0
      }
    }
    return [...list].sort((a, b) => {
      const x = val(a)
      const y = val(b)
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir
    })
  }, [papers, q, status, sort, memoCount, citeCount])

  const th = (key: SortKey, label: string, title?: string) => (
    <th
      className={sort.key === key ? 'sorted' : ''}
      title={title ?? tr('눌러서 정렬', 'Click to sort')}
      onClick={() => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : key === 'title' || key === 'venue' ? 1 : -1 }))}
    >
      {label}
      {sort.key === key && <span className="sort-arrow">{sort.dir === 1 ? '▲' : '▼'}</span>}
    </th>
  )

  return (
    <div className="paper-list">
      <div className="paper-list-bar">
        <input placeholder={tr('제목·저자·학회·연도로 찾기', 'Search title, author, venue, year')} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="seg small">
          {(['all', 'unread', 'reading', 'done'] as const).map((s) => (
            <button key={s} className={status === s ? 'on' : ''} onClick={() => setStatus(s)}>
              {s === 'all' ? tr('전체', 'All') : statusLabel(s)}
            </button>
          ))}
        </div>
        <span className="meta">
          {rows.length} / {papers.length}{tr('편', '')}
        </span>
      </div>

      {papers.length === 0 ? (
        <p className="paper-list-empty">{tr('아직 서재가 비어 있어요. 위의 + 논문 추가로 시작해 보세요.', 'Your library is empty. Start with + Add paper above.')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              {th('title', tr('제목', 'Title'))}
              {th('year', tr('연도', 'Year'))}
              {th('venue', tr('학회/저널', 'Venue'))}
              {th('status', tr('읽기', 'Status'))}
              <th title={tr('PDF 있음', 'Has PDF')}>PDF</th>
              {th('axes', tr('6축', '6-axis'), tr('채운 6축 카드 칸 수', 'Filled 6-axis fields'))}
              {th('memos', tr('메모', 'Memos'))}
              {th('cites', tr('인용선', 'Citations'), tr('서재 안에서 이어진 인용선 수', 'Citation lines within your library'))}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const n = filled(p)
              return (
                <tr
                  key={p.paperId}
                  className={selection?.kind === 'paper' && selection.id === p.paperId ? 'on' : ''}
                  onClick={() => onSelect({ kind: 'paper', id: p.paperId })}
                  onDoubleClick={() => onOpen({ kind: 'paper', id: p.paperId })}
                  title={tr('클릭: 자세히 · 더블클릭: PDF 열기', 'Click: details · Double-click: open PDF')}
                >
                  <td className="pl-title">
                    <div>{p.title}</div>
                    {p.authors.length > 0 && (
                      <small>
                        {p.authors.slice(0, 3).join(', ')}
                        {p.authors.length > 3 ? tr(' 외', ' et al.') : ''}
                      </small>
                    )}
                  </td>
                  <td className="num">{p.year ?? '—'}</td>
                  <td className="pl-venue">{p.venue || '—'}</td>
                  <td onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                    <select
                      className={`status-${p.readStatus}`}
                      value={p.readStatus}
                      onChange={(e) => setReadStatus(uid, p, e.target.value as ReadStatus)}
                    >
                      {(['unread', 'reading', 'done'] as const).map((s) => (
                        <option key={s} value={s}>{statusLabel(s)}</option>
                      ))}
                    </select>
                  </td>
                  <td className="num">{p.hasPdf ? '✓' : <span className="meta">—</span>}</td>
                  <td>
                    <span className="axis-dots" title={`${n}/6 · ${AXES.filter((a) => p.axes?.[a]?.trim()).map((a) => AXIS_META[a].label).join(', ') || tr('비어 있음', 'empty')}`}>
                      {AXES.map((a) => (
                        <i key={a} style={{ background: p.axes?.[a]?.trim() ? AXIS_META[a].color : undefined }} />
                      ))}
                    </span>
                  </td>
                  <td className="num">{memoCount.get(p.paperId) ?? 0}</td>
                  <td className="num">{citeCount.get(p.paperId) ?? 0}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {papers.length > 0 && rows.length === 0 && <p className="paper-list-empty">{tr('조건에 맞는 논문이 없어요.', 'No papers match.')}</p>}
    </div>
  )
}
