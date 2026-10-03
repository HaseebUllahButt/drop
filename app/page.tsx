"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Clipboard, Download, Link2, LoaderCircle, Film, Check, CircleHelp, X, Globe2, ShieldCheck } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Video = { id: string; title: string; creator: string; platform: string; duration: number | null; qualities: number[]; thumbnail: string | null };
type Job = { id: string; status: "queued" | "downloading" | "ready" | "failed"; progress: number; error?: string; filename?: string };
async function api<T = { ready: boolean }>(path: string, body?: object): Promise<T> {
  const response = await fetch(`/api/backend/${path}`, { method: body ? "POST" : "GET", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(100_000) });
  const data = await response.json() as T & { detail?: unknown };
  if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Something went wrong. Please try again.");
  return data;
}

export default function Home() {
  const [url, setUrl] = useState("");
  const [connected, setConnected] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [video, setVideo] = useState<Video | null>(null);
  const [quality, setQuality] = useState("720");
  const [job, setJob] = useState<Job | null>(null);
  const lock = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { api("health").then(() => setConnected(true)).catch(() => setConnected(false)); }, []);
  const inspect = useCallback(async (value: string) => {
    if (lock.current) throw new Error("Please wait for the current request to finish.");
    setError("");
    let parsed: URL;
    try { parsed = new URL(value.trim()); if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error(); }
    catch { const message = "Paste a complete video link starting with https://."; setError(message); throw new Error(message); }
    lock.current = true; setBusy(true); setVideo(null); setJob(null); setUrl(value.trim());
    try {
      const result: Video = await api<Video>("inspect", { url: parsed.href });
      setConnected(true); setVideo(result); setQuality(String(result.qualities[0]));
      return { title: result.title, qualities: result.qualities };
    } catch (e) { const message = e instanceof Error ? e.message : "We couldn't read this link."; setError(message); throw e; }
    finally { setBusy(false); lock.current = false; }
  }, []);
  useEffect(() => {
    const context = (document as Document & { modelContext?: { registerTool: (tool: object, options: { signal: AbortSignal }) => void } }).modelContext;
    if (!context) return;
    const lifecycle = new AbortController();
    try { Promise.resolve(context.registerTool({ name: "inspect_video_link", description: "Inspect a public video link and display its available qualities. Does not download a file.", inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"], additionalProperties: false }, annotations: { readOnlyHint: false, untrustedContentHint: true }, execute: async (value: unknown) => { if (!value || typeof value !== "object" || !("url" in value) || typeof value.url !== "string") throw new Error("A URL is required."); return inspect(value.url); } }, { signal: lifecycle.signal })).catch(() => {}); } catch { /* Optional browser capability. */ }
    return () => lifecycle.abort();
  }, [inspect]);
  useEffect(() => {
    if (!job || !["queued", "downloading"].includes(job.status)) return;
    const timer = setTimeout(() => { api<Job>(`jobs/${job.id}`).then(setJob).catch(e => { setError(e.message); setJob(null); }); }, 1500);
    return () => clearTimeout(timer);
  }, [job]);
  const working = busy || !!job && ["queued", "downloading"].includes(job.status);
  async function download() {
    if (!video || working || lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try { setJob(await api<Job>("jobs", { video_id: video.id, quality: Number(quality) })); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't start the download."); }
    finally { lock.current = false; setBusy(false); }
  }
  return <div className="site-shell">
    <header className="site-header"><a href="/" className="brand" aria-label="Clipdrop home"><span className="brand-icon"><Download size={23}/></span>clipdrop<span className="brand-period">.</span></a><a href="#how-it-works" className="help-link"><CircleHelp size={17}/>How it works</a></header>
    <main>
      <section className="workspace" aria-labelledby="page-title">
        <div className="eyebrow"><span className="tiny-line"/> THE VIDEO DOWNLOADER</div>
        <h1 id="page-title">Good videos.<br/><span>Yours to keep.</span></h1>
        <p className="intro">One link. Your favorite videos, saved to your device.</p>
        <div className="download-card">
          <div className="card-heading"><span className="small-icon"><Link2 size={20}/></span><h2>Drop your link here</h2><span className="step-marker">01 / 03</span></div>
          <form onSubmit={e => { e.preventDefault(); void inspect(url).catch(() => {}); }}>
            <label htmlFor="video-url" className="sr-only">Video URL</label>
            <div className="url-field"><Link2 size={20} className="url-icon"/><input ref={input} id="video-url" name="url" type="url" required maxLength={2048} placeholder="Paste a video link…" autoComplete="off" disabled={working} value={url} onChange={e => { setUrl(e.target.value); setError(""); setVideo(null); setJob(null); }}/>{url ? <button type="button" className="clear-button" aria-label="Clear link" disabled={working} onClick={() => { setUrl(""); setVideo(null); setJob(null); setError(""); input.current?.focus(); }}><X size={18}/></button> : <button type="button" className="paste-button" onClick={async () => { try { setUrl(await navigator.clipboard.readText()); input.current?.focus(); } catch { setError("Use Ctrl+V or long-press the link field to paste."); input.current?.focus(); } }}><Clipboard size={15}/>Paste</button>}</div>
            <button className="primary-button analyze-button" disabled={working || !url.trim()} type="submit">{busy ? <LoaderCircle size={19} className="spin"/> : <Download size={19}/>} {busy ? "Reading your link…" : "Find video"}</button>
          </form>
          <div className="card-foot"><ShieldCheck size={15}/><span>Public video links only. No account passwords needed.</span></div>
          {error && <div className="error-message" role="alert">{error}</div>}
          {video && <section className="video-result" aria-label="Video details">
            <div className="video-meta">{video.thumbnail ? <img src={video.thumbnail} alt="" referrerPolicy="no-referrer" onError={e => { e.currentTarget.style.display = "none"; }}/> : <div className="video-placeholder"><Film/></div>}<div><span className="result-platform">{video.platform}</span><h3>{video.title}</h3><p>{video.creator}{video.duration ? ` · ${Math.floor(video.duration / 60)}:${String(Math.floor(video.duration % 60)).padStart(2, "0")}` : ""}</p></div></div>
            <div className="download-controls"><div className="quality-field"><label htmlFor="quality">Video quality</label><Select value={quality} onValueChange={setQuality} disabled={working}><SelectTrigger id="quality"><SelectValue/></SelectTrigger><SelectContent>{video.qualities.map(q => <SelectItem key={q} value={String(q)}>{q ? `${q}p` : "Original quality"}</SelectItem>)}</SelectContent></Select></div><button type="button" className="primary-button" disabled={working} onClick={download}><Download size={18}/>{working ? "Preparing…" : "Prepare download"}</button></div>
            {job && <div className="job-status" aria-live="polite">{job.status === "ready" ? <><p><Check size={17}/>Your video is ready.</p><a className="primary-button save-button" href={`/api/backend/files/${job.id}`} download>Save to device</a><small>Download available for 30 minutes.</small></> : job.status === "failed" ? <p className="error-message" role="alert">{job.error || "Download failed. Please try again."}</p> : <><p><LoaderCircle className="spin" size={17}/>{job.status === "queued" ? "Waiting to download…" : "Downloading and preparing your video…"}</p></>}</div>}
          </section>}
        </div>
        <div className="platforms" aria-label="Target platforms"><span className="platform-label">FOR LINKS FROM</span><div className="platform-list"><span><b className="youtube">▶</b>YouTube</span><span><b className="twitter">𝕏</b>Twitter / X</span><span><b className="facebook">f</b>Facebook</span><span><b className="snapchat"><Film size={15}/></b>Snapchat Spotlight</span><span className="more-platforms"><Globe2 size={16}/>+ more</span></div></div>
        {connected === false && <div className="setup-notice" role="status"><span className="notice-dot"/><div><strong>Downloads are coming online.</strong><span>The download service hasn’t been connected yet. Check back soon.</span></div></div>}
      </section>
      <section id="how-it-works" className="how-section" aria-labelledby="how-heading"><div className="section-heading"><h2 id="how-heading">From link to library.</h2><span>THREE SIMPLE STEPS</span></div><div className="steps"><article><span className="step-number">01</span><h3>Copy the link</h3><p>Find a public video and copy its link from the share menu.</p></article><article><span className="step-number">02</span><h3>Make it yours</h3><p>Paste it above and choose from the available video qualities.</p></article><article><span className="step-number">03</span><h3>Keep it close</h3><p>Prepare your download, then save the file to your device.</p></article></div></section>
    </main>
    <footer><span className="footer-brand">clipdrop.</span><p>Download only videos you own or have permission to save.<br/>Availability varies by platform. Private and protected content isn’t supported.</p><span className="footer-note">LESS SCROLLING. MORE KEEPING.</span></footer>
  </div>;
}
