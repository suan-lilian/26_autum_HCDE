import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { addPaperByDoi, addPaperFromS2, updatePet } from "../lib/db";
import {
  deleteSession,
  handleUserMessage,
  LEGACY_SESSION,
  markMessagePaper,
  newSessionId,
  petSay,
  renameSession,
  sessionOf,
} from "../lib/pet";
import { useCollection } from "../lib/hooks";
import { getLang, tr } from "../lib/i18n";
import type { PetFocus } from "../lib/petAgent";
import { getPaper } from "../lib/s2";
import {
  AXES,
  type Annotation,
  type Link,
  type Paper,
  type PetMessage,
  type PetSession,
  type PetState,
  type PetTone,
} from "../types";

interface Props {
  uid: string;
  pet: PetState | null;
  messages: PetMessage[];
  papers: Paper[];
  annotations: Annotation[];
  links: Link[];
  onOpenPaper: (paperId: string) => void;
  onOpenAnnotation: (annotationId: string) => void;
  /** 사용자가 지금 보고 있는 것 (열린 PDF, 그래프에서 고른 노드) */
  focus?: PetFocus;
}

type Nudge = {
  key: string;
  text: string;
  action?: { label: string; run: () => void };
  /** 말풍선 본문을 누르면 실행 (없으면 누를 수 없어요) */
  onOpen?: () => void;
};

/** Document Picture-in-Picture (Chromium): 항상 위에 떠 있는 작은 창 */
type DocPip = {
  requestWindow: (o: { width: number; height: number }) => Promise<Window>;
};
const docPip = (): DocPip | undefined =>
  (window as unknown as { documentPictureInPicture?: DocPip })
    .documentPictureInPicture;

function PetSprite({ pet, size = 64 }: { pet: PetState; size?: number }) {
  const body = pet.color ?? "#ffe39a";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={`pet-sprite ${pet.mood}`}
    >
      <ellipse
        cx="32"
        cy="38"
        rx="18"
        ry="17"
        fill={body}
        stroke="#3a3a3a"
        strokeWidth="2"
      />
      <rect
        x="20"
        y="40"
        width="24"
        height="14"
        rx="2"
        fill="#fff"
        stroke="#3a3a3a"
        strokeWidth="1.5"
      />
      <line x1="32" y1="41" x2="32" y2="53" stroke="#3a3a3a" strokeWidth="1" />
      <circle cx="25" cy="32" r="2.6" fill="#3a3a3a" />
      <circle cx="39" cy="32" r="2.6" fill="#3a3a3a" />
      {pet.mood === "sleepy" ? (
        <path d="M29 37 h6" stroke="#3a3a3a" strokeWidth="1.5" />
      ) : (
        <path
          d="M28 36 q4 4 8 0"
          fill="none"
          stroke="#3a3a3a"
          strokeWidth="1.5"
        />
      )}
      <circle cx="21" cy="37" r="2.5" fill="#f7a1a1" opacity=".7" />
      <circle cx="43" cy="37" r="2.5" fill="#f7a1a1" opacity=".7" />
    </svg>
  );
}

