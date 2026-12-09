import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { addPaperByDoi, addPaperFromS2, updatePet } from '../lib/db'
import { handleUserMessage, markMessagePaper, petSay } from '../lib/pet'
import { tr } from '../lib/i18n'
import { getPaper } from '../lib/s2'
import { AXES, type Annotation, type Link, type Paper, type PetMessage, type PetState } from '../types'

interface Props {
  uid: string
  pet: PetState | null
  messages: PetMessage[]
  papers: Paper[]
  annotations: Annotation[]
  links: Link[]
  onOpenPaper: (paperId: string) => void
  onOpenAnnotation: (annotationId: string) => void
}

type Nudge = { key: string; text: string; action?: { label: string; run: () => void } }

/** Document Picture-in-Picture (Chromium): 항상 위에 떠 있는 작은 창 */
type DocPip = { requestWindow: (o: { width: number; height: number }) => Promise<Window> }
const docPip = (): DocPip | undefined => (window as unknown as { documentPictureInPicture?: DocPip }).documentPictureInPicture



function PetSprite({ pet, size = 64 }: { pet: PetState; size?: number }) {
  if (pet.stage === 'egg') {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" className="pet-sprite egg">
        <ellipse cx="32" cy="36" rx="18" ry="23" fill="#fff6dc" stroke="#3a3a3a" strokeWidth="2" />
        <path d="M18 34 l6 -4 l6 5 l6 -5 l6 5 l6 -4" fill="none" stroke="#e0b44c" strokeWidth="2" />
        <circle cx="26" cy="44" r="2" fill="#3a3a3a" />
        <circle cx="38" cy="44" r="2" fill="#3a3a3a" />
      </svg>
    )
  }
  const grown = pet.stage === 'grown'
  const body = grown ? '#ffd166' : '#ffe39a'
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={`pet-sprite ${pet.mood}`}>
      {grown && <path d="M22 14 q4 -10 10 -2 q6 -8 10 2" fill="#f4a259" stroke="#3a3a3a" strokeWidth="2" />}
      <ellipse cx="32" cy="38" rx={grown ? 22 : 18} ry={grown ? 20 : 17} fill={body} stroke="#3a3a3a" strokeWidth="2" />
      <rect x="20" y="40" width="24" height="14" rx="2" fill="#fff" stroke="#3a3a3a" strokeWidth="1.5" />
      <line x1="32" y1="41" x2="32" y2="53" stroke="#3a3a3a" strokeWidth="1" />
      <circle cx="25" cy="32" r="2.6" fill="#3a3a3a" />
      <circle cx="39" cy="32" r="2.6" fill="#3a3a3a" />
      {pet.mood === 'sleepy' ? (
        <path d="M29 37 h6" stroke="#3a3a3a" strokeWidth="1.5" />
      ) : (
        <path d="M28 36 q4 4 8 0" fill="none" stroke="#3a3a3a" strokeWidth="1.5" />
      )}
      <circle cx="21" cy="37" r="2.5" fill="#f7a1a1" opacity=".7" />
      <circle cx="43" cy="37" r="2.5" fill="#f7a1a1" opacity=".7" />
    </svg>
  )
}

