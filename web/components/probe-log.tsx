"use client";

// Admin page: the probe's last 10 passes and what each one found (new fan posts, artist likes and comments), in one
// scrolling, searchable box. Reads /api/passes (api/passes.go); never contacts FANS.
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { PassEvent, PassLog, PassPost } from "@/lib/api";
import { fmtDuration } from "@/lib/format";
import { memberColor } from "@/components/ui";

const POLL_MS = 30_000;

type Show = "all" | "artist" | "posts";
const SHOW: { key: Show; label: string }[] = [
  { key: "all", label: "Everything" }, { key: "artist", label: "Artist activity" }, { key: "posts", label: "New posts" },
];

const TRIGGERS: Record<string, string> = { schedule: "Scheduled", pull: "Pull now", "trans-am": "Trans-Am" };
const triggerName = (t: string) => TRIGGERS[t] ?? t;

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const dayTime = (iso: string) =>
  new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// the text each part of the log is searched by
const fold = (s: string) => s.normalize("NFKC").toLowerCase();
const passText = (p: PassLog) => fold([triggerName(p.trigger), p.trigger, p.type, p.stop, p.note, dayTime(p.at)].join(" "));
const eventText = (e: PassEvent) => fold([e.member, e.kind, e.late ? "late" : "", e.author, e.body, e.comment].join(" "));
const postText = (p: PassPost) => fold(["post", p.author, p.body].join(" "));

/** The text with every searched word marked. */
function Marked({ text, words }: { text: string; words: string[] }) {
  if (!words.length || !text) return <>{text}</>;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return <>{text.split(re).map((s, i) => (i % 2 ? <mark key={i}>{s}</mark> : s))}</>;
}

/** What is left of a pass after the search and the filter; null = nothing, so the pass is hidden. */
function narrow(p: PassLog, words: string[], show: Show) {
  const allEvents = show === "posts" ? [] : p.events;
  const allPosts = show === "artist" ? [] : p.newPosts;
  const head = passText(p);
  // words the pass's own line doesn't have must be in the item: "trans-am haewon" finds Haewon's items in Trans-Am passes
  const rest = words.filter((w) => !head.includes(w));
  const has = (text: string) => rest.every((w) => text.includes(w));
  const events = rest.length ? allEvents.filter((e) => has(eventText(e))) : allEvents;
  const posts = rest.length ? allPosts.filter((x) => has(postText(x))) : allPosts;
  const keep = events.length + posts.length > 0 || (rest.length === 0 && (words.length > 0 || show === "all"));
  return keep ? { p, events, posts } : null;
}

export function ProbeLog() {
  const [passes, setPasses] = useState<PassLog[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set()); // passes whose new posts are unfolded, by time

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/passes", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setPasses(j);
      setError(null);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  }, []);
  useEffect(() => {
    load();
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [load]);

  const words = useMemo(() => fold(q).split(/\s+/).filter(Boolean), [q]);
  const rows = useMemo(
    () => (passes ?? []).map((p) => narrow(p, words, show)).filter((r) => r !== null),
    [passes, words, show],
  );
  const toggle = (at: string) => setOpen((s) => {
    const n = new Set(s);
    if (!n.delete(at)) n.add(at);
    return n;
  });

  const sum = (f: (p: PassLog) => number) => (passes ?? []).reduce((a, p) => a + f(p), 0);
  const likes = (p: PassLog) => p.events.filter((e) => e.kind === "like").length;
  const matches = rows.reduce((a, r) => a + r.events.length + r.posts.length, 0);

  return (
    <section className="section" aria-labelledby="probe-log-title">
      <div className="card">
        <div className="chat-head">
          <h2 id="probe-log-title">Last 10 passes</h2>
          <button type="button" className="chip" onClick={load}>Refresh</button>
        </div>
        {error && <p className="status critical" role="alert">{error}</p>}
        {!passes ? (!error && <p className="muted small" style={{ margin: 0 }}>Loading…</p>)
          : passes.length === 0 ? <p className="muted small" style={{ margin: 0 }}>No passes logged yet.</p> : (
            <>
              <p className="pl-sum">
                <strong>{plural(sum((p) => p.newPosts.length), "new post")}</strong>,{" "}
                <strong>{plural(sum(likes), "artist like")}</strong> and{" "}
                <strong>{plural(sum((p) => p.events.length - likes(p)), "artist comment")}</strong>{" "}
                <span className="muted">
                  from {dayTime(passes[passes.length - 1].at)} to {dayTime(passes[0].at)}, using {plural(sum((p) => p.requests), "FANS request")}.
                </span>
              </p>
              <div className="filters" style={{ marginBottom: 10 }}>
                <input className="search" type="search" value={q} onChange={(e) => setQ(e.target.value)}
                  placeholder="Search member, fan, text, trans-am…" aria-label="Search the last 10 passes" />
                {SHOW.map((s) => (
                  <button key={s.key} type="button" className="chip" aria-current={show === s.key ? "true" : undefined}
                    onClick={() => setShow(s.key)}>{s.label}</button>
                ))}
                {(words.length > 0 || show !== "all") && (
                  <span className="muted small" role="status">
                    {rows.length === 0 ? "Nothing found" : `${plural(matches, "entry", "entries")} in ${plural(rows.length, "pass", "passes")}`}
                  </span>
                )}
              </div>
              <div className="pl-box" tabIndex={0} role="region" aria-label="Pass log">
                {rows.length === 0 && (
                  <p className="muted small pl-none">
                    {words.length ? <>Nothing in the last 10 passes matches “{q.trim()}”.</> : "No pass found any of these."}
                  </p>
                )}
                {rows.map(({ p, events, posts }) => (
                  <Pass key={p.at} p={p} events={events} posts={posts} words={words}
                    open={words.length > 0 || show === "posts" || open.has(p.at)}
                    canToggle={words.length === 0 && show !== "posts"} onToggle={() => toggle(p.at)} />
                ))}
              </div>
            </>
          )}
      </div>
    </section>
  );
}

