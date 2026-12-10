import type { Timestamp } from 'firebase/firestore'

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
  refs?: Reference[]
  refsChecked?: boolean
  pos?: GraphPos
  addedAt: Timestamp
}

export interface GraphPos {
  x: number
  y: number
}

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

export interface Reference {
  paperId: string | null
  title: string
  year: number | null
  doi: string | null
}

export type CitationSource = 'api' | 'user'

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
  highlightText: string | null
  comment: string
  position: { rects: HighlightRect[] } | null
  axis: Axis | null
  color: string
  pos?: GraphPos
  createdAt: Timestamp
}

export type LinkTargetType = 'paper' | 'annotation'

export type LinkDirection = 'forward' | 'both' | 'none'

export interface Link {
  linkId: string
  sourceType: 'annotation'
  sourceId: string
  targetType: LinkTargetType
  targetId: string
  label: string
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
  color?: string
  tone?: PetTone
  personaNote?: string
}

export type PetTone = 'friendly' | 'calm' | 'playful'

export interface PetSession {
  sessionId: string
  title: string
}

export type PetAction = 'add_paper' | 'find_pdf' | null

/** users/{uid}/petMessages/{messageId} */
export interface PetMessage {
  messageId: string
  sessionId?: string
  role: 'user' | 'pet'
  text: string
  action: PetAction
  relatedPaperId: string | null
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