export default function PetWidget({
  uid,
  pet,
  messages,
  papers,
  annotations,
  links,
  onOpenPaper,
  onOpenAnnotation,
  focus,
}: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [thinking, setThinking] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // 입력이 길어지면 입력칸이 최대 5줄쯤까지 늘어나요
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 110)}px`;
  }, [text]);
  const have = new Set(papers.map((p) => p.paperId));
  const [pipWin, setPipWin] = useState<Window | null>(null);
  const [hover, setHover] = useState(false);
  const [nudge, setNudge] = useState<Nudge | null>(null);
  const lastNudge = useRef<string | null>(null);

  // ── 먼저 말 걸기: 지금 서재 상황을 보고 가끔 한마디 해요
  // ── 대화 세션: 메시지를 sessionId로 묶어요 (최근 대화가 위로)
  const customTitles = useCollection<PetSession>(uid, "petSessions");
  const sessions = useMemo(() => {
    const named = new Map(customTitles.map((x) => [x.sessionId, x.title]));
    const by = new Map<string, PetMessage[]>();
    for (const m of messages) {
      const k = sessionOf(m);
      if (!by.has(k)) by.set(k, []);
      by.get(k)!.push(m);
    }
    return [...by.entries()]
      .map(([id, msgs]) => ({
        id,
        msgs,
        renamed: named.has(id),
        title:
          named.get(id) ??
          (id === LEGACY_SESSION
            ? tr("이전 대화", "Earlier chat")
            : (msgs.find((m) => m.role === "user")?.text ?? msgs[0].text)),
        last: msgs[msgs.length - 1].createdAt?.toMillis?.() ?? 0,
      }))
      .sort((a, b) => b.last - a.last);
  }, [messages, customTitles]);
  const [sessionId, setSessionIdState] = useState<string | null>(() =>
    localStorage.getItem("paperpet.petSession"),
  );
  const setSessionId = (id: string) => {
    localStorage.setItem("paperpet.petSession", id);
    setSessionIdState(id);
  };
  // 저장된 세션이 없으면 가장 최근 대화로, 대화가 아예 없으면 새 대화로 시작해요
  const sid = sessionId ?? sessions[0]?.id ?? null;
  const [view, setView] = useState<"chat" | "list" | "settings">("chat");
  const showList = view === "list";
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(
    null,
  );
  const cancelEdit = useRef(false);
  async function saveTitle() {
    if (!editing || cancelEdit.current) {
      cancelEdit.current = false;
      return;
    }
    const e = editing;
    setEditing(null);
    await renameSession(uid, e.id, e.title);
  }
  const current = sessions.find((x) => x.id === sid)?.msgs ?? [];
  function startNew() {
    setSessionId(newSessionId());
    setView("chat");
  }
  async function removeSession(id: string, title: string) {
    const target = sessions.find((x) => x.id === id);
    if (!target) return;
    if (
      !confirm(
        tr(
          `「${short(title)}」 대화를 지울까요? 되돌릴 수 없어요.`,
          `Delete the chat “${short(title)}”? This can't be undone.`,
        ),
      )
    )
      return;
    await deleteSession(uid, id, target.msgs);
    if (id === sid) setSessionId(newSessionId());
  }
  const ensureSid = () => {
    if (sid) return sid;
    const id = newSessionId();
    setSessionId(id);
    return id;
  };

  const ctxRef = useRef({ papers, annotations, links });
  useEffect(() => {
    ctxRef.current = { papers, annotations, links };
  }, [papers, annotations, links]);
  useEffect(() => {
    if (!pet || open || pipWin) return;
    const pick = (): Nudge | null => {
      const { papers, annotations, links } = ctxRef.current;
      const opts: Nudge[] = [];
      const noPdf = papers.filter((p) => !p.hasPdf);
      if (noPdf.length) {
        const p = noPdf[Math.floor(Math.random() * noPdf.length)];
        opts.push({
          key: "pdf:" + p.paperId,
          text: tr(
            `「${short(p.title)}」 PDF가 아직 없어요. 공개 PDF를 찾아볼까요?`,
            `“${short(p.title)}” has no PDF yet. Want me to look for a free one?`,
          ),
          action: {
            label: tr("찾아줘", "Find it"),
            run: () => ask(tr(`${p.title} pdf 찾아줘`, `find pdf ${p.title}`)),
          },
        });
      }
      const emptyCard = papers.filter(
        (p) => p.hasPdf && !AXES.some((a) => p.axes?.[a]?.trim()),
      );
      if (emptyCard.length) {
        const p = emptyCard[Math.floor(Math.random() * emptyCard.length)];
        opts.push({
          key: "axes:" + p.paperId,
          text: tr(
            `「${short(p.title)}」 6축 카드가 비어 있어요. AI 초안부터 받아볼까요?`,
            `“${short(p.title)}” has an empty 6-axis card. Start with an AI draft?`,
          ),
          action: {
            label: tr("열기", "Open"),
            run: () => onOpenPaper(p.paperId),
          },
        });
      }
      const reading = papers.filter((p) => p.readStatus === "reading");
      if (reading.length) {
        const p = reading[Math.floor(Math.random() * reading.length)];
        opts.push({
          key: "reading:" + p.paperId,
          text: tr(
            `「${short(p.title)}」 읽는 중이죠? 다 읽으면 "다 읽었어요"를 눌러 주세요!`,
            `Still reading “${short(p.title)}”? Mark it done when you finish!`,
          ),
          action: {
            label: tr("이어 읽기", "Keep reading"),
            run: () => onOpenPaper(p.paperId),
          },
        });
      }
      const linked = new Set(links.flatMap((l) => [l.sourceId, l.targetId]));
      const lonely = annotations.filter((a) => !linked.has(a.annotationId));
      if (lonely.length >= 3) {
        opts.push({
          key: "lonely",
          text: tr(
            `아직 어디에도 안 이어진 메모가 ${lonely.length}개 있어요. 다른 논문과 이어볼까요?`,
            `${lonely.length} memos aren't linked to anything yet. Connect them to other papers?`,
          ),
          action: {
            label: tr("하나 보기", "Show one"),
            run: () =>
              onOpenAnnotation(
                lonely[Math.floor(Math.random() * lonely.length)].annotationId,
              ),
          },
        });
      }
      if (papers.length < 3) {
        opts.push({
          key: "few",
          text: tr(
            '서재가 조금 허전해요. 저한테 "논문 제목 추가해줘"라고 말해 보세요!',
            'Your library looks a bit empty. Tell me "add <paper title>"!',
          ),
          action: { label: tr("대화하기", "Chat"), run: () => setOpen(true) },
        });
      }
      const fresh = opts.filter((o) => o.key !== lastNudge.current);
      return fresh.length
        ? fresh[Math.floor(Math.random() * fresh.length)]
        : null;
    };
    const id = window.setInterval(() => {
      setNudge((cur) => {
        if (cur) return cur;
        const n = pick();
        if (n) lastNudge.current = n.key;
        return n;
      });
    }, 45000);
    const first = window.setTimeout(() => {
      const n = pick();
      if (n) {
        lastNudge.current = n.key;
        setNudge((cur) => cur ?? n);
      }
    }, 12000);
    return () => {
      clearInterval(id);
      clearTimeout(first);
    };
  }, [!!pet, open, pipWin]); // eslint-disable-line react-hooks/exhaustive-deps

  // 논문 PDF를 열면 펫이 알아채고 한마디 해요 (같은 논문을 연달아 열면 한 번만)
  const greeted = useRef<string | null>(null);
  const openPaperId = focus?.openPaperId ?? null;
  useEffect(() => {
    if (!pet || !openPaperId || greeted.current === openPaperId) return;
    const p = papers.find((x) => x.paperId === openPaperId);
    if (!p) return;
    greeted.current = openPaperId;
    if (open) return; // 대화창이 열려 있으면 말풍선은 안 띄워요
    const title = short(p.title);
    const text =
      p.readStatus === "done"
        ? tr(
            `오, 「${title}」 다시 보는 거예요? 👀 다시 보니 뭐가 눈에 띄는지 알려줘요.`,
            `Oh, back to “${title}”? 👀 Tell me what stands out this time.`,
          )
        : p.readStatus === "reading"
          ? tr(
              `「${title}」 이어서 읽는군요! 옆에서 같이 볼게요 👀`,
              `Back to “${title}”! I'll read along with you 👀`,
            )
          : tr(
              `지금 「${title}」 보고 있네요! 👀 궁금한 거 있으면 물어봐요.`,
              `You're reading “${title}”! 👀 Ask me anything about it.`,
            );
    const t = window.setTimeout(() => {
      lastNudge.current = "focus:" + openPaperId;
      setNudge({
        key: "focus:" + openPaperId,
        text,
        onOpen: () => startPaperChat(p, text),
        action: {
          label: tr("핵심 요약", "Summarize"),
          run: () =>
            startPaperChat(
              p,
              text,
              tr(
                "이 논문 핵심만 짧게 요약해줘",
                "Briefly summarize the key points of this paper",
              ),
            ),
        },
      });
    }, 800);
    return () => clearTimeout(t);
  }, [openPaperId, !!pet]); // eslint-disable-line react-hooks/exhaustive-deps

  // 말풍선은 12초 뒤 저절로 사라져요 (마우스 올리면 유지)
  useEffect(() => {
    if (!nudge || hover) return;
    const t = setTimeout(() => setNudge(null), 12000);
    return () => clearTimeout(t);
  }, [nudge, hover]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [current.length, open, pipWin, sid, view]);

  // 바깥 창은 앱을 떠나면 같이 닫아요
  useEffect(() => () => pipWin?.close(), [pipWin]);

  if (!pet) return null;
  const pos = drag ?? pet.position ?? { x: 0, y: 0 };

  /** 이 논문 이야기로 새 대화를 열어요: 펫의 첫마디를 남기고, 질문이 있으면 바로 물어봐요 */
  async function startPaperChat(p: Paper, greeting: string, question?: string) {
    const id = newSessionId();
    setSessionId(id);
    setNudge(null);
    setOpen(true);
    setView("chat");
    await Promise.all([
      petSay(uid, id, greeting),
      renameSession(uid, id, `📄 ${p.title}`),
    ]);
    if (question)
      await ask(question, { sessionId: id, history: [{ role: "pet", text: greeting }] });
  }

  async function ask(
    t: string,
    target?: { sessionId: string; history: Pick<PetMessage, "role" | "text">[] },
  ) {
    setNudge(null);
    setOpen(true);
    setView("chat");
    setThinking(true);
    try {
      await handleUserMessage(uid, t, {
        sessionId: target?.sessionId ?? ensureSid(),
        papers,
        annotations,
        pet,
        history: target?.history ?? current.slice(-6),
        focus,
        onStep: setStep,
      });
    } finally {
      setThinking(false);
      setStep(null);
    }
  }

  async function popOut() {
    const dp = docPip();
    if (!dp) return;
    const w = await dp.requestWindow({ width: 380, height: 560 });
    // 앱의 스타일을 그대로 옮겨요
    for (const n of document.head.querySelectorAll(
      'style, link[rel="stylesheet"]',
    )) {
      if (n instanceof HTMLLinkElement) {
        const l = w.document.createElement("link");
        l.rel = "stylesheet";
        l.href = n.href;
        w.document.head.appendChild(l);
      } else w.document.head.appendChild(n.cloneNode(true));
    }
    w.document.title = pet!.name;
    w.document.body.className = "pip-body";
    w.addEventListener("pagehide", () => setPipWin(null));
    setNudge(null);
    setPipWin(w);
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText("");
    setThinking(true);
    try {
      await handleUserMessage(uid, t, {
        sessionId: ensureSid(),
        papers,
        annotations,
        pet,
        history: current.slice(-6),
        focus,
        onStep: setStep,
      });
    } finally {
      setThinking(false);
      setStep(null);
    }
  }

  type Cand = NonNullable<PetMessage["candidates"]>[number];
  async function addCandidate(m: PetMessage, c: Cand) {
    setThinking(true);
    try {
      let paperId = c.paperId;
      if (paperId) {
        const p = await getPaper(paperId);
        await addPaperFromS2(uid, p, papers); // 인용 실패는 콘솔에만 남고 ↻ 버튼으로 다시 시도
      } else if (c.doi) {
        // Crossref 후보: S2에 있으면 S2로, 없으면 서지 정보로 직접 추가
        paperId = (
          await addPaperByDoi(
            uid,
            {
              doi: c.doi,
              title: c.title,
              authors: c.authors,
              year: c.year,
              venue: c.venue ?? "",
            },
            papers,
          )
        ).paperId;
      } else return;
      await markMessagePaper(uid, m.messageId, paperId);
      onOpenPaper(paperId);
    } catch (e) {
      await petSay(
        uid,
        sessionOf(m),
        tr(
          `앗, 추가하지 못했어요: ${(e as Error).message}`,
          `Oops, couldn't add it: ${(e as Error).message}`,
        ),
      );
    } finally {
      setThinking(false);
    }
  }

  function startDrag(e: React.PointerEvent) {
    const start = { mx: e.clientX, my: e.clientY, x: pos.x, y: pos.y };
    let moved = false;
    let last = { x: pos.x, y: pos.y };
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.mx;
      const dy = ev.clientY - start.my;
      if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
      last = { x: Math.max(0, start.x + dx), y: Math.max(0, start.y - dy) };
      setDrag(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (moved)
        updatePet(uid, { position: last }).finally(() => setDrag(null));
      else {
        setDrag(null);
        setOpen((o) => !o);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  const chat = (inPip: boolean): ReactNode => (
    <div className="pet-chat">
      <div className="pet-chat-head">
        <span className="row" style={{ gap: 2 }}>
          <b>{pet.name}</b>
          <button
            className={`ghost small${showList ? " on" : ""}`}
            title={tr("지난 대화 목록", "Past chats")}
            onClick={() => setView((v) => (v === "list" ? "chat" : "list"))}
          >
            ☰
          </button>
          <button
            className="ghost small"
            title={tr("새 대화 시작", "New chat")}
            onClick={startNew}
          >
            ＋
          </button>
          <button
            className={`ghost small${view === "settings" ? " on" : ""}`}
            title={tr("펫 꾸미기", "Customize pet")}
            onClick={() =>
              setView((v) => (v === "settings" ? "chat" : "settings"))
            }
          >
            ⚙
          </button>
        </span>
        {inPip ? (
          <button
            className="ghost small"
            title={tr("앱 화면으로 돌려보내기", "Send back to the app")}
            onClick={() => pipWin?.close()}
          >
            {tr("↩ 돌아가기", "↩ Back")}
          </button>
        ) : (
          <span className="row" style={{ gap: 2 }}>
            {docPip() && (
              <button
                className="ghost small"
                title={tr(
                  "항상 위에 떠 있는 작은 창으로 꺼내기 (다른 앱 위에서도 보여요)",
                  "Pop out into a small always-on-top window (stays above other apps)",
                )}
                onClick={popOut}
              >
                ⧉
              </button>
            )}
            <button className="ghost small" onClick={() => setOpen(false)}>
              ✕
            </button>
          </span>
        )}
      </div>
      {showList ? (
        <div className="pet-sessions">
          {sessions.length === 0 && (
            <div className="muted">
              {tr("아직 대화가 없어요.", "No chats yet.")}
            </div>
          )}
          {sessions.map((x) => (
            <div
              key={x.id}
              className={`pet-session${x.id === sid ? " on" : ""}`}
            >
              {editing?.id === x.id ? (
                <input
                  className="pet-session-edit"
                  autoFocus
                  maxLength={60}
                  value={editing.title}
                  placeholder={tr("비우면 자동 이름", "Empty = automatic name")}
                  onChange={(e) =>
                    setEditing({ id: x.id, title: e.target.value })
                  }
                  onBlur={saveTitle}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      cancelEdit.current = true;
                      setEditing(null);
                    }
                  }}
                />
              ) : (
                <button
                  className="ghost pet-session-open"
                  onClick={() => {
                    setSessionId(x.id);
                    setView("chat");
                  }}
                >
                  <span className="pet-session-title">{x.title}</span>
                  <small>
                    {x.last
                      ? new Date(x.last).toLocaleString(
                          getLang() === "en" ? "en-US" : "ko-KR",
                          {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          },
                        )
                      : ""}{" "}
                    · {tr(`${x.msgs.length}개`, `${x.msgs.length} msgs`)}
                  </small>
                </button>
              )}
              <button
                className="ghost small"
                title={tr("이름 바꾸기", "Rename")}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (editing?.id === x.id) return void saveTitle();
                  cancelEdit.current = false; // Esc 뒤에 blur가 안 왔어도 새 편집은 저장되게
                  setEditing({ id: x.id, title: x.renamed ? x.title : "" });
                }}
              >
                ✏️
              </button>
              <button
                className="ghost small"
                title={tr("이 대화 지우기", "Delete this chat")}
                onClick={() => removeSession(x.id, x.title)}
              >
                🗑
              </button>
            </div>
          ))}
        </div>
      ) : view === "settings" ? (
        <PetSettings uid={uid} pet={pet} onDone={() => setView("chat")} />
      ) : (
        <>
          <div className="pet-msgs" ref={listRef}>
            {current.length === 0 && (
              <div className="bubble from-pet">
                {tr(
                  `안녕하세요! 저는 ${pet.name}예요.`,
                  `Hi! I'm ${pet.name}.`,
                )}
              </div>
            )}
            {current.slice(-80).map((m) => (
              <div key={m.messageId} className={`bubble from-${m.role}`}>
                <div className="bubble-text">{linkify(m.text)}</div>
                {m.action === "add_paper" && m.candidates && (
                  <ul className="cands">
                    {m.candidates.map((c) => (
                      <li key={c.paperId}>
                        <span>
                          {c.title}{" "}
                          <small>
                            {[c.authors[0], c.year].filter(Boolean).join(", ")}
                          </small>
                        </span>
                        {(() => {
                          const addedId =
                            c.paperId ||
                            (m.candidates!.length === 1
                              ? m.relatedPaperId
                              : null);
                          return addedId && have.has(addedId) ? (
                            <button
                              className="ghost small"
                              onClick={() => onOpenPaper(addedId)}
                            >
                              {tr("보기", "View")}
                            </button>
                          ) : (
                            <button
                              className="small"
                              disabled={thinking}
                              onClick={() => addCandidate(m, c)}
                            >
                              {tr("추가", "Add")}
                            </button>
                          );
                        })()}
                      </li>
                    ))}
                  </ul>
                )}
                {m.action === "find_pdf" &&
                  m.relatedPaperId &&
                  have.has(m.relatedPaperId) && (
                    <button
                      className="ghost small"
                      onClick={() => onOpenPaper(m.relatedPaperId!)}
                    >
                      {tr("논문 열어서 업로드하기", "Open paper to upload")}
                    </button>
                  )}
              </div>
            ))}
            {thinking && (
              <div className="bubble from-pet thinking">
                {step ? `${step}…` : "…"}
              </div>
            )}
          </div>
          <form className="row pet-input" onSubmit={send}>
            <textarea
              ref={inputRef}
              rows={1}
              placeholder={tr(
                "(Shift+Enter 줄바꿈)",
                "(Shift+Enter for new line)",
              )}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // 한글 조합 중 Enter는 무시해요
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <button disabled={thinking}>{tr("보내기", "Send")}</button>
          </form>
        </>
      )}
    </div>
  );

  const body = (draggable: boolean) => (
    <div
      className="pet-body"
      onPointerDown={draggable ? startDrag : undefined}
      aria-label={pet.name}
      title={
        draggable
          ? tr(
              `${pet.name} · 클릭: 대화 / 드래그: 이동`,
              `${pet.name} · Click: chat / Drag: move`,
            )
          : pet.name
      }
    >
      <PetSprite pet={pet} />
    </div>
  );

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
        <button
          className="pet-away ghost small"
          onClick={() => pipWin.close()}
          title={tr("펫을 앱 화면으로 불러오기", "Bring the pet back")}
        >
          🐾{" "}
          {tr(
            `${pet.name}는 바깥 창에 있어요 · 불러오기`,
            `${pet.name} is in a pop-out window · Bring back`,
          )}
        </button>
      </>
    );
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
          {nudge.onOpen ? (
            <span
              className="pet-nudge-open"
              role="button"
              tabIndex={0}
              title={tr("이 논문 이야기 시작하기", "Start a chat about this paper")}
              onClick={nudge.onOpen}
              onKeyDown={(e) => e.key === "Enter" && nudge.onOpen!()}
            >
              {nudge.text}
            </span>
          ) : (
            <span>{nudge.text}</span>
          )}
          <span className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
            {nudge.action && (
              <button
                className="small"
                onClick={() => {
                  const run = nudge.action!.run;
                  setNudge(null);
                  run();
                }}
              >
                {nudge.action.label}
              </button>
            )}
            <button
              className="ghost small"
              onClick={() => setNudge(null)}
              title={tr("닫기", "Close")}
            >
              ✕
            </button>
          </span>
        </div>
      )}
      {body(true)}
    </div>
  );
}

