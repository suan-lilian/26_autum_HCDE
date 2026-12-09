/**
 * 아주 작은 다국어 도우미 (한국어 / English).
 * 문자열 옆에 두 언어를 같이 적어요: tr('논문 추가', 'Add paper')
 * 언어를 바꾸면 useLang()을 쓰는 App이 다시 그려지면서 화면 전체가 바뀌어요.
 */
import { useSyncExternalStore } from 'react'

export type Lang = 'ko' | 'en'

const KEY = 'paperpet.lang'
let lang: Lang = localStorage.getItem(KEY) === 'en' ? 'en' : 'ko'
document.documentElement.lang = lang
const subs = new Set<() => void>()

export const getLang = () => lang

export function setLang(l: Lang) {
  if (l === lang) return
  lang = l
  localStorage.setItem(KEY, l)
  document.documentElement.lang = l
  subs.forEach((f) => f())
}

/** 지금 언어에 맞는 쪽을 골라요 */
export const tr = (ko: string, en: string) => (lang === 'en' ? en : ko)

export function useLang(): Lang {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    getLang,
  )
}

/** 읽기 상태 이름 */
export const statusLabel = (s: 'unread' | 'reading' | 'done') =>
  s === 'unread' ? tr('안 읽음', 'Unread') : s === 'reading' ? tr('읽는 중', 'Reading') : tr('다 읽음', 'Done')
