import { useEffect, useMemo, useRef, useState } from 'react'
import { Document, Page, pdfjs } from 'react-pdf'
import 'react-pdf/dist/Page/TextLayer.css'
import 'react-pdf/dist/Page/AnnotationLayer.css'
import { addAnnotation, setReadStatus } from '../lib/db'
import { usePdfBlob } from '../lib/hooks'
import { type Annotation, type Axis, type HighlightRect, type Paper } from '../types'
import AxisPicker from './AxisPicker'
import { tr } from '../lib/i18n'

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()

interface Props {
  uid: string
  paper: Paper
  annotations: Annotation[]
  initialPage: number | null
  onClose: () => void
  onSelectAnnotation: (id: string) => void
}

interface Draft {
  pageNumber: number
  text: string
  rects: HighlightRect[]
  /** 팝오버 위치 (뷰어 스크롤 영역 기준 px) */
  anchor: { x: number; y: number }
}

export default function PdfReader({ uid, paper, annotations, initialPage, onClose, onSelectAnnotation }: Props) {
  const { blob, error, loading } = usePdfBlob(paper.pdfPath)
  const [numPages, setNumPages] = useState(0)
  const [width, setWidth] = useState(760)
  const scrollRef = useRef<HTMLDivElement>(null)
  const pageRefs = useRef(new Map<number, HTMLDivElement>())
  const [draft, setDraft] = useState<Draft | null>(null)
  const [comment, setComment] = useState('')
  const [axis, setAxis] = useState<Axis | null>(null)
  const [saving, setSaving] = useState(false)
  const file = useMemo(() => blob, [blob])
  const mine = annotations.filter((a) => a.paperId === paper.paperId)

  // 처음 열면 '읽는 중'으로
  useEffect(() => {
    if (paper.readStatus === 'unread') setReadStatus(uid, paper, 'reading')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper.paperId])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.min(900, e.contentRect.width - 48)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (!initialPage || numPages === 0) return
    const t = setTimeout(() => pageRefs.current.get(initialPage)?.scrollIntoView({ behavior: 'smooth' }), 300)
    return () => clearTimeout(t)
  }, [initialPage, numPages])

  function onMouseUp() {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed) return
    const text = sel.toString().replace(/\s+/g, ' ').trim()
    if (text.length < 2) return
    const range = sel.getRangeAt(0)
    const pageEl = (range.commonAncestorContainer instanceof Element
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement
    )?.closest<HTMLElement>('[data-page]')
    if (!pageEl) return
    const pageNumber = Number(pageEl.dataset.page)
    const box = pageEl.getBoundingClientRect()
    const rects = Array.from(range.getClientRects())
      .filter((r) => r.width > 1 && r.height > 1)
      .map((r) => ({
        x: (r.left - box.left) / box.width,
        y: (r.top - box.top) / box.height,
        width: r.width / box.width,
        height: r.height / box.height,
      }))
    const last = range.getBoundingClientRect()
    const sbox = scrollRef.current!.getBoundingClientRect()
    setDraft({
      pageNumber,
      text,
      rects,
      anchor: { x: last.left - sbox.left + scrollRef.current!.scrollLeft, y: last.bottom - sbox.top + scrollRef.current!.scrollTop + 6 },
    })
    setComment('')
    setAxis(null)
  }

  async function save() {
    if (!draft) return
    setSaving(true)
    try {
      const id = await addAnnotation(uid, {
        paperId: paper.paperId,
        pageNumber: draft.pageNumber,
        highlightText: draft.text,
        comment: comment.trim(),
        position: { rects: draft.rects },
        axis,
      })
      window.getSelection()?.removeAllRanges()
      setDraft(null)
      onSelectAnnotation(id)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="reader">
      <div className="reader-head">
        <button className="ghost" onClick={onClose}>{tr('← 돌아가기', '← Back')}</button>
        <div className="reader-title">{paper.title}</div>
        {paper.readStatus !== 'done' ? (
          <button onClick={() => setReadStatus(uid, paper, 'done')}>{tr('다 읽었어요', 'Mark as done')}</button>
        ) : (
          <span className="pill">{tr('다 읽음 ✓', 'Done ✓')}</span>
        )}
      </div>
      <div className="reader-body">
        <div className="reader-scroll" ref={scrollRef} onMouseUp={onMouseUp}>
          {loading && <p className="hint center">{tr('PDF 불러오는 중…', 'Loading PDF…')}</p>}
          {error && <pre className="error">{error}</pre>}
          {file && (
            <Document file={file} onLoadSuccess={(d) => setNumPages(d.numPages)} loading={<p className="hint center">{tr('렌더링 중…', 'Rendering…')}</p>}>
              {Array.from({ length: numPages }, (_, i) => i + 1).map((n) => (
                <div
                  key={n}
                  data-page={n}
                  className="pdf-page"
                  ref={(el) => {
                    if (el) pageRefs.current.set(n, el)
                  }}
                >
                  <Page pageNumber={n} width={width} renderAnnotationLayer={false} />
                  {mine
                    .filter((a) => a.pageNumber === n && a.position)
                    .flatMap((a) =>
                      a.position!.rects.map((r, i) => (
                        <div
                          key={a.annotationId + i}
                          className="hl"
                          title={a.comment || a.highlightText || ''}
                          onClick={() => onSelectAnnotation(a.annotationId)}
                          style={{
                            left: `${r.x * 100}%`,
                            top: `${r.y * 100}%`,
                            width: `${r.width * 100}%`,
                            height: `${r.height * 100}%`,
                            background: a.color,
                          }}
                        />
                      )),
                    )}
                </div>
              ))}
            </Document>
          )}
          {draft && (
            <div className="hl-popover" style={{ left: Math.max(8, Math.min(draft.anchor.x, width - 300)), top: draft.anchor.y }} onMouseUp={(e) => e.stopPropagation()}>
              <q>{draft.text.slice(0, 140)}</q>
              <textarea autoFocus rows={2} placeholder={tr('메모 (선택)', 'Memo (optional)')} value={comment} onChange={(e) => setComment(e.target.value)} />
              <AxisPicker value={axis} onChange={setAxis} />
              <div className="row">
                <button className="primary" disabled={saving} onClick={save}>{tr('하이라이트 저장', 'Save highlight')}</button>
                <button className="ghost" onClick={() => setDraft(null)}>{tr('취소', 'Cancel')}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
