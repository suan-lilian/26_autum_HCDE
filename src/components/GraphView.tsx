import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ForceGraph2D, { type ForceGraphMethods } from 'react-force-graph-2d'
import { buildGraph, EDGE_STYLE, type GraphEdge, type GraphNode } from '../lib/graph'
import { addFrame, deleteFrame, saveNodePositions, updateFrame, type PosUpdate } from '../lib/db'
import type { Annotation, Citation, Frame, GraphPos, Link, Paper } from '../types'
import { tr } from '../lib/i18n'

export type Selection = { kind: 'paper'; id: string } | { kind: 'annotation'; id: string } | null

interface Props {
  uid: string
  frames: Frame[]
  papers: Paper[]
  citations: Citation[]
  annotations: Annotation[]
  links: Link[]
  showAnnotations: boolean
  selection: Selection
  onSelect: (s: Selection) => void
  /** 더블클릭: 논문/메모의 PDF 열기 */
  onOpen: (s: NonNullable<Selection>) => void
}

type FGNode = GraphNode & { x?: number; y?: number; vx?: number; vy?: number; fx?: number; fy?: number }
type FGLink = Omit<GraphEdge, 'source' | 'target'> & { source: string | FGNode; target: string | FGNode }

const FRAME_COLORS = ['#2f6fed', '#3bb273', '#e4572e', '#8e6fd8', '#f29e4c', '#7a7a7a']
type Box = Pick<Frame, 'x' | 'y' | 'w' | 'h'>
type Corner = 'nw' | 'ne' | 'sw' | 'se'
const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se']
const inside = (n: { x?: number; y?: number }, f: Box) =>
  n.x != null && n.y != null && n.x >= f.x && n.x <= f.x + f.w && n.y >= f.y && n.y <= f.y + f.h
const storedPos = (n: GraphNode): GraphPos | undefined => (n.kind === 'paper' ? n.paper.pos : n.annotation.pos)

const READ_FILL: Record<Paper['readStatus'], string> = { unread: '#ffffff', reading: '#dcecff', done: '#cdeccf' }