const COLORS = [
  "#ffd166",
  "#ffadad",
  "#a0c4ff",
  "#9bf6ff",
  "#caffbf",
  "#bdb2ff",
  "#e0e0e0",
];
const TONES: { id: PetTone; ko: string; en: string }[] = [
  { id: "friendly", ko: "다정하게", en: "Friendly" },
  { id: "calm", ko: "차분하게", en: "Calm" },
  { id: "playful", ko: "장난스럽게", en: "Playful" },
];

/** 펫 꾸미기: 이름 · 색 · 말투 · 성격 메모 (말투와 메모는 Gemini 대화에 쓰여요) */
function PetSettings({
  uid,
  pet,
  onDone,
}: {
  uid: string;
  pet: PetState;
  onDone: () => void;
}) {
  const [name, setName] = useState(pet.name);
  const [color, setColor] = useState(pet.color ?? COLORS[0]);
  const [tone, setTone] = useState<PetTone>(pet.tone ?? "friendly");
  const [note, setNote] = useState(pet.personaNote ?? "");
  const [saving, setSaving] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await updatePet(uid, {
        name: name.trim().slice(0, 20) || pet.name,
        color,
        tone,
        personaNote: note.trim().slice(0, 300),
      });
      onDone();
    } finally {
      setSaving(false);
    }
  }
  return (
    <form className="pet-settings" onSubmit={save}>
      <div className="pet-settings-preview">
        <PetSprite
          pet={{ ...pet, color }}
          size={56}
        />
      </div>
      <label>
        {tr("이름", "Name")}
        <input
          value={name}
          maxLength={20}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div>
        {tr("색", "Color")}
        <div className="row pet-swatches">
          {COLORS.map((c) => (
            <button
              type="button"
              key={c}
              className={`swatch${c === color ? " on" : ""}`}
              style={{ background: c }}
              onClick={() => setColor(c)}
              aria-label={c}
            />
          ))}
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            title={tr("직접 고르기", "Pick any color")}
          />
        </div>
      </div>
      <div>
        {tr("말투", "Tone")}
        <div className="row" style={{ gap: 4 }}>
          {TONES.map((t) => (
            <button
              type="button"
              key={t.id}
              className={`small${t.id === tone ? " primary" : " ghost"}`}
              onClick={() => setTone(t.id)}
            >
              {tr(t.ko, t.en)}
            </button>
          ))}
        </div>
      </div>
      <label>
        {tr(
          "이런 펫이면 좋겠어요 (선택)",
          "What should your pet be like? (optional)",
        )}
        <textarea
          rows={3}
          maxLength={300}
          value={note}
          placeholder={tr(
            "예: HCI 연구하는 선배처럼 질문을 던져 줘",
            "e.g. Ask me questions like a senior HCI researcher",
          )}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <small className="muted">
        {tr(
          "말투와 메모는 AI(Gemini) 답장에만 적용돼요.",
          "Tone and note only affect AI (Gemini) replies.",
        )}
      </small>
      <div className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
        <button type="button" className="ghost small" onClick={onDone}>
          {tr("취소", "Cancel")}
        </button>
        <button className="small primary" disabled={saving}>
          {tr("저장", "Save")}
        </button>
      </div>
    </form>
  );
}

const short = (t: string) => (t.length > 28 ? t.slice(0, 26) + "…" : t);

function linkify(text: string) {
  return text.split(/(https?:\/\/\S+)/g).map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a key={i} href={part} target="_blank" rel="noreferrer">
        {part.length > 50 ? part.slice(0, 48) + "…" : part}
      </a>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}