function Pass({ p, events, posts, words, open, canToggle, onToggle }: {
  p: PassLog; events: PassEvent[]; posts: PassPost[]; words: string[]; open: boolean; canToggle: boolean; onToggle: () => void;
}) {
  const likes = p.events.filter((e) => e.kind === "like").length, comments = p.events.length - likes;
  const found = [
    p.newPosts.length && plural(p.newPosts.length, "new post"),
    likes && plural(likes, "like"),
    comments && plural(comments, "comment"),
  ].filter(Boolean).join(" · ");
  const how = [
    p.pages > 0 && plural(p.pages, "page"), `${plural(p.posts, "post")} read`, plural(p.requests, "request"),
    p.ms > 0 && fmtDuration(p.ms), p.stop,
  ].filter(Boolean).join(" · ");
  return (
    <article className="pl-pass">
      <header className="pl-head">
        <strong><Marked text={dayTime(p.at)} words={words} /></strong>
        <span className={`tag${p.trigger === "trans-am" ? " late" : ""}`}><Marked text={triggerName(p.trigger)} words={words} /></span>
        <span className="pl-found">
          {p.note ? <span className="status critical"><Marked text={p.note} words={words} /></span>
            : !p.captured ? <span className="muted">nothing captured</span>
            : !p.ready ? <span className="muted">reading the capture…</span>
            : found || <span className="muted">nothing new</span>}
        </span>
        {p.gapMinutes > 0 && <span className="status warning">{p.gapMinutes} min gap open</span>}
      </header>
      <div className="muted small"><Marked text={how} words={words} /></div>
      {events.length > 0 && (
        <ul className="pl-list">
          {events.map((e) => (
            <Row key={e.id} at={e.at} url={e.url} clamp={!words.length}>
              <span className="badge">
                <span className="dot" style={{ "--c": memberColor(e.member) } as CSSProperties} aria-hidden />
                <Marked text={e.member} words={words} />
              </span>{" "}
              {e.kind === "like" ? "liked" : "commented on"}{" "}
              <b><Marked text={e.author} words={words} /></b>
              {e.late && <span className="tag late">Late</span>}
              {e.comment && <span className="pl-comment">“<Marked text={e.comment} words={words} />”</span>}
              <span className="muted"> <Marked text={e.body} words={words} /></span>
            </Row>
          ))}
        </ul>
      )}
      {posts.length > 0 && canToggle && (
        <button type="button" className="linklike pl-more" aria-expanded={open} onClick={onToggle}>
          {open ? "Hide" : "Show"} {plural(posts.length, "new post")}
        </button>
      )}
      {posts.length > 0 && open && (
        <ul className="pl-list">
          {posts.map((x) => (
            <Row key={x.id} at={x.createdAt} url={x.url} clamp={!words.length}>
              <b><Marked text={x.author} words={words} /></b>
              {x.artist && <span className="tag new">Artist</span>}{" "}
              <span className="muted">
                <Marked text={x.body || "(no text)"} words={words} />
                {!!x.images && ` · ${plural(x.images, "image")}`}{!!x.videos && ` · ${plural(x.videos, "video")}`}
              </span>
            </Row>
          ))}
        </ul>
      )}
    </article>
  );
}

function Row({ at, url, clamp, children }: { at: string; url: string; clamp: boolean; children: ReactNode }) {
  return (
    <li className="pl-row">
      <time className="muted small" dateTime={at} title={dayTime(at)}>{time(at)}</time>
      <div className={clamp ? "pl-text clamped" : "pl-text"}>{children}</div>
      <a className="muted small" href={url} target="_blank" rel="noreferrer" aria-label="Open the post on FANS">Open</a>
    </li>
  );
}
