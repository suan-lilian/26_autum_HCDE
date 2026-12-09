import { signInWithPopup, signOut, type User } from "firebase/auth";
import { useEffect, useState } from "react";
import AddPaperDialog from "./components/AddPaperDialog";
import AnnotationPanel from "./components/AnnotationPanel";
import GraphView, { type Selection } from "./components/GraphView";
import PaperPanel from "./components/PaperPanel";
import PaperList from "./components/PaperList";
import PdfReader from "./components/PdfReader";
import PetWidget from "./components/PetWidget";
import { auth, firebaseConfigured, googleProvider } from "./firebase";
import { ensureUser, refreshAllCitations } from "./lib/db";
import { useAuthUser, useCollection, usePet } from "./lib/hooks";
import type {
  Annotation,
  Citation,
  Frame,
  Link,
  Paper,
  PetMessage,
} from "./types";
import { setLang, tr, useLang } from "./lib/i18n";

export default function App() {
  useLang(); // 언어가 바뀌면 화면 전체를 다시 그려요
  const user = useAuthUser();
  if (!firebaseConfigured) return <Setup />;
  if (user === undefined) return <div className="splash">PlzReadPaper</div>;
  if (!user) return <Login />;
  return <Workspace user={user} />;
}

function Setup() {
  return (
    <div className="splash">
      <div className="card">
        <h1>PlzReadPaper</h1>
        <p>
          {tr(
            "Firebase 설정이 필요해요. .env.example을 .env로 복사하고 웹 앱 SDK 설정값을 채운 뒤 npm run dev를 다시 실행하세요.",
            "Firebase isn't configured. Copy .env.example to .env, fill in the web app SDK config, and run npm run dev again.",
          )}
        </p>
      </div>
    </div>
  );
}

function Login() {
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="splash">
      <div className="card">
        <div className="row between">
          <h1>PlzReadPaper 🥚</h1>
          <LangToggle />
        </div>
        <p>{tr("논문을 모으고, 읽고, 이어보아용", "Collect, read, and connect your papers")}</p>
        <button
          className="primary"
          onClick={() =>
            signInWithPopup(auth, googleProvider).catch((e) =>
              setErr(e.message),
            )
          }
        >
          {tr("Google로 로그인", "Sign in with Google")}
        </button>
        {err && <p className="error">{err}</p>}
      </div>
    </div>
  );
}