export default function GraphView({ uid, frames, papers, citations, annotations, links, showAnnotations, selection, onSelect, onOpen }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 800, h: 600 })
  const nodeCache = useRef(new Map<string, FGNode>())
  const [hoverId, setHoverId] = useState<string | null>(null)
  const fgRef = useRef<ForceGraphMethods<FGNode, FGLink> | undefined>(undefined)
  const fitted = useRef(false)
  const lastClick = useRef<{ id: string; t: number } | null>(null)
  const draggingId = useRef<string | null>(null)
  // 화면 이동·확대가 바뀔 때마다 프레임 오버레이(제목줄·손잡이)를 다시 그려요
  const [, setViewTick] = useState(0)
  const rafRef = useRef(0)
  const bumpView = useCallback(() => {
    cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => setViewTick((t) => t + 1))
  }, [])
  // 드래그 중인 프레임은 저장 전까지 여기 값으로 그려요
  const [frameDraft, setFrameDraft] = useState<(Box & { id: string }) | null>(null)
  const [editingFrame, setEditingFrame] = useState<string | null>(null)
  const [drawing, setDrawing] = useState(false)
  const [drawBox, setDrawBox] = useState<Box | null>(null)
  // 마우스가 올라간 프레임에만 모서리 손잡이를 보여줘요
  const [hoverFrame, setHoverFrame] = useState<string | null>(null)
  const [colorMenu, setColorMenu] = useState<string | null>(null)

  // 팔레트 밖을 누르면 닫혀요
  useEffect(() => {
    if (!colorMenu) return
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement)?.closest?.('.frame-color-wrap')) setColorMenu(null)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [colorMenu])

  function trackFrameHover(e: React.PointerEvent) {
    const fg = fgRef.current
    const wrap = wrapRef.current
    if (!fg || !wrap || e.buttons) return
    const r = wrap.getBoundingClientRect()
    const p = fg.screen2GraphCoords(e.clientX - r.left, e.clientY - r.top)
    const pad = 14 / fg.zoom() // 테두리 살짝 바깥(손잡이 자리)까지 포함
    const hit = [...frames].reverse().find((f) => p.x >= f.x - pad && p.x <= f.x + f.w + pad && p.y >= f.y - 30 / fg.zoom() && p.y <= f.y + f.h + pad)
    const id = hit?.frameId ?? null
    if (id !== hoverFrame) setHoverFrame(id)
  }

  // F: 프레임 그리기 모드 켜기/끄기, Esc: 취소 (입력 중일 땐 무시)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t?.closest?.('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'f' || e.key === 'F') setDrawing((d) => !d)
      if (e.key === 'Escape') setDrawing(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const shownFrames = frames.map((f) => (frameDraft?.id === f.frameId ? { ...f, ...frameDraft } : f))

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // 노드 객체를 재사용해서 Firestore가 갱신돼도 레이아웃이 튀지 않게 해요.
  const data = useMemo(() => {
    const g = buildGraph(papers, citations, annotations, links, { showAnnotations })
    const next = new Map<string, FGNode>()
    const nodes = g.nodes.map((n) => {
      const prev = nodeCache.current.get(n.id)
      const node: FGNode = prev ? Object.assign(prev, n) : { ...n }
      const saved = storedPos(n)
      if (!prev && saved) {
        // 저장된 자리에 고정해서 시작 → 새로고침해도 배치가 그대로예요
        node.x = node.fx = saved.x
        node.y = node.fy = saved.y
      } else if (!prev && n.kind === 'annotation') {
        const parent = nodeCache.current.get(n.annotation.paperId)
        if (parent?.x != null) {
          node.x = parent.x + (Math.random() - 0.5) * 30
          node.y = (parent.y ?? 0) + (Math.random() - 0.5) * 30
        }
      }
      next.set(n.id, node)
      return node
    })
    nodeCache.current = next
    return { nodes, links: g.links.map((l) => ({ ...l })) as FGLink[] }
  }, [papers, citations, annotations, links, showAnnotations])

  // 다른 논문으로 이어진 메모는 "자기 논문 ↔ 대상" 사이 가운데에 둬요.
  // 메모 id → [자기 논문 id, 대상 논문 id들] (대상이 메모면 그 메모의 논문)
  const midAnchors = useMemo(() => {
    const m = new Map<string, { own: string; targets: string[] }>()
    if (!showAnnotations) return m
    const annById = new Map(annotations.map((a) => [a.annotationId, a]))
    const ids = new Set(data.nodes.map((n) => n.id))
    for (const l of links) {
      const src = annById.get(l.sourceId)
      if (!src || !ids.has(src.annotationId)) continue
      const tgt = l.targetType === 'paper' ? l.targetId : annById.get(l.targetId)?.paperId
      if (!tgt || tgt === src.paperId || !ids.has(tgt)) continue
      const e = m.get(src.annotationId) ?? { own: src.paperId, targets: [] }
      if (!e.targets.includes(tgt)) e.targets.push(tgt)
      m.set(src.annotationId, e)
    }
    return m
  }, [annotations, links, data, showAnnotations])
  // 가운데에서 살짝 비켜 둔 정도 (메모를 끌어서 조절, 최대 MID_SLACK까지)
  const midOffset = useRef(new Map<string, { x: number; y: number }>())
  const MID_SLACK = 28
  const midpointOf = (id: string) => {
    const a = midAnchors.get(id)
    if (!a) return null
    const own = nodeCache.current.get(a.own)
    if (own?.x == null || own.y == null) return null
    let tx = 0
    let ty = 0
    let k = 0
    for (const t of a.targets) {
      const n = nodeCache.current.get(t)
      if (n?.x == null || n.y == null) continue
      tx += n.x
      ty += n.y
      k++
    }
    if (!k) return null
    return { x: (own.x + tx / k) / 2, y: (own.y + ty / k) / 2 }
  }
  const clampOff = (dx: number, dy: number) => {
    const d = Math.hypot(dx, dy)
    return d > MID_SLACK ? { x: (dx / d) * MID_SLACK, y: (dy / d) * MID_SLACK } : { x: dx, y: dy }
  }
  /** 가운데 메모들을 지금 논문 위치에 맞춰 옮겨요 (매 프레임) */
  function placeMidNodes() {
    for (const id of midAnchors.keys()) {
      const n = nodeCache.current.get(id)
      const mid = midpointOf(id)
      if (!n || !mid) continue
      if (draggingId.current === id) {
        // 끄는 동안엔 손을 따라가되, 놓을 때 가운데 근처로 돌아와요
        if (n.x != null && n.y != null) midOffset.current.set(id, clampOff(n.x - mid.x, n.y - mid.y))
        continue
      }
      const off = midOffset.current.get(id) ?? { x: 0, y: 0 }
      n.x = n.fx = mid.x + off.x
      n.y = n.fy = mid.y + off.y
      n.vx = 0
      n.vy = 0
    }
  }

  // 논문 수가 바뀌면 다음 레이아웃이 끝났을 때 다시 화면에 맞춰요
  const paperCount = papers.length
  useEffect(() => {
    fitted.current = false
  }, [paperCount])

  // 인용선은 길게, 메모 → 소속 논문은 짧게
  useEffect(() => {
    const fg = fgRef.current
    if (!fg) return
    const link = fg.d3Force('link') as unknown as { distance: (fn: (l: FGLink) => number) => void } | undefined
    const endId = (x: string | FGNode) => (typeof x === 'string' ? x : x.id)
    link?.distance((l) => {
      // 가운데 메모에 걸린 선은 논문 사이 거리의 절반쯤으로
      if ((l.kind === 'belongs-linked' || l.kind === 'link') && midAnchors.has(endId(l.source))) return 60
      return l.kind === 'belongs' || l.kind === 'belongs-linked' ? 18 : l.kind === 'link' ? 70 : 90
    })
    const charge = fg.d3Force('charge') as unknown as { strength: (n: (node: FGNode) => number) => void } | undefined
    charge?.strength((n) => (n.kind === 'paper' ? -220 : -40))
    // 기본 center force는 무게중심을 원점으로 끌어서, 노드 하나를 옮기면
    // 고정 안 된 노드들이 반대로 밀려나요. 화면 맞춤은 zoomToFit이 하니 끕니다.
    fg.d3Force('center', null)
    fg.d3ReheatSimulation()
  }, [data, midAnchors])

  const selectedId = selection?.id ?? null
  const neighborIds = useMemo(() => {
    const s = new Set<string>()
    const focus = hoverId ?? selectedId
    if (!focus) return s
    for (const l of data.links) {
      const a = typeof l.source === 'string' ? l.source : l.source.id
      const b = typeof l.target === 'string' ? l.target : l.target.id
      if (a === focus) s.add(b)
      if (b === focus) s.add(a)
    }
    s.add(focus)
    return s
  }, [data, hoverId, selectedId])

  /** 그리기 모드: 빈 곳을 끌어서 시작점부터 크기를 정해 프레임을 만들어요 (피그마의 F) */
  function startDraw(e: React.PointerEvent) {
    const fg = fgRef.current
    const wrap = wrapRef.current
    if (!fg || !wrap || e.button !== 0) return
    e.preventDefault()
    const r = wrap.getBoundingClientRect()
    const toGraph = (cx: number, cy: number) => fg.screen2GraphCoords(cx - r.left, cy - r.top)
    const a = toGraph(e.clientX, e.clientY)
    let box: Box = { x: a.x, y: a.y, w: 0, h: 0 }
    const move = (ev: PointerEvent) => {
      const b = toGraph(ev.clientX, ev.clientY)
      box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }
      setDrawBox(box)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDrawBox(null)
      setDrawing(false)
      const k = fg.zoom()
      // 거의 안 끌었으면(클릭만) 기본 크기로 만들어요
      if (box.w * k < 12 || box.h * k < 12) box = { x: a.x, y: a.y, w: 360 / k, h: 240 / k }
      addFrame(uid, { title: tr(`프레임 ${frames.length + 1}`, `Frame ${frames.length + 1}`), color: FRAME_COLORS[frames.length % FRAME_COLORS.length], ...box })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** 프레임 제목줄을 끌면 이동(안의 노드도 같이), 네 모서리를 끌면 크기 조절 */
  function startFrameDrag(e: React.PointerEvent, f: Frame, mode: 'move' | Corner) {
    const fg = fgRef.current
    if (!fg || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const k = fg.zoom()
    const sx = e.clientX
    const sy = e.clientY
    const start: Box = { x: f.x, y: f.y, w: f.w, h: f.h }
    const carried = mode === 'move' ? data.nodes.filter((n) => inside(n, start)).map((n) => ({ n, x: n.x!, y: n.y! })) : []
    let cur = start
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / k
      const dy = (ev.clientY - sy) / k
      if (mode === 'move') {
        cur = { ...start, x: start.x + dx, y: start.y + dy }
      } else {
        // 잡은 모서리 쪽 변만 움직이고, 반대쪽 변은 고정해요
        const minW = 80 / k
        const minH = 60 / k
        let L = start.x
        let R = start.x + start.w
        let T = start.y
        let B = start.y + start.h
        if (mode.includes('w')) L = Math.min(L + dx, R - minW)
        if (mode.includes('e')) R = Math.max(R + dx, L + minW)
        if (mode.includes('n')) T = Math.min(T + dy, B - minH)
        if (mode.includes('s')) B = Math.max(B + dy, T + minH)
        cur = { x: L, y: T, w: R - L, h: B - T }
      }
      for (const c of carried) {
        c.n.x = c.n.fx = c.x + dx
        c.n.y = c.n.fy = c.y + dy
      }
      setFrameDraft({ id: f.frameId, ...cur })
    }
    const up = async () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('frame-dragging')
      try {
        await updateFrame(uid, f.frameId, cur)
        if (carried.length) {
          await saveNodePositions(uid, carried.map(({ n }) => ({ kind: n.kind, id: n.id, pos: { x: n.x!, y: n.y! } })))
        }
      } finally {
        setFrameDraft(null)
      }
    }
    document.body.classList.add('frame-dragging')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const linkColor = (l: FGLink) => {
    const c = EDGE_STYLE[l.kind].color
    const focus = hoverId ?? selectedId
    if (!focus) return c
    const a = typeof l.source === 'string' ? l.source : l.source.id
    const b = typeof l.target === 'string' ? l.target : l.target.id
    return a === focus || b === focus ? c : c + '44'
  }

  return (
    <div ref={wrapRef} className="graph-wrap" onPointerMove={trackFrameHover} onPointerLeave={() => setHoverFrame(null)}>
      {papers.length === 0 && (
        <div className="graph-empty">
          <p>{tr('아직 서재가 비어 있어요.', 'Your library is empty.')}</p>
          <p>{tr('위의 + 논문 추가 버튼이나, 펫에게 "논문 제목 추가해줘"라고 말해보세요.', 'Use + Add paper above, or tell the pet "add <paper title>".')}</p>
        </div>
      )}
      <ForceGraph2D<FGNode, FGLink>
        width={size.w}
        height={size.h}
        ref={fgRef}
        graphData={data}
        onEngineStop={() => {
          // 자리를 잡은 노드는 고정해요 → 한 노드를 끌어도 다른 노드는 그대로
          const moved: PosUpdate[] = []
          for (const n of data.nodes) {
            if (n.x != null && n.y != null) {
              n.fx = n.x
              n.fy = n.y
              const old = storedPos(n)
              if (!old || Math.abs(old.x - n.x) > 0.5 || Math.abs(old.y - n.y) > 0.5) {
                moved.push({ kind: n.kind, id: n.id, pos: { x: Math.round(n.x * 10) / 10, y: Math.round(n.y * 10) / 10 } })
              }
            }
          }
          // 바뀐 자리만 저장해요 (새로고침해도 유지)
          if (moved.length) saveNodePositions(uid, moved).catch((e) => console.warn('save positions failed', e))
          bumpView()
          if (!fitted.current && data.nodes.length > 0) {
            fitted.current = true
            const fg = fgRef.current
            fg?.zoomToFit(400, 80)
            // 노드가 한두 개일 땐 너무 확대되지 않게
            setTimeout(() => {
              if (fg && fg.zoom() > 2.5) fg.zoom(2.5, 300)
            }, 450)
          }
        }}
        nodeId="id"
        autoPauseRedraw={false}
        onZoom={bumpView}
        onRenderFramePre={(ctx, scale) => {
          placeMidNodes()
          // 프레임은 노드보다 먼저(뒤에) 그려요
          for (const f of shownFrames) {
            ctx.fillStyle = f.color + '14'
            ctx.strokeStyle = f.color + '99'
            ctx.lineWidth = 1.5 / scale
            ctx.beginPath()
            ctx.roundRect(f.x, f.y, f.w, f.h, 8 / scale)
            ctx.fill()
            ctx.stroke()
          }
          if (drawBox) {
            ctx.fillStyle = '#2f6fed14'
            ctx.strokeStyle = '#2f6fed'
            ctx.lineWidth = 1.5 / scale
            ctx.setLineDash([6 / scale, 4 / scale])
            ctx.strokeRect(drawBox.x, drawBox.y, drawBox.w, drawBox.h)
            ctx.fillRect(drawBox.x, drawBox.y, drawBox.w, drawBox.h)
            ctx.setLineDash([])
          }
        }}
        backgroundColor="#fbfaf7"
        cooldownTicks={120}
        maxZoom={6}
        minZoom={0.2}
        linkDirectionalArrowLength={(l) => (l.kind === 'belongs' || l.kind === 'belongs-linked' || (l.kind === 'link' && l.direction === 'none') ? 0 : 5)}
        linkDirectionalArrowRelPos={0.92}
        linkColor={linkColor}
        linkCanvasObjectMode={(l) => (l.kind === 'link' && l.direction === 'both' ? 'after' : undefined)}
        linkCanvasObject={(l, ctx) => {
          // 양방향(↔) 연결: 라이브러리가 그린 대상 쪽 화살표에 더해 출발점 쪽 화살표를 그려요.
          const s = l.source as FGNode
          const t = l.target as FGNode
          if (typeof s !== 'object' || typeof t !== 'object' || s.x == null || s.y == null || t.x == null || t.y == null) return
          const dx = t.x - s.x
          const dy = t.y - s.y
          const len = Math.hypot(dx, dy)
          if (len < 1) return
          const ux = dx / len
          const uy = dy / len
          const L = 5
          const H = L / 1.6 / 2
          const d = 4 + (len - 8) * 0.08 // 대상 쪽 화살표(0.92)와 대칭
          const tipX = s.x + ux * d
          const tipY = s.y + uy * d
          const backX = tipX + ux * L
          const backY = tipY + uy * L
          ctx.beginPath()
          ctx.moveTo(tipX, tipY)
          ctx.lineTo(backX - uy * H, backY + ux * H)
          ctx.lineTo(backX + uy * H, backY - ux * H)
          ctx.closePath()
          ctx.fillStyle = linkColor(l)
          ctx.fill()
        }}
        linkWidth={(l) => EDGE_STYLE[l.kind].width}
        linkLineDash={(l) => EDGE_STYLE[l.kind].dash}
        linkLabel={(l) => (l.kind === 'link' ? l.label ?? '' : l.kind === 'citation-user' ? tr('직접 표시한 인용', 'Citation you marked') : l.kind === 'citation-api' ? tr('인용 (Semantic Scholar)', 'Citation (Semantic Scholar)') : '')}
        nodeLabel={(n) => (n.kind === 'paper' ? n.paper.title : n.annotation.highlightText ?? n.annotation.comment)}
        onNodeHover={(n) => setHoverId(n?.id ?? null)}
        onNodeClick={(n) => {
          const now = Date.now()
          const prev = lastClick.current
          if (prev && prev.id === n.id && now - prev.t < 350) {
            lastClick.current = null
            onOpen({ kind: n.kind, id: n.id })
            return
          }
          lastClick.current = { id: n.id, t: now }
          onSelect({ kind: n.kind, id: n.id })
        }}
        onNodeDrag={(n) => {
          if (draggingId.current === n.id) return
          draggingId.current = n.id
          // 끌고 있는 노드와 선으로 이어진 노드(인용·연결)와 그 메모 노드만 풀어서 따라오게 해요.
          const follow = new Set<string>()
          for (const l of data.links) {
            const a = typeof l.source === 'string' ? l.source : l.source.id
            const b = typeof l.target === 'string' ? l.target : l.target.id
            if (a === n.id) follow.add(b)
            if (b === n.id) follow.add(a)
          }
          for (const m of data.nodes) {
            if (m.kind === 'annotation' && follow.has(m.annotation.paperId)) follow.add(m.id)
          }
          for (const m of data.nodes) {
            if (m.id !== n.id && follow.has(m.id)) {
              m.fx = undefined
              m.fy = undefined
            }
          }
        }}
        onNodeDragEnd={(n) => {
          draggingId.current = null
          n.fx = n.x
          n.fy = n.y
          if (midAnchors.has(n.id)) placeMidNodes()
          // 따라온 노드들은 레이아웃이 멈출 때(onEngineStop) 다시 고정돼요.
        }}
        onBackgroundClick={() => onSelect(null)}
        nodeCanvasObjectMode={() => 'replace'}
        nodePointerAreaPaint={(n, color, ctx) => {
          ctx.fillStyle = color
          const r = n.kind === 'paper' ? 9 : 5
          ctx.beginPath()
          ctx.arc(n.x ?? 0, n.y ?? 0, r + 2, 0, Math.PI * 2)
          ctx.fill()
        }}
        nodeCanvasObject={(n, ctx, scale) => {
          const x = n.x ?? 0
          const y = n.y ?? 0
          const focus = hoverId ?? selectedId
          const dim = focus && !neighborIds.has(n.id)
          ctx.globalAlpha = dim ? 0.25 : 1
          if (n.kind === 'paper') {
            const p = n.paper
            const r = 9
            ctx.beginPath()
            ctx.arc(x, y, r, 0, Math.PI * 2)
            ctx.fillStyle = READ_FILL[p.readStatus]
            ctx.fill()
            // 선 굵기·점선 간격은 화면 픽셀 기준으로 고정 (확대해도 뭉툭해지지 않게)
            ctx.lineWidth = (n.id === selectedId ? 2.5 : 1.5) / scale
            ctx.strokeStyle = n.id === selectedId ? '#222' : '#555'
            ctx.setLineDash(p.hasPdf ? [] : [4 / scale, 3 / scale]) // PDF 없으면 점선 노드
            ctx.stroke()
            ctx.setLineDash([])
            const fontSize = Math.max(10 / scale, 2.5)
            if (scale > 0.9 || n.id === selectedId || n.id === hoverId) {
              ctx.font = `${fontSize}px system-ui, sans-serif`
              ctx.fillStyle = '#333'
              ctx.textAlign = 'center'
              ctx.textBaseline = 'top'
              const label = p.title.length > 38 ? p.title.slice(0, 36) + '…' : p.title
              ctx.fillText(label, x, y + r + 2)
              if (p.year) {
                ctx.fillStyle = '#888'
                ctx.fillText(String(p.year), x, y + r + 3 + fontSize)
              }
            }
          } else {
            const a = n.annotation
            const s = 4.5
            ctx.fillStyle = a.color
            ctx.strokeStyle = n.id === selectedId ? '#222' : '#ffffff'
            ctx.lineWidth = (n.id === selectedId ? 2 : 1) / scale
            ctx.beginPath()
            // 하이라이트 메모 = 마름모, 논문 전체 메모 = 사각형
            if (a.highlightText) {
              ctx.moveTo(x, y - s - 1)
              ctx.lineTo(x + s + 1, y)
              ctx.lineTo(x, y + s + 1)
              ctx.lineTo(x - s - 1, y)
              ctx.closePath()
            } else {
              ctx.rect(x - s, y - s, s * 2, s * 2)
            }
            ctx.fill()
            ctx.stroke()
          }
          ctx.globalAlpha = 1
        }}
      />
      <button
        className={`frame-add ${drawing ? 'on' : ''}`}
        onClick={() => setDrawing((d) => !d)}
        title={tr('누른 뒤 그래프 위를 끌어서 프레임을 그려요 (단축키 F, 취소 Esc)', 'Click, then drag on the graph to draw a frame (shortcut F, cancel Esc)')}
      >
        ▭ {drawing ? tr('끌어서 프레임 그리기… (Esc 취소)', 'Drag to draw a frame… (Esc to cancel)') : tr('프레임 (F)', 'Frame (F)')}
      </button>
      {drawing && <div className="frame-draw" onPointerDown={startDraw} />}
      <div className="frame-layer">
        {shownFrames.map((f) => {
          const fg = fgRef.current
          if (!fg) return null
          const a = fg.graph2ScreenCoords(f.x, f.y)
          const b = fg.graph2ScreenCoords(f.x + f.w, f.y + f.h)
          return (
            <div key={f.frameId}>
              <div
                className="frame-bar"
                style={{ left: a.x, top: a.y - 24, maxWidth: Math.max(b.x - a.x, 120), color: f.color }}
                onPointerDown={(e) => startFrameDrag(e, f, 'move')}
                onDoubleClick={() => setEditingFrame(f.frameId)}
                title={tr('끌어서 옮기기 (안에 있는 노드도 같이) · 더블클릭해서 이름 바꾸기', 'Drag to move (nodes inside move too) · Double-click to rename')}
              >
                {editingFrame === f.frameId ? (
                  <input
                    autoFocus
                    defaultValue={f.title}
                    onPointerDown={(e) => e.stopPropagation()}
                    onBlur={(e) => {
                      setEditingFrame(null)
                      const t = e.target.value.trim() || tr('프레임', 'Frame')
                      if (t !== f.title) updateFrame(uid, f.frameId, { title: t })
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                      if (e.key === 'Escape') setEditingFrame(null)
                    }}
                  />
                ) : (
                  <span className="frame-title">{f.title}</span>
                )}
                <span className="frame-color-wrap" onPointerDown={(e) => e.stopPropagation()}>
                  <button
                    className={`frame-dot ${colorMenu === f.frameId ? 'open' : ''}`}
                    style={{ background: f.color }}
                    title={tr('색 바꾸기', 'Change color')}
                    onClick={() => setColorMenu((m) => (m === f.frameId ? null : f.frameId))}
                  />
                  {colorMenu === f.frameId && (
                    <span className="frame-palette">
                      {FRAME_COLORS.map((c) => (
                        <button
                          key={c}
                          className={c === f.color ? 'on' : ''}
                          style={{ background: c }}
                          title={c}
                          onClick={() => {
                            setColorMenu(null)
                            if (c !== f.color) updateFrame(uid, f.frameId, { color: c })
                          }}
                        />
                      ))}
                    </span>
                  )}
                </span>
                <button
                  className="frame-x"
                  title={tr('프레임 삭제 (노드는 그대로)', 'Delete frame (nodes stay)')}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => confirm(tr(`"${f.title}" 프레임을 삭제할까요? 안의 노드는 그대로 남아요.`, `Delete frame "${f.title}"? Nodes inside will stay.`)) && deleteFrame(uid, f.frameId)}
                >
                  ✕
                </button>
              </div>
              {(hoverFrame === f.frameId || frameDraft?.id === f.frameId) && CORNERS.map((c) => (
                <div
                  key={c}
                  className={`frame-handle ${c}`}
                  style={{ left: (c.includes('w') ? a.x : b.x) - 5, top: (c.includes('n') ? a.y : b.y) - 5, borderColor: f.color }}
                  onPointerDown={(e) => startFrameDrag(e, f, c)}
                  title={tr('끌어서 크기 조절', 'Drag to resize')}
                />
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
