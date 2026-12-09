import type { Annotation, Citation, Link, LinkDirection, Paper } from '../types'

export type GraphNode =
  | { id: string; kind: 'paper'; paper: Paper; x?: number; y?: number }
  | { id: string; kind: 'annotation'; annotation: Annotation; x?: number; y?: number }

export type EdgeKind = 'citation-api' | 'citation-user' | 'link' | 'belongs' | 'belongs-linked'

export interface GraphEdge {
  id: string
  source: string
  target: string
  kind: EdgeKind
  label?: string
  /** kind === 'link'일 때만 */
  direction?: LinkDirection
}

export const EDGE_STYLE: Record<EdgeKind, { color: string; dash: number[] | null; width: number }> = {
  'citation-api': { color: '#9a9a9a', dash: null, width: 1.4 }, // 회색 실선
  'citation-user': { color: '#9a9a9a', dash: [4, 3], width: 1.4 }, // 회색 점선
  link: { color: '#f5c518', dash: [5, 3], width: 2 }, // 노란 점선
  belongs: { color: '#d6d6d6', dash: null, width: 0.6 }, // 메모 → 소속 논문
  'belongs-linked': { color: '#f5c518', dash: [5, 3], width: 2 }, // 연결이 있는 메모 → 소속 논문 (연결선과 이어 보이게)
}

/**
 * nodes = papers + annotations
 * links = citations (api / user) + links + annotation.paperId
 */
export function buildGraph(
  papers: Paper[],
  citations: Citation[],
  annotations: Annotation[],
  links: Link[],
  opts: { showAnnotations: boolean },
) {
  const nodes: GraphNode[] = papers.map((p) => ({ id: p.paperId, kind: 'paper', paper: p }))
  const ids = new Set(nodes.map((n) => n.id))

  if (opts.showAnnotations) {
    for (const a of annotations) {
      if (!ids.has(a.paperId)) continue
      nodes.push({ id: a.annotationId, kind: 'annotation', annotation: a })
      ids.add(a.annotationId)
    }
  }

  const edges: GraphEdge[] = []
  for (const c of citations) {
    if (!ids.has(c.fromPaperId) || !ids.has(c.toPaperId)) continue
    edges.push({
      id: c.citationId,
      source: c.fromPaperId,
      target: c.toPaperId,
      kind: c.source === 'api' ? 'citation-api' : 'citation-user',
    })
  }
  if (opts.showAnnotations) {
    // 해석적 연결이 걸린 메모는 소속 논문까지의 선도 노란 점선으로 그려서, 논문 → 메모 → 대상이 한 줄로 이어져 보이게 해요.
    const linked = new Set<string>()
    for (const l of links) {
      linked.add(l.sourceId)
      if (l.targetType === 'annotation') linked.add(l.targetId)
    }
    for (const a of annotations) {
      if (!ids.has(a.annotationId)) continue
      edges.push({ id: `belongs_${a.annotationId}`, source: a.annotationId, target: a.paperId, kind: linked.has(a.annotationId) ? 'belongs-linked' : 'belongs' })
    }
  }
  for (const l of links) {
    // 메모 노드를 숨겼을 땐 출발점을 소속 논문으로 끌어올려 보여줘요.
    let src = l.sourceId
    if (!ids.has(src)) src = annotations.find((a) => a.annotationId === l.sourceId)?.paperId ?? ''
    let tgt = l.targetId
    if (!ids.has(tgt) && l.targetType === 'annotation') tgt = annotations.find((a) => a.annotationId === l.targetId)?.paperId ?? ''
    if (!ids.has(src) || !ids.has(tgt) || src === tgt) continue
    edges.push({ id: l.linkId, source: src, target: tgt, kind: 'link', label: l.label, direction: l.direction ?? 'forward' })
  }
  return { nodes, links: edges }
}