function Workspace({ user }: { user: User }) {
  const uid = user.uid;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    ensureUser(user).then(
      () => setReady(true),
      (e) => console.error(e),
    );
  }, [user]);

  const papers = useCollection<Paper>(
    ready ? uid : undefined,
    "papers",
    "addedAt",
  );
  const citations = useCollection<Citation>(
    ready ? uid : undefined,
    "citations",
  );
  const annotations = useCollection<Annotation>(
    ready ? uid : undefined,
    "annotations",
    "createdAt",
  );
  const links = useCollection<Link>(ready ? uid : undefined, "links");
  const frames = useCollection<Frame>(
    ready ? uid : undefined,
    "frames",
    "createdAt",
  );
  const messages = useCollection<PetMessage>(
    ready ? uid : undefined,
    "petMessages",
    "createdAt",
  );
  const pet = usePet(ready ? uid : undefined);

  const [selection, setSelection] = useState<Selection>(null);
  const [reader, setReader] = useState<{
    paperId: string;
    page: number | null;
  } | null>(null);
  const [adding, setAdding] = useState(false);
  const [showAnn, setShowAnn] = useState(true);
  const [view, setView] = useState<"graph" | "list">(() =>
    localStorage.getItem("paperpet.view") === "list" ? "list" : "graph",
  );
  useEffect(() => {
    localStorage.setItem("paperpet.view", view);
  }, [view]);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [sideWidth, setSideWidth] = useState(
    () => Number(localStorage.getItem("paperpet.sideWidth")) || 400,
  );

  function startResize(e: React.PointerEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sideWidth;
    let w = startW;
    document.body.classList.add("resizing");
    const move = (ev: PointerEvent) => {
      w = Math.round(
        Math.min(
          Math.max(startW + (startX - ev.clientX), 300),
          window.innerWidth * 0.7,
        ),
      );
      setSideWidth(w);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("resizing");
      localStorage.setItem("paperpet.sideWidth", String(w));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  const selPaper =
    selection?.kind === "paper"
      ? papers.find((p) => p.paperId === selection.id)
      : undefined;
  const selAnn =
    selection?.kind === "annotation"
      ? annotations.find((a) => a.annotationId === selection.id)
      : undefined;
  const readerPaper = reader
    ? papers.find((p) => p.paperId === reader.paperId)
    : undefined;

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  /** 노드 더블클릭 → PDF 보기 */
  function openNode(s: NonNullable<Selection>) {
    setSelection(s);
    const paperId =
      s.kind === "paper"
        ? s.id
        : annotations.find((a) => a.annotationId === s.id)?.paperId;
    const paper = papers.find((p) => p.paperId === paperId);
    if (!paper) return;
    if (!paper.hasPdf) {
      setToast(
        tr("아직 PDF가 없어요. 오른쪽 패널에서 업로드해 주세요.", "No PDF yet. Upload one in the right panel."),
      );
      return;
    }
    const page =
      s.kind === "annotation"
        ? (annotations.find((a) => a.annotationId === s.id)?.pageNumber ?? null)
        : null;
    setReader({ paperId: paper.paperId, page });
  }

  async function refreshAll() {
    setRefreshing(true);
    try {
      const n = await refreshAllCitations(uid, papers, citations);
      setToast(
        tr(
          `인용을 다시 불러왔어요 (API 인용 ${n}개). 직접 표시한 인용은 그대로예요.`,
          `Citations reloaded (${n} from the API). Citations you marked yourself are unchanged.`,
        ),
      );
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  const panel = selPaper ? (
    <PaperPanel
      uid={uid}
      paper={selPaper}
      papers={papers}
      citations={citations}
      annotations={annotations}
      links={links}
      onSelect={setSelection}
      onOpenReader={() => setReader({ paperId: selPaper.paperId, page: null })}
    />
  ) : selAnn ? (
    <AnnotationPanel
      uid={uid}
      annotation={selAnn}
      papers={papers}
      annotations={annotations}
      links={links}
      onSelect={setSelection}
      onOpenReader={(paperId, page) => setReader({ paperId, page })}
    />
  ) : null;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">PlzReadPaper</div>
        <button className="primary" onClick={() => setAdding(true)}>
          {tr("+ 논문 추가", "+ Add paper")}
        </button>
        <button
          className="ghost"
          disabled={refreshing || papers.length < 2}
          onClick={refreshAll}
        >
          {refreshing
            ? tr("인용 불러오는 중…", "Loading citations…")
            : tr("↻ 인용 새로고침", "↻ Refresh citations")}
        </button>
        <div className="seg small view-toggle">
          <button
            className={view === "graph" ? "on" : ""}
            onClick={() => setView("graph")}
          >
            {tr("그래프", "Graph")}
          </button>
          <button
            className={view === "list" ? "on" : ""}
            onClick={() => setView("list")}
          >
            {tr("목록", "List")}
          </button>
        </div>
        {view === "graph" && (
          <>
            <label className="toggle">
              <input
                type="checkbox"
                checked={showAnn}
                onChange={(e) => setShowAnn(e.target.checked)}
              />{" "}
              {tr("메모 노드", "Memo nodes")}
            </label>
            <Legend />
          </>
        )}
        <div className="spacer" />
        <span className="meta">
          {tr(
            `논문 ${papers.length} · 메모 ${annotations.length} · 연결 ${links.length}`,
            `${papers.length} papers · ${annotations.length} memos · ${links.length} links`,
          )}
        </span>
        {user.photoURL && (
          <img
            className="avatar"
            src={user.photoURL}
            alt=""
            referrerPolicy="no-referrer"
          />
        )}
        <LangToggle />
        <button className="ghost small" onClick={() => signOut(auth)}>
          {tr("로그아웃", "Sign out")}
        </button>
      </header>

      <div className="body">
        <main className="main">
          {reader && readerPaper?.hasPdf ? (
            <PdfReader
              key={readerPaper.paperId}
              uid={uid}
              paper={readerPaper}
              annotations={annotations}
              initialPage={reader.page}
              onClose={() => setReader(null)}
              onSelectAnnotation={(id) =>
                setSelection({ kind: "annotation", id })
              }
            />
          ) : view === "list" ? (
            <PaperList
              uid={uid}
              papers={papers}
              citations={citations}
              annotations={annotations}
              selection={selection}
              onSelect={setSelection}
              onOpen={openNode}
            />
          ) : (
            <GraphView
              uid={uid}
              frames={frames}
              papers={papers}
              citations={citations}
              annotations={annotations}
              links={links}
              showAnnotations={showAnn}
              selection={selection}
              onSelect={setSelection}
              onOpen={openNode}
            />
          )}
          <PetWidget
            uid={uid}
            pet={pet}
            messages={messages}
            papers={papers}
            annotations={annotations}
            links={links}
            onOpenPaper={(id) => setSelection({ kind: "paper", id })}
            onOpenAnnotation={(id) => setSelection({ kind: "annotation", id })}
            focus={{
              openPaperId: reader && readerPaper?.hasPdf ? reader.paperId : null,
              selection,
            }}
          />
          {toast && <div className="toast">{toast}</div>}
        </main>
        {panel && (
          <aside className="side" style={{ width: sideWidth }}>
            <div
              className="side-resizer"
              onPointerDown={startResize}
              title={tr("드래그해서 너비 조절", "Drag to resize")}
            />
            <button
              className="side-close"
              title={tr("패널 닫기", "Close panel")}
              aria-label={tr("패널 닫기", "Close panel")}
              onClick={() => setSelection(null)}
            >
              ✕
            </button>
            <div className="side-scroll">{panel}</div>
          </aside>
        )}
      </div>

      {adding && (
        <AddPaperDialog
          uid={uid}
          papers={papers}
          onClose={() => setAdding(false)}
          onAdded={(id, citations) => {
            setAdding(false);
            setSelection({ kind: "paper", id });
            if (!citations) {
              setToast(tr("논문을 추가했어요.", "Paper added."));
              return;
            }
            setToast(
              tr("논문을 추가했어요. 서재 안의 인용을 찾는 중…", "Paper added. Finding citations in your library…"),
            );
            citations.then(
              (n) =>
                setToast(
                  n > 0
                    ? tr(`서재 안에서 인용 ${n}개를 이었어요.`, `Linked ${n} citations in your library.`)
                    : tr("서재 안의 다른 논문과 인용 관계가 없어요.", "No citations with other papers in your library."),
                ),
              (e) =>
                setToast(
                  tr(
                    `인용을 못 불러왔어요: ${(e as Error).message} 위의 ↻ 인용 새로고침으로 다시 시도해 주세요.`,
                    `Couldn't load citations: ${(e as Error).message} Try ↻ Refresh citations above.`,
                  ),
                ),
            );
          }}
        />
      )}
    </div>
  );
}

/** 그래프 범례: ⓘ에 마우스를 올리거나 포커스하면 보여요 */
function Legend() {
  return (
    <span className="info-wrap">
      <button className="info-btn" aria-label={tr("그래프 보는 법", "How to read the graph")} aria-describedby="graph-legend">
        i
      </button>
      <div className="legend" id="graph-legend" role="tooltip">
        <b>{tr("선", "Lines")}</b>
        <span>
          <i className="sw solid" /> {tr("인용", "Citation")} (Semantic Scholar · Crossref)
        </span>
        <span>
          <i className="sw dashed" /> {tr("직접 표시한 인용", "Citation you marked")}
        </span>
        <span>
          <i className="sw yellow" /> {tr("해석적 연결 (메모로 이은 것)", "Interpretive link (made through a memo)")}
        </span>
        <b>{tr("논문 노드", "Paper nodes")}</b>
        <span>
          <i className="node" /> {tr("PDF 있음", "Has PDF")} · <i className="node dashed" /> {tr("PDF 없음", "No PDF")}
        </span>
        <span>
          <i className="node fill-unread" /> {tr("안 읽음", "Unread")} · <i className="node fill-reading" />{" "}
          {tr("읽는 중", "Reading")} · <i className="node fill-done" /> {tr("다 읽음", "Done")}
        </span>
        <b>{tr("메모 노드", "Memo nodes")}</b>
        <span>
          <i className="memo diamond" /> {tr("하이라이트 메모", "Highlight memo")} · <i className="memo square" />{" "}
          {tr("논문 전체 메모", "Whole-paper memo")}
        </span>
      </div>
    </span>
  );
}

/** KOR / ENG 전환 */
function LangToggle() {
  const lang = useLang();
  return (
    <div className="seg small lang-toggle" role="group" aria-label="Language">
      <button className={lang === "ko" ? "on" : ""} onClick={() => setLang("ko")}>
        KOR
      </button>
      <button className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>
        ENG
      </button>
    </div>
  );
}
