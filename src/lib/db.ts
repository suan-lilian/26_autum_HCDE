import type { User } from 'firebase/auth'
import {
  collection,
  deleteField,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore'
import { deleteObject, ref as storageRef, uploadBytes } from 'firebase/storage'
import { db, storage } from '../firebase'
import type {
  ActivityType,
  Annotation,
  Axis,
  AxisCard,
  Citation,
  Frame,
  GraphPos,
  Link,
  LinkDirection,
  Reference,
  LinkTargetType,
  Paper,
  PetStage,
  PetState,
  ReadStatus,
} from '../types'
import { AXIS_META } from '../types'
import { getPaper, getReferenceList, isManualId, S2BusyError, type S2Paper } from './s2'
import { findDoiByTitle, getCrossrefReferences, normDoi } from './crossref'

// ── 경로 ──────────────────────────────────────────────
export const userDoc = (uid: string) => doc(db, 'users', uid)
export const col = (uid: string, name: string) => collection(db, 'users', uid, name)
export const petDoc = (uid: string) => doc(db, 'users', uid, 'pet', 'state')
export const pdfStoragePath = (uid: string, paperId: string) => `users/${uid}/pdfs/${paperId}.pdf`
export const citationId = (from: string, to: string) => `${from}_${to}`

// ── 사용자 / 펫 초기화 ────────────────────────────────
export async function ensureUser(user: User) {
  const uref = userDoc(user.uid)
  const snap = await getDoc(uref)
  if (!snap.exists()) {
    await setDoc(uref, {
      uid: user.uid,
      displayName: user.displayName,
      email: user.email,
      photoURL: user.photoURL,
      createdAt: serverTimestamp(),
    })
  }
  const pref = petDoc(user.uid)
  const psnap = await getDoc(pref)
  if (!psnap.exists()) {
    await setDoc(pref, {
      name: '페이퍼',
      level: 1,
      xp: 0,
      stage: 'egg',
      mood: 'sleepy',
      position: { x: 0, y: 0 },
      lastSeenAt: serverTimestamp(),
    } satisfies Omit<PetState, 'lastSeenAt'> & { lastSeenAt: unknown })
  } else {
    await updateDoc(pref, { lastSeenAt: serverTimestamp() })
  }
}

// ── XP / 활동 ─────────────────────────────────────────
export const XP_FOR: Record<ActivityType, number> = { add: 10, read: 15, annotate: 3 }
export const XP_PER_LEVEL = 100

export function levelFor(xp: number) {
  return Math.floor(xp / XP_PER_LEVEL) + 1
}
export function stageFor(level: number): PetStage {
  if (level < 2) return 'egg'
  if (level < 5) return 'baby'
  return 'grown'
}

/** 활동을 기록하고, 같은 트랜잭션에서 펫 xp/level/stage/mood를 갱신해요. */
export async function logActivity(uid: string, type: ActivityType, paperId: string) {
  const xp = XP_FOR[type]
  const aref = doc(col(uid, 'activities'))
  await runTransaction(db, async (tx) => {
    const psnap = await tx.get(petDoc(uid))
    const pet = psnap.data() as PetState | undefined
    const newXp = (pet?.xp ?? 0) + xp
    const level = levelFor(newXp)
    tx.set(aref, { activityId: aref.id, type, xp, paperId, createdAt: serverTimestamp() })
    tx.set(
      petDoc(uid),
      {
        xp: newXp,
        level,
        stage: stageFor(level),
        mood: type === 'read' ? 'proud' : type === 'annotate' ? 'curious' : 'happy',
        lastSeenAt: serverTimestamp(),
      },
      { merge: true },
    )
  })
}

export async function updatePet(uid: string, patch: Partial<Pick<PetState, 'name' | 'position' | 'mood'>>) {
  await updateDoc(petDoc(uid), patch)
}

// ── 논문 ──────────────────────────────────────────────
export function paperFromS2(p: S2Paper): Omit<Paper, 'addedAt'> {
  return {
    paperId: p.paperId,
    doi: p.externalIds?.DOI ?? null,
    title: p.title,
    authors: (p.authors ?? []).map((a) => a.name),
    year: p.year ?? null,
    venue: p.venue ?? '',
    abstract: p.abstract ?? '',
    hasPdf: false,
    readStatus: 'unread',
    pdfPath: null,
    axes: {},
  }
}

/**
 * Semantic Scholar 논문을 추가해요. ID = S2 paperId라서 이미 있으면 그대로 둬요.
 * 추가 후 서재 안의 논문들과 인용선을 자동으로 계산해요.
 */
export async function addPaperFromS2(
  uid: string,
  p: S2Paper,
  library: Paper[],
): Promise<{ added: boolean; citations: Promise<number> | null }> {
  const pref = doc(col(uid, 'papers'), p.paperId)
  const existing = await getDoc(pref)
  if (existing.exists()) return { added: false, citations: null }
  await setDoc(pref, { ...paperFromS2(p), addedAt: serverTimestamp() })
  await logActivity(uid, 'add', p.paperId)
  // 인용 갱신은 기다리지 않아요. 실패해도 논문 추가는 유지되고, 결과는 호출한 쪽이 알려줘요.
  const citations = refreshCitations(uid, p.paperId, [...library, { paperId: p.paperId, doi: p.externalIds?.DOI ?? null, title: p.title }], [])
  citations.catch((e) => console.warn('citation refresh failed', e))
  return { added: true, citations }
}

/**
 * DOI로 추가: Semantic Scholar에 있으면 S2 논문으로(참고문헌·인용선까지),
 * 없거나 계속 막히면 Crossref 정보로 직접 추가하고 참고문헌은 Crossref에서 받아요.
 */
export async function addPaperByDoi(
  uid: string,
  c: { doi: string; title: string; authors: string[]; year: number | null; venue: string },
  library: Paper[],
): Promise<{ paperId: string; citations: Promise<number> | null }> {
  const dup = library.find((p) => normDoi(p.doi) === normDoi(c.doi))
  if (dup) return { paperId: dup.paperId, citations: null }
  try {
    const p = await getPaper(`DOI:${c.doi}`)
    const r = await addPaperFromS2(uid, p, library)
    return { paperId: p.paperId, citations: r.citations }
  } catch {
    const paperId = await addManualPaper(uid, { ...c })
    const citations = refreshCitations(uid, paperId, [...library, { paperId, doi: c.doi, title: c.title }], [])
    citations.catch((e) => console.warn('citation refresh failed', e))
    return { paperId, citations }
  }
}

/** API에 없는 논문(KCI, 학위논문, 서지정보만 있는 논문 등) 직접 추가 */
export async function addManualPaper(
  uid: string,
  fields: { title: string; authors: string[]; year: number | null; venue: string; doi: string | null },
) {
  const pref = doc(col(uid, 'papers'))
  const paperId = `manual_${pref.id}`
  await setDoc(doc(col(uid, 'papers'), paperId), {
    paperId,
    ...fields,
    abstract: '',
    hasPdf: false,
    readStatus: 'unread',
    pdfPath: null,
    axes: {},
    addedAt: serverTimestamp(),
  })
  await logActivity(uid, 'add', paperId)
  return paperId
}

export async function updatePaper(uid: string, paperId: string, patch: Partial<Pick<Paper, 'title' | 'venue' | 'year'>>) {
  await updateDoc(doc(col(uid, 'papers'), paperId), patch)
}

export async function setReadStatus(uid: string, paper: Paper, status: ReadStatus) {
  await updateDoc(doc(col(uid, 'papers'), paper.paperId), { readStatus: status })
  if (status === 'done' && paper.readStatus !== 'done') await logActivity(uid, 'read', paper.paperId)
}

export async function updateAxis(uid: string, paperId: string, axis: Axis, value: string) {
  await updateDoc(doc(col(uid, 'papers'), paperId), {
    [`axes.${axis}`]: value,
    'axes.updatedAt': serverTimestamp(),
  } as Record<string, unknown>)
}

export async function uploadPdf(uid: string, paperId: string, file: File) {
  const path = pdfStoragePath(uid, paperId)
  await uploadBytes(storageRef(storage, path), file, { contentType: 'application/pdf' })
  await updateDoc(doc(col(uid, 'papers'), paperId), { hasPdf: true, pdfPath: path })
}

export async function removePdf(uid: string, paper: Paper) {
  if (paper.pdfPath) await deleteObject(storageRef(storage, paper.pdfPath)).catch(() => {})
  await updateDoc(doc(col(uid, 'papers'), paper.paperId), { hasPdf: false, pdfPath: null })
}

/** 논문과, 그 논문에 걸린 인용·메모·연결을 함께 지워요. */
export async function deletePaper(
  uid: string,
  paper: Paper,
  all: { citations: Citation[]; annotations: Annotation[]; links: Link[] },
) {
  const batch = writeBatch(db)
  batch.delete(doc(col(uid, 'papers'), paper.paperId))
  for (const c of all.citations)
    if (c.fromPaperId === paper.paperId || c.toPaperId === paper.paperId)
      batch.delete(doc(col(uid, 'citations'), c.citationId))
  const annIds = new Set(all.annotations.filter((a) => a.paperId === paper.paperId).map((a) => a.annotationId))
  for (const id of annIds) batch.delete(doc(col(uid, 'annotations'), id))
  for (const l of all.links)
    if (annIds.has(l.sourceId) || l.targetId === paper.paperId || annIds.has(l.targetId))
      batch.delete(doc(col(uid, 'links'), l.linkId))
  await batch.commit()
  if (paper.pdfPath) await deleteObject(storageRef(storage, paper.pdfPath)).catch(() => {})
}

// ── 인용 ──────────────────────────────────────────────
/**
 * paperId에 대한 API 인용선을 다시 계산해요.
 * source == "api"인 것만 지우고 다시 쓰니까, 직접 표시한 인용(source: "user")은 남아요.
 */
/**
 * 서재 안 논문들 사이의 API 인용선을 다시 계산해요.
 * 각 논문의 참고문헌 목록(refs)을 논문 문서에 저장해 두고 재사용해서,
 * 새 논문을 추가할 때는 Semantic Scholar 요청이 그 논문 1번이면 돼요.
 *
 * paperId를 주면 그 논문의 참고문헌을 새로 받고 그 논문에 닿는 인용선만,
 * null이면 모든 논문의 참고문헌을 새로 받아 전체를 갱신해요.
 * 직접 표시한 인용(source: 'user')은 건드리지 않아요.
 */
export async function refreshCitations(
  uid: string,
  paperId: string | null,
  library: (Pick<Paper, 'paperId' | 'doi'> & Partial<Pick<Paper, 'refs' | 'refsChecked' | 'title'>>)[],
  existing: Citation[],
) {
  const all = [...new Map(library.map((p) => [p.paperId, p])).values()]
  const lib = new Set(all.map((p) => p.paperId))
  // 참고문헌에 S2 id가 없을 때(Crossref) DOI로 서재 논문을 찾아요.
  const byDoi = new Map(all.filter((p) => p.doi).map((p) => [normDoi(p.doi)!, p.paperId]))

  const refs = new Map<string, string[]>()
  for (const p of all) {
    // 다시 받는 경우: 전체 새로고침(↻) · 방금 추가/갱신한 논문 · 아직 한 번도 확인 안 한 논문.
    // 확인해 봤는데 비어 있던 논문(ACM·IEEE 등)은 다른 논문을 추가할 때마다 다시 요청하지 않아요.
    const stale = paperId === null || p.paperId === paperId || !p.refs || (p.refs.length === 0 && !p.refsChecked)
    let list = p.refs ?? []
    if (stale) {
      // 직접 추가한 논문에 DOI가 없으면 제목으로 Crossref에서 DOI를 찾아 저장해요.
      let doi = p.doi
      if (!doi && isManualId(p.paperId) && p.title) {
        doi = await findDoiByTitle(p.title).catch(() => null)
        if (doi) {
          await updateDoc(doc(col(uid, 'papers'), p.paperId), { doi })
          byDoi.set(doi, p.paperId)
        }
      }
      if (!isManualId(p.paperId) || doi) {
        list = await loadReferences({ paperId: p.paperId, doi })
      }
      await updateDoc(doc(col(uid, 'papers'), p.paperId), { refs: list, refsChecked: true, refIds: deleteField() })
    }
    refs.set(
      p.paperId,
      list.map((r) => (r.paperId && lib.has(r.paperId) ? r.paperId : (r.doi && byDoi.get(normDoi(r.doi)!)) || null)).filter((x): x is string => !!x),
    )
  }

  const want = new Map<string, { from: string; to: string }>()
  for (const [from, cited] of refs) {
    for (const to of cited) {
      if (!lib.has(to) || to === from) continue
      if (paperId && from !== paperId && to !== paperId) continue
      want.set(citationId(from, to), { from, to })
    }
  }

  const batch = writeBatch(db)
  const existingById = new Map(existing.map((c) => [c.citationId, c]))
  for (const c of existing) {
    const touches = !paperId || c.fromPaperId === paperId || c.toPaperId === paperId
    if (touches && c.source === 'api' && !want.has(c.citationId)) batch.delete(doc(col(uid, 'citations'), c.citationId))
  }
  for (const [id, e] of want) {
    if (existingById.has(id)) continue // api든 user든 이미 있으면 유지
    batch.set(doc(col(uid, 'citations'), id), {
      citationId: id,
      fromPaperId: e.from,
      toPaperId: e.to,
      source: 'api',
      createdAt: serverTimestamp(),
    })
  }
  await batch.commit()
  return want.size
}

/**
 * 참고문헌 목록: Semantic Scholar 먼저, 비어 있거나(ACM·IEEE 등 출판사가 숨긴 경우) S2가 바쁘면 Crossref.
 */
async function loadReferences(p: Pick<Paper, 'paperId' | 'doi'>): Promise<Reference[]> {
  let list: Reference[] = []
  if (!isManualId(p.paperId)) {
    try {
      list = await getReferenceList(p.paperId) // s2.ts 큐가 1.1초 간격으로 보내요
    } catch (e) {
      if (!(e instanceof S2BusyError) || !p.doi) throw e
    }
  }
  if (list.length === 0 && p.doi) list = await getCrossrefReferences(p.doi)
  return list
}

export async function refreshAllCitations(uid: string, papers: Paper[], existing: Citation[]) {
  return refreshCitations(uid, null, papers, existing)
}

export async function addUserCitation(uid: string, from: string, to: string) {
  const id = citationId(from, to)
  await setDoc(doc(col(uid, 'citations'), id), {
    citationId: id,
    fromPaperId: from,
    toPaperId: to,
    source: 'user',
    createdAt: serverTimestamp(),
  })
}

export async function deleteCitation(uid: string, id: string) {
  const b = writeBatch(db)
  b.delete(doc(col(uid, 'citations'), id))
  await b.commit()
}

// ── 메모(annotation) ─────────────────────────────────
export async function addAnnotation(
  uid: string,
  a: Pick<Annotation, 'paperId' | 'pageNumber' | 'highlightText' | 'comment' | 'position' | 'axis'>,
) {
  const aref = doc(col(uid, 'annotations'))
  await setDoc(aref, {
    annotationId: aref.id,
    ...a,
    color: a.axis ? AXIS_META[a.axis].color : '#f5c518',
    createdAt: serverTimestamp(),
  })
  await logActivity(uid, 'annotate', a.paperId)
  return aref.id
}

export async function updateAnnotation(uid: string, id: string, patch: Partial<Pick<Annotation, 'comment' | 'axis'>>) {
  const extra = patch.axis !== undefined ? { color: patch.axis ? AXIS_META[patch.axis].color : '#f5c518' } : {}
  await updateDoc(doc(col(uid, 'annotations'), id), { ...patch, ...extra })
}

export async function deleteAnnotation(uid: string, id: string, links: Link[]) {
  const batch = writeBatch(db)
  batch.delete(doc(col(uid, 'annotations'), id))
  deleteLinksTouching(uid, batch, links, id)
  await batch.commit()
}

function deleteLinksTouching(uid: string, batch: WriteBatch, links: Link[], id: string) {
  for (const l of links) if (l.sourceId === id || l.targetId === id) batch.delete(doc(col(uid, 'links'), l.linkId))
}

// ── 해석적 연결(link) ─────────────────────────────────
export async function addLink(
  uid: string,
  sourceId: string,
  targetType: LinkTargetType,
  targetId: string,
  label: string,
  direction: LinkDirection = 'forward',
) {
  const lref = doc(col(uid, 'links'))
  await setDoc(lref, {
    linkId: lref.id,
    sourceType: 'annotation',
    sourceId,
    targetType,
    targetId,
    label,
    direction,
    createdAt: serverTimestamp(),
  })
}

export async function updateLinkDirection(uid: string, id: string, direction: LinkDirection) {
  await updateDoc(doc(col(uid, 'links'), id), { direction })
}

export async function deleteLink(uid: string, id: string) {
  const b = writeBatch(db)
  b.delete(doc(col(uid, 'links'), id))
  await b.commit()
}

export type { AxisCard }

// ── 그래프 위치 · 프레임 ─────────────────────────────
export type PosUpdate = { kind: 'paper' | 'annotation'; id: string; pos: GraphPos }

/** 노드 위치를 한 번에 저장해요 (Firestore batch는 500개까지라 나눠서) */
export async function saveNodePositions(uid: string, updates: PosUpdate[]) {
  for (let i = 0; i < updates.length; i += 450) {
    const batch = writeBatch(db)
    for (const u of updates.slice(i, i + 450)) {
      batch.update(doc(col(uid, u.kind === 'paper' ? 'papers' : 'annotations'), u.id), { pos: u.pos })
    }
    await batch.commit()
  }
}

export async function addFrame(uid: string, f: Omit<Frame, 'frameId' | 'createdAt'>) {
  const fref = doc(col(uid, 'frames'))
  await setDoc(fref, { ...f, frameId: fref.id, createdAt: serverTimestamp() })
  return fref.id
}

export async function updateFrame(uid: string, id: string, patch: Partial<Omit<Frame, 'frameId' | 'createdAt'>>) {
  await updateDoc(doc(col(uid, 'frames'), id), patch)
}

export async function deleteFrame(uid: string, id: string) {
  const b = writeBatch(db)
  b.delete(doc(col(uid, 'frames'), id))
  await b.commit()
}
