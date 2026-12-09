import { onAuthStateChanged, type User } from 'firebase/auth'
import { onSnapshot, orderBy, query } from 'firebase/firestore'
import { getBlob, ref as storageRef } from 'firebase/storage'
import { useEffect, useState } from 'react'
import { auth, storage } from '../firebase'
import { col, petDoc } from './db'
import { tr } from './i18n'
import type { PetState } from '../types'

export function useAuthUser() {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  useEffect(() => onAuthStateChanged(auth, setUser), [])
  return user
}

/** users/{uid}/{name} 실시간 구독 */
export function useCollection<T>(uid: string | undefined, name: string, orderField?: string) {
  const [items, setItems] = useState<T[]>([])
  useEffect(() => {
    if (!uid) return
    const q = orderField ? query(col(uid, name), orderBy(orderField)) : col(uid, name)
    return onSnapshot(
      q,
      (snap) => setItems(snap.docs.map((d) => d.data({ serverTimestamps: 'estimate' }) as T)),
      (err) => console.error(`[${name}]`, err),
    )
  }, [uid, name, orderField])
  return items
}

export function usePet(uid: string | undefined) {
  const [pet, setPet] = useState<PetState | null>(null)
  useEffect(() => {
    if (!uid) return
    return onSnapshot(petDoc(uid), (s) => setPet((s.data({ serverTimestamps: 'estimate' }) as PetState) ?? null))
  }, [uid])
  return pet
}

/** Storage의 PDF를 Blob으로 내려받아 react-pdf에 넘길 수 있게 해요. */
export function usePdfBlob(pdfPath: string | null) {
  const [state, setState] = useState<{ path: string | null; blob: Blob | null; error: string | null }>({
    path: null,
    blob: null,
    error: null,
  })
  useEffect(() => {
    if (!pdfPath) return
    let alive = true
    getBlob(storageRef(storage, pdfPath))
      .then((blob) => alive && setState({ path: pdfPath, blob, error: null }))
      .catch((e: Error) =>
        alive &&
        setState({
          path: pdfPath,
          blob: null,
          error: `${e.message}\n${tr('(Storage 버킷에 CORS 설정이 필요할 수 있어요 — README 참고)', '(The Storage bucket may need a CORS setup — see README)')}`,
        }),
      )
    return () => {
      alive = false
    }
  }, [pdfPath])
  if (!pdfPath || state.path !== pdfPath) return { blob: null, error: null, loading: Boolean(pdfPath) }
  return { blob: state.blob, error: state.error, loading: false }
}
