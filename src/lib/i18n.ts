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

export const statusLabel = (s: 'unread' | 'reading' | 'done') =>
  s === 'unread' ? tr('안 읽음', 'Unread') : s === 'reading' ? tr('읽는 중', 'Reading') : tr('다 읽음', 'Done')
