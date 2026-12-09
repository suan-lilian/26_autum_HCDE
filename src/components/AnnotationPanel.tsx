import { useState } from 'react'
import { addLink, deleteAnnotation, deleteLink, updateAnnotation, updateLinkDirection } from '../lib/db'
import type { Annotation, Link, LinkDirection, LinkTargetType, Paper } from '../types'
import AxisPicker from './AxisPicker'
import { tr } from '../lib/i18n'
import type { Selection } from './GraphView'

interface Props {
  uid: string
  annotation: Annotation
  papers: Paper[]
  annotations: Annotation[]
  links: Link[]
  onSelect: (s: Selection) => void
  onOpenReader: (paperId: string, page: number | null) => void
}

const DIRS: { value: LinkDirection; sym: string; title: () => string; name: () => string }[] = [
  { value: 'forward', sym: '→', title: () => tr('한쪽 방향 (이 메모 → 대상)', 'One-way (this memo → target)'), name: () => tr('한쪽', 'One-way') },
  { value: 'both', sym: '↔', title: () => tr('양방향', 'Two-way'), name: () => tr('양방향', 'Two-way') },
  { value: 'none', sym: '—', title: () => tr('방향 없음', 'No direction'), name: () => tr('방향 없음', 'None') },
]
const dirSym = (d?: LinkDirection) => DIRS.find((x) => x.value === (d ?? 'forward'))!.sym
const nextDir = (d?: LinkDirection): LinkDirection => DIRS[(DIRS.findIndex((x) => x.value === (d ?? 'forward')) + 1) % DIRS.length].value

const annLabel = (a: Annotation) => (a.highlightText ? `"${a.highlightText.slice(0, 50)}"` : a.comment.slice(0, 50) || tr('(메모)', '(memo)'))