export default function PetWidget({ uid, pet, messages, papers, annotations, links, onOpenPaper, onOpenAnnotation }: Props) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [thinking, setThinking] = useState(false)
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  // 입력이 길어지면 입력칸이 최대 5줄쯤까지 늘어나요
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 110)}px`
  }, [text])
  const have = new Set(papers.map((p) => p.paperId))
  const [pipWin, setPipWin] = useState<Window | null>(null)
  const [hover, setHover] = useState(false)
  const [nudge, setNudge] = useState<Nudge | null>(null)
  const lastNudge = useRef<string | null>(null)

  // ── 먼저 말 걸기: 지금 서재 상황을 보고 가끔 한마디 해요
  const lastLevel = useRef<number | null>(null)
  useEffect(() => {
    if (!pet) return
    if (lastLevel.current != null && pet.level > lastLevel.current) {
      setNudge({ key: 'level', text: tr(`레벨 업! 이제 Lv.${pet.level}이에요 🎉`, `Level up! I'm Lv.${pet.level} now 🎉`) })
    }
    lastLevel.current = pet.level
  }, [pet])

  const ctxRef = useRef({ papers, annotations, links })
  useEffect(() => {
    ctxRef.current = { papers, annotations, links }
  }, [papers, annotations, links])
  useEffect(() => {
    if (!pet || open || pipWin) return
    const pick = (): Nudge | null => {
      const { papers, annotations, links } = ctxRef.current
      const opts: Nudge[] = []
      const noPdf = papers.filter((p) => !p.hasPdf)
      if (noPdf.length) {
        const p = noPdf[Math.floor(Math.random() * noPdf.length)]
        opts.push({
          key: 'pdf:' + p.paperId,
          text: tr(`「${short(p.title)}」 PDF가 아직 없어요. 공개 PDF를 찾아볼까요?`, `“${short(p.title)}” has no PDF yet. Want me to look for a free one?`),
          action: { label: tr('찾아줘', 'Find it'), run: () => ask(tr(`${p.title} pdf 찾아줘`, `find pdf ${p.title}`)) },
        })
      }
      const emptyCard = papers.filter((p) => p.hasPdf && !AXES.some((a) => p.axes?.[a]?.trim()))
      if (emptyCard.length) {
        const p = emptyCard[Math.floor(Math.random() * emptyCard.length)]
        opts.push({ key: 'axes:' + p.paperId, text: tr(`「${short(p.title)}」 6축 카드가 비어 있어요. AI 초안부터 받아볼까요?`, `“${short(p.title)}” has an empty 6-axis card. Start with an AI draft?`), action: { label: tr('열기', 'Open'), run: () => onOpenPaper(p.paperId) } })
      }
      const reading = papers.filter((p) => p.readStatus === 'reading')
      if (reading.length) {
        const p = reading[Math.floor(Math.random() * reading.length)]
        opts.push({ key: 'reading:' + p.paperId, text: tr(`「${short(p.title)}」 읽는 중이죠? 다 읽으면 "다 읽었어요"를 눌러 주세요!`, `Still reading “${short(p.title)}”? Mark it done when you finish!`), action: { label: tr('이어 읽기', 'Keep reading'), run: () => onOpenPaper(p.paperId) } })
      }
      const linked = new Set(links.flatMap((l) => [l.sourceId, l.targetId]))
      const lonely = annotations.filter((a) => !linked.has(a.annotationId))
      if (lonely.length >= 3) {
        opts.push({
          key: 'lonely',
          text: tr(`아직 어디에도 안 이어진 메모가 ${lonely.length}개 있어요. 다른 논문과 이어볼까요?`, `${lonely.length} memos aren't linked to anything yet. Connect them to other papers?`),
          action: { label: tr('하나 보기', 'Show one'), run: () => onOpenAnnotation(lonely[Math.floor(Math.random() * lonely.length)].annotationId) },
        })
      }
      if (papers.length < 3) {
        opts.push({ key: 'few', text: tr('서재가 조금 허전해요. 저한테 "논문 제목 추가해줘"라고 말해 보세요!', 'Your library looks a bit empty. Tell me "add <paper title>"!'), action: { label: tr('대화하기', 'Chat'), run: () => setOpen(true) } })
      }
      const fresh = opts.filter((o) => o.key !== lastNudge.current)
      return fresh.length ? fresh[Math.floor(Math.random() * fresh.length)] : null
    }
    const id = window.setInterval(() => {
      setNudge((cur) => {
        if (cur) return cur
        const n = pick()
        if (n) lastNudge.current = n.key
        return n
      })
    }, 45000)
    const first = window.setTimeout(() => {
      const n = pick()
      if (n) {
        lastNudge.current = n.key
        setNudge((cur) => cur ?? n)
      }
    }, 12000)
    return () => {
      clearInterval(id)
      clearTimeout(first)
    }
  }, [!!pet, open, pipWin]) // eslint-disable-line react-hooks/exhaustive-deps

  // 말풍선은 12초 뒤 저절로 사라져요 (마우스 올리면 유지)
  useEffect(() => {
    if (!nudge || hover) return
    const t = setTimeout(() => setNudge(null), 12000)
    return () => clearTimeout(t)
  }, [nudge, hover])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [messages.length, open, pipWin])

  // 바깥 창은 앱을 떠나면 같이 닫아요
  useEffect(() => () => pipWin?.close(), [pipWin])

  if (!pet) return null
  const pos = drag ?? pet.position ?? { x: 0, y: 0 }

  async function ask(t: string) {
    setNudge(null)
    setOpen(true)
    setThinking(true)
    try {
      await handleUserMessage(uid, t, { papers, pet })
    } finally {
      setThinking(false)
    }
  }

  async function popOut() {
    const dp = docPip()
    if (!dp) return
    const w = await dp.requestWindow({ width: 380, height: 560 })
    // 앱의 스타일을 그대로 옮겨요
    for (const n of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
      if (n instanceof HTMLLinkElement) {
        const l = w.document.createElement('link')
        l.rel = 'stylesheet'
        l.href = n.href
        w.document.head.appendChild(l)
      } else w.document.head.appendChild(n.cloneNode(true))
    }
    w.document.title = pet!.name
    w.document.body.className = 'pip-body'
    w.addEventListener('pagehide', () => setPipWin(null))
    setNudge(null)
    setPipWin(w)
  }

  async function send(e: React.FormEvent) {
    e.preventDefault()
    const t = text.trim()
    if (!t) return
    setText('')
    setThinking(true)
    try {
      await handleUserMessage(uid, t, { papers, pet })
    } finally {
      setThinking(false)
    }
  }

  type Cand = NonNullable<PetMessage['candidates']>[number]
  async function addCandidate(m: PetMessage, c: Cand) {
    setThinking(true)
    try {
      let paperId = c.paperId
      if (paperId) {
        const p = await getPaper(paperId)
        await addPaperFromS2(uid, p, papers) // 인용 실패는 콘솔에만 남고 ↻ 버튼으로 다시 시도
      } else if (c.doi) {
        // Crossref 후보: S2에 있으면 S2로, 없으면 서지 정보로 직접 추가
        paperId = (await addPaperByDoi(uid, { doi: c.doi, title: c.title, authors: c.authors, year: c.year, venue: c.venue ?? '' }, papers)).paperId
      } else return
      await markMessagePaper(uid, m.messageId, paperId)
      onOpenPaper(paperId)
    } catch (e) {
      await petSay(uid, tr(`앗, 추가하지 못했어요: ${(e as Error).message}`, `Oops, couldn't add it: ${(e as Error).message}`))
    } finally {
      setThinking(false)
    }
  }

  function startDrag(e: React.PointerEvent) {
    const start = { mx: e.clientX, my: e.clientY, x: pos.x, y: pos.y }
    let moved = false
    let last = { x: pos.x, y: pos.y }
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.mx
      const dy = ev.clientY - start.my
      if (Math.abs(dx) + Math.abs(dy) > 4) moved = true
      last = { x: Math.max(0, start.x + dx), y: Math.max(0, start.y - dy) }
      setDrag(last)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (moved) updatePet(uid, { position: last }).finally(() => setDrag(null))
      else {
        setDrag(null)
        setOpen((o) => !o)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const chat = (inPip: boolean): ReactNode => (
        <div className="pet-chat">
          <div className="pet-chat-head">
            <b>{pet.name}</b>
            {inPip ? (
              <button className="ghost small" title={tr('앱 화면으로 돌려보내기', 'Send back to the app')} onClick={() => pipWin?.close()}>{tr('↩ 돌아가기', '↩ Back')}</button>
            ) : (
              <span className="row" style={{ gap: 2 }}>
                {docPip() && (
                  <button className="ghost small" title={tr('항상 위에 떠 있는 작은 창으로 꺼내기 (다른 앱 위에서도 보여요)', 'Pop out into a small always-on-top window (stays above other apps)')} onClick={popOut}>⧉</button>
                )}
                <button className="ghost small" onClick={() => setOpen(false)}>✕</button>
              </span>
            )}
          </div>
          <>
              <div className="pet-msgs" ref={listRef}>
                {messages.length === 0 && <div className="bubble from-pet">{tr(`안녕하세요! 저는 ${pet.name}예요. 논문을 추가하고 읽을수록 자라요 🥚`, `Hi! I'm ${pet.name}. I grow as you add and read papers 🥚`)}</div>}
                {messages.slice(-60).map((m) => (
                  <div key={m.messageId} className={`bubble from-${m.role}`}>
                    <div className="bubble-text">{linkify(m.text)}</div>
                    {m.action === 'add_paper' && m.candidates && (
                      <ul className="cands">
                        {m.candidates.map((c) => (
                          <li key={c.paperId}>
                            <span>
                              {c.title} <small>{[c.authors[0], c.year].filter(Boolean).join(', ')}</small>
                            </span>
                            {(() => {
                              const addedId = c.paperId || (m.candidates!.length === 1 ? m.relatedPaperId : null)
                              return addedId && have.has(addedId) ? (
                                <button className="ghost small" onClick={() => onOpenPaper(addedId)}>{tr('보기', 'View')}</button>
                              ) : (
                                <button className="small" disabled={thinking} onClick={() => addCandidate(m, c)}>{tr('추가', 'Add')}</button>
                              )
                            })()}
                          </li>
                        ))}
                      </ul>
                    )}
                    {m.action === 'find_pdf' && m.relatedPaperId && have.has(m.relatedPaperId) && (
                      <button className="ghost small" onClick={() => onOpenPaper(m.relatedPaperId!)}>{tr('논문 열어서 업로드하기', 'Open paper to upload')}</button>
                    )}
                  </div>
                ))}
                {thinking && <div className="bubble from-pet">…</div>}
              </div>
              <form className="row pet-input" onSubmit={send}>
                <textarea
                  ref={inputRef}
                  rows={1}
                  placeholder={tr('예: "BERT 논문 추가해줘" (Shift+Enter 줄바꿈)', 'e.g. "add the BERT paper" (Shift+Enter for new line)')}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    // 한글 조합 중 Enter는 무시해요
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      e.currentTarget.form?.requestSubmit()
                    }
                  }}
                />
                <button disabled={thinking}>{tr('보내기', 'Send')}</button>
              </form>
            </>
        </div>
  )

  const body = (draggable: boolean) => (
      <div
        className="pet-body"
        onPointerDown={draggable ? startDrag : undefined}
        title={draggable ? tr('클릭: 대화 / 드래그: 이동', 'Click: chat / Drag: move') : undefined}
      >
        <PetSprite pet={pet} />
        <div className="pet-stats">
          <div>
            <b>{pet.name}</b> Lv.{pet.level}
          </div>
        </div>
      </div>
  )

  if (pipWin) {
    return (
      <>
        {createPortal(
          <div className="pet-pip">
            {body(false)}
            {chat(true)}
          </div>,
          pipWin.document.body,
        )}
        <button className="pet-away ghost small" onClick={() => pipWin.close()} title={tr('펫을 앱 화면으로 불러오기', 'Bring the pet back')}>
          🐾 {tr(`${pet.name}는 바깥 창에 있어요 · 불러오기`, `${pet.name} is in a pop-out window · Bring back`)}
        </button>
      </>
    )
  }

  return (
    <div
      className="pet"
      style={{ left: 16 + pos.x, bottom: 16 + pos.y }}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      {open && chat(false)}
      {!open && nudge && (
        <div className="pet-nudge">
          <span>{nudge.text}</span>
          <span className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
            {nudge.action && (
              <button
                className="small"
                onClick={() => {
                  const run = nudge.action!.run
                  setNudge(null)
                  run()
                }}
              >
                {nudge.action.label}
              </button>
            )}
            <button className="ghost small" onClick={() => setNudge(null)} title={tr('닫기', 'Close')}>✕</button>
          </span>
        </div>
      )}
      {body(true)}
    </div>
  )
}

const short = (t: string) => (t.length > 28 ? t.slice(0, 26) + '…' : t)

function linkify(text: string) {
  return text.split(/(https?:\/\/\S+)/g).map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a key={i} href={part} target="_blank" rel="noreferrer">{part.length > 50 ? part.slice(0, 48) + '…' : part}</a>
    ) : (
      <span key={i}>{part}</span>
    ),
  )
}
