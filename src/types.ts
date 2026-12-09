import type { Timestamp } from 'firebase/firestore'

/** 6축 카드 키 */
export const AXES = ['novelty', 'significance', 'gap', 'approach', 'results', 'data'] as const
export type Axis = (typeof AXES)[number]

export const AXIS_META: Record<Axis, { label: string; hint: string; color: string }> = {
  novelty: { label: 'Novelty', hint: "What's new", color: '#e4572e' },
  significance: { label: 'Significance', hint: 'Why it matters', color: '#f29e4c' },
  gap: { label: 'Gap', hint: 'Literature gap', color: '#8e6fd8' },
  approach: { label: 'Approach', hint: 'How it filled the gap', color: '#2e86ab' },
  results: { label: 'Results', hint: 'What it achieved', color: '#3bb273' },
  data: { label: 'Data', hint: 'Data used', color: '#7a7a7a' },
}

export type AxisCard = Partial<Record<Axis, string>> & { updatedAt?: Timestamp }

/** users/{uid} */
export interface UserDoc {
  uid: string
  displayName: string | null
  email: string | null
  photoURL: string | null
  createdAt: Timestamp
}

export type ReadStatus = 'unread' | 'reading' | 'done'

/** users/{uid}/papers/{paperId} — paperId = Semantic Scholar paperId (수동 추가는 manual_*) */
export interface Paper {
  paperId: string
  doi: string | null
  title: string
  authors: string[]
  year: number | null
  venue: string
  abstract: string
  hasPdf: boolean
  readStatus: ReadStatus
  pdfPath: string | null
  axes: AxisCard
  /** 이 논문의 참고문헌 목록 (Semantic Scholar에서 한 번 받아 저장, S2 논문만) */
  refs?: Reference[]
  /** 참고문헌을 한 번 불러와 봤는지 (빈 목록이어도 true → 논문 추가 때마다 다시 요청하지 않아요) */
  refsChecked?: boolean
  /** 그래프에서 마지막으로 놓인 자리 (새로고침해도 유지) */
  pos?: GraphPos
  addedAt: Timestamp
}

export interface GraphPos {
  x: number
  y: number
}

/** users/{uid}/frames/{frameId} — 그래프 노드 뒤에 까는 피그마식 프레임 */
export interface Frame {
  frameId: string
  title: string
  color: string
  x: number
  y: number
  w: number
  h: number
  createdAt: Timestamp
}

/** 참고문헌 한 줄. paperId가 null이면 S2에 등록되지 않은 문헌이에요. */
export interface Reference {
  paperId: string | null
  title: string
  year: number | null
  doi: string | null
}

export type CitationSource = 'api' | 'user'

/** users/{uid}/citations/{from_to} — from이 to를 인용 */
export interface Citation {
  citationId: string
  fromPaperId: string
  toPaperId: string
  source: CitationSource
  createdAt: Timestamp
}

export interface HighlightRect {
  x: number
  y: number
  width: number
  height: number
}

/** users/{uid}/annotations/{annotationId} */
export interface Annotation {
  annotationId: string
  paperId: string
  pageNumber: number | null
  /** null = 논문 전체에 다는 메모 */
  highlightText: string | null
  comment: string
  /** 페이지 크기 대비 0~1 비율 좌표 */
  position: { rects: HighlightRect[] } | null
  axis: Axis | null
  color: string
  pos?: GraphPos
  createdAt: Timestamp
}

export type LinkTargetType = 'paper' | 'annotation'

/** forward: 메모 → 대상(→), both: 양방향(↔), none: 화살표 없음(—) */
export type LinkDirection = 'forward' | 'both' | 'none'

/** users/{uid}/links/{linkId} — 출발점은 항상 annotation */
export interface Link {
  linkId: string
  sourceType: 'annotation'
  sourceId: string
  targetType: LinkTargetType
  targetId: string
  label: string
  /** 없으면 'forward' (예전 데이터) */
  direction?: LinkDirection
  createdAt: Timestamp
}

export type PetStage = 'egg' | 'baby' | 'grown'

/** users/{uid}/pet/state */
export interface PetState {
  name: string
  xp: number
  stage: PetStage
  mood: string
  position: { x: number; y: number }
  lastSeenAt: Timestamp
  /** 개인화: 몸 색 (#rrggbb). 없으면 기본 노랑 */
  color?: string
  /** 개인화: 말투 */
  tone?: PetTone
  /** 개인화: 펫에게 바라는 성격·역할 (자유 입력, Gemini에 전달) */
  personaNote?: string
}

export type PetTone = 'friendly' | 'calm' | 'playful'

/** users/{uid}/petSessions/{sessionId} — 대화 이름 (사용자가 바꾼 경우만 있어요) */
export interface PetSession {
  sessionId: string
  title: string
}

export type PetAction = 'add_paper' | 'find_pdf' | null

/** users/{uid}/petMessages/{messageId} */
export interface PetMessage {
  messageId: string
  /** 대화 세션. 예전 메시지엔 없어요 → '이전 대화'(LEGACY_SESSION)로 묶어요 */
  sessionId?: string
  role: 'user' | 'pet'
  text: string
  action: PetAction
  relatedPaperId: string | null
  /** add_paper 제안일 때 후보 목록 (UI용, 선택 사항) */
  /** paperId가 비어 있으면 Crossref 결과 → doi로 추가해요 */
  candidates?: { paperId: string; title: string; year: number | null; authors: string[]; doi?: string | null; venue?: string }[]
  createdAt: Timestamp
}

export type ActivityType = 'add' | 'read' | 'annotate'

/** users/{uid}/activities/{activityId} */
export interface Activity {
  activityId: string
  type: ActivityType
  xp: number
  paperId: string
  createdAt: Timestamp
}