export default function AnnotationPanel({ uid, annotation: a, papers, annotations, links, onSelect, onOpenReader }: Props) {
  const paper = papers.find((p) => p.paperId === a.paperId)
  const [targetType, setTargetType] = useState<LinkTargetType>('paper')
  const [targetId, setTargetId] = useState('')
  const [label, setLabel] = useState('')
  const [direction, setDirection] = useState<LinkDirection>('forward')
  const [err, setErr] = useState<string | null>(null)

  const outgoing = links.filter((l) => l.sourceId === a.annotationId)
  const incoming = links.filter((l) => l.targetType === 'annotation' && l.targetId === a.annotationId)
  const paperById = new Map(papers.map((p) => [p.paperId, p]))
  const annById = new Map(annotations.map((x) => [x.annotationId, x]))

  const targetName = (l: Link) =>
    l.targetType === 'paper'
      ? `📄 ${paperById.get(l.targetId)?.title ?? tr('삭제된 논문', 'Deleted paper')}`
      : `✎ ${annById.get(l.targetId) ? annLabel(annById.get(l.targetId)!) : tr('삭제된 메모', 'Deleted memo')}`

  return (
    <div className="panel">
      <button className="back-btn" onClick={() => onSelect({ kind: 'paper', id: a.paperId })}>
        ← {tr('논문으로 돌아가기', 'Back to paper')} <small>({tr('6축 카드 · 메모 목록', '6-axis card · memos')})</small>
      </button>
      <div className="panel-kicker" style={{ color: a.color }}>{a.highlightText ? tr('하이라이트 메모', 'Highlight memo') : tr('논문 전체 메모', 'Whole-paper memo')}</div>
      <button className="linklike panel-sub" onClick={() => onSelect({ kind: 'paper', id: a.paperId })}>
        📄 {paper?.title ?? a.paperId}
      </button>

      {a.highlightText && (
        <blockquote style={{ borderLeftColor: a.color }}>
          {a.highlightText}
          {a.pageNumber && paper?.hasPdf && (
            <button className="ghost small" onClick={() => onOpenReader(a.paperId, a.pageNumber)}>{tr(`p.${a.pageNumber}로 가기`, `Go to p.${a.pageNumber}`)}</button>
          )}
        </blockquote>
      )}

      <section>
        <h3>{tr('내 메모', 'My memo')}</h3>
        <textarea
          key={a.annotationId + a.comment}
          defaultValue={a.comment}
          rows={3}
          placeholder={tr('이 부분에 대한 생각…', 'Your thoughts on this part…')}
          onBlur={(e) => e.target.value !== a.comment && updateAnnotation(uid, a.annotationId, { comment: e.target.value })}
        />
        <h3>{tr('6축 태그', '6-axis tag')}</h3>
        <AxisPicker value={a.axis} onChange={(axis) => updateAnnotation(uid, a.annotationId, { axis })} />
      </section>

      <section>
        <h3>{tr('해석적 연결', 'Interpretive links')} ({outgoing.length})</h3>
        <p className="hint">{tr('"이 문장이 저 논문/메모와 이어진다" — 이 메모가 근거가 돼요. 그래프에 노란 점선으로 보여요.', '"This passage connects to that paper/memo" — this memo is the evidence. Shown as yellow dashed lines.')}</p>
        <ul className="ann-list">
          {outgoing.map((l) => (
            <li key={l.linkId} style={{ borderLeftColor: '#f5c518' }}>
              <b>{l.label || tr('(설명 없음)', '(no note)')}</b>
              <div className="row between">
                <span className="row" style={{ gap: 4, minWidth: 0 }}>
                  <button className="ghost small" title={tr('방향 바꾸기 (→ ↔ —)', 'Change direction (→ ↔ —)')} onClick={() => updateLinkDirection(uid, l.linkId, nextDir(l.direction))}>
                    {dirSym(l.direction)}
                  </button>
                  <button className="linklike" onClick={() => onSelect(l.targetType === 'paper' ? { kind: 'paper', id: l.targetId } : { kind: 'annotation', id: l.targetId })}>
                    {targetName(l)}
                  </button>
                </span>
                <button className="ghost small" onClick={() => deleteLink(uid, l.linkId)}>✕</button>
              </div>
            </li>
          ))}
        </ul>
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!targetId) return
            try {
              await addLink(uid, a.annotationId, targetType, targetId, label.trim(), direction)
              setTargetId('')
              setLabel('')
            } catch (e) {
              setErr((e as Error).message)
            }
          }}
        >
          <div className="seg">
            <button type="button" className={targetType === 'paper' ? 'on' : ''} onClick={() => { setTargetType('paper'); setTargetId('') }}>{tr('논문으로', 'To a paper')}</button>
            <button type="button" className={targetType === 'annotation' ? 'on' : ''} onClick={() => { setTargetType('annotation'); setTargetId('') }}>{tr('다른 메모로', 'To another memo')}</button>
          </div>
          <select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
            <option value="">{targetType === 'paper' ? tr('논문 선택…', 'Pick a paper…') : tr('메모 선택…', 'Pick a memo…')}</option>
            {targetType === 'paper'
              ? papers.filter((p) => p.paperId !== a.paperId).map((p) => <option key={p.paperId} value={p.paperId}>{p.title.slice(0, 70)}</option>)
              : annotations
                  .filter((x) => x.annotationId !== a.annotationId)
                  .map((x) => (
                    <option key={x.annotationId} value={x.annotationId}>
                      [{paperById.get(x.paperId)?.title.slice(0, 20) ?? '?'}] {annLabel(x)}
                    </option>
                  ))}
          </select>
          <div className="seg" title={tr('그래프에 그릴 화살표', 'Arrow drawn on the graph')}>
            {DIRS.map((d) => (
              <button key={d.value} type="button" title={d.title()} className={direction === d.value ? 'on' : ''} onClick={() => setDirection(d.value)}>
                {d.sym} {d.name()}
              </button>
            ))}
          </div>
          <input placeholder={tr('왜 이어지나요? (선택, 예: 같은 데이터셋의 한계를 지적)', 'Why do they connect? (optional, e.g. both note the same dataset limit)')} value={label} onChange={(e) => setLabel(e.target.value)} />
          <button disabled={!targetId}>{tr('연결하기', 'Link')}</button>
        </form>
      </section>

      {incoming.length > 0 && (
        <section>
          <h3>{tr('이 메모로 이어진 연결', 'Links into this memo')}</h3>
          <ul className="ann-list">
            {incoming.map((l) => {
              const src = annById.get(l.sourceId)
              return (
                <li key={l.linkId} style={{ borderLeftColor: '#f5c518' }} onClick={() => onSelect({ kind: 'annotation', id: l.sourceId })}>
                  <b>{l.label || tr('(설명 없음)', '(no note)')}</b>
                  <div className="meta">{l.direction === 'both' ? '↔' : l.direction === 'none' ? '—' : '←'} {src ? annLabel(src) : '?'}</div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {err && <p className="error">{err}</p>}
      <button
        className="ghost danger full"
        onClick={async () => {
          if (!confirm(tr('메모와 이 메모에 걸린 연결을 삭제할까요?', 'Delete this memo and its links?'))) return
          await deleteAnnotation(uid, a.annotationId, links)
          onSelect({ kind: 'paper', id: a.paperId })
        }}
      >
        {tr('메모 삭제', 'Delete memo')}
      </button>
    </div>
  )
}
