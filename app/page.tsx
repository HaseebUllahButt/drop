"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Clipboard, Download, Link2, LoaderCircle, Film, Check, CircleHelp, X, Globe2, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { videoLink } from "@/lib/video-link";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Video = { id: string; title: string; creator: string; platform: string; duration: number | null; qualities: number[]; thumbnail: string | null };
type Job = { id: string; status: "queued" | "downloading" | "ready" | "failed"; progress: number; error?: string; filename?: string };
async function api<T = { ready: boolean }>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/backend/${path}`, { method: body ? "POST" : "GET", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(100_000)]) : AbortSignal.timeout(100_000) });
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
  const [quality, setQuality] = useState("0");
  const [retry, setRetry] = useState(0);
  const inspection = useRef(0);
  const savedJob = useRef<string | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const lock = useRef(false);
  const misses = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { api("health").then(() => setConnected(true)).catch(() => setConnected(false)); }, []);
  const inspect = useCallback(async (value: string, signal?: AbortSignal) => {
    const request = ++inspection.current;
    const parsed = videoLink(value);
    setBusy(true); setError(""); setVideo(null); setQuality("0"); setJob(null);
    try {
      const result = await api<Video>("inspect", { url: parsed.url }, signal);
      if (signal?.aborted || request !== inspection.current) return null;
      setConnected(true); setVideo(result);
      return result;
    } catch (e) {
      if (!signal?.aborted && request === inspection.current) setError(e instanceof Error ? e.message : "We couldn't read this link.");
      return null;
    } finally {
      if (request === inspection.current) setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (!url.trim()) return;
    try { videoLink(url); } catch { return; }
    const controller = new AbortController();
    const timer = setTimeout(() => { void inspect(url, controller.signal); }, 500);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, retry, inspect]);
  function changeLink(value: string) {
    ++inspection.current;
    setUrl(value); setVideo(null); setQuality("0"); setJob(null); setError(""); setBusy(false);
  }
  const download = useCallback(async (selected: Video, resolution: number) => {
    if (lock.current) throw new Error("Please wait for the current download to finish.");
    if (resolution !== 0 && !selected.qualities.includes(resolution)) throw new Error("Choose an available resolution.");
    lock.current = true; setBusy(true); setError(""); setJob(null);
    try {
      const started = await api<Job>("jobs", { video_id: selected.id, quality: resolution });
      setJob(started);
      return { title: selected.title, jobId: started.id, status: started.status };
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't start the download."); lock.current = false; throw e;
    } finally { setBusy(false); }
  }, []);
  useEffect(() => {
    const context = (document as Document & { modelContext?: { registerTool: (tool: object, options: { signal: AbortSignal }) => void } }).modelContext;
    if (!context) return;
    const lifecycle = new AbortController();
    try { Promise.resolve(context.registerTool({ name: "download_video_link", description: "Download the currently inspected video at an available resolution, or best quality when omitted. Inspect a link in the form first.", inputSchema: { type: "object", properties: { quality: { type: "integer", minimum: 0 } }, additionalProperties: false }, annotations: { readOnlyHint: false, untrustedContentHint: true }, execute: async (value: unknown) => {
      if (!value || typeof value !== "object") throw new Error("Expected an object.");
      if (!video) throw new Error("Paste a link and wait for its available resolutions first.");
      const q = "quality" in value ? value.quality : 0;
      if (typeof q !== "number" || !Number.isInteger(q) || q < 0) throw new Error("Invalid resolution.");
      if (q !== 0 && !video.qualities.includes(q)) throw new Error("Choose an available resolution.");
      setQuality(String(q));
      return download(video, q);
    } }, { signal: lifecycle.signal })).catch(() => {}); } catch { /* Optional browser capability. */ }
    return () => lifecycle.abort();
  }, [download, video]);
  useEffect(() => {
    if (!job || !["queued", "downloading"].includes(job.status)) return;
    const timer = setTimeout(() => { api<Job>(`jobs/${job.id}`).then(next => { misses.current = 0; setJob(next); }).catch(e => { if (++misses.current < 4) return setJob({ ...job }); setError(e.message); setJob(null); lock.current = false; }); }, 1500);
    return () => clearTimeout(timer);
  }, [job]);
  const downloading = (busy && !!video) || !!job && ["queued", "downloading"].includes(job.status);
  const working = busy || downloading;
  useEffect(() => {
    if (job?.status === "failed") lock.current = false;
    if (job?.status !== "ready") return;
    lock.current = false;
    if (savedJob.current === job.id) return;
    savedJob.current = job.id;
    const link = document.createElement("a");
    link.href = `/api/backend/files/${job.id}`;
    link.download = job.filename || "video";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, [job]);
  let detected = "";
  try { if (url.trim()) detected = videoLink(url).platform; } catch { /* Still typing. */ }
  return <div className="site-shell">
    <header className="site-header"><Link href="/" className="brand" aria-label="Clipdrop home"><span className="brand-icon"><Download size={23}/></span>clipdrop<span className="brand-period">.</span></Link><a href="#how-it-works" className="help-link"><CircleHelp size={17}/>How it works</a></header>
    <main>
      <section className="workspace" aria-labelledby="page-title">
        <div className="eyebrow"><span className="tiny-line"/> THE VIDEO DOWNLOADER</div>
        <h1 id="page-title">Good videos.<br/><span>Yours to keep.</span></h1>
        <p className="intro">One link. Your favorite videos, saved to your device.</p>
        <div className="download-card">
          <div className="card-heading"><span className="small-icon"><Link2 size={20}/></span><h2>Drop your link here</h2><span className="step-marker">{detected || "AUTO DETECT"}</span></div>
          <form onSubmit={e => { e.preventDefault(); if (video) void download(video, Number(quality)).catch(() => {}); else setRetry(n => n + 1); }}>
            <label htmlFor="video-url" className="sr-only">Video URL</label>
            <div className="url-field"><Link2 size={20} className="url-icon"/><input ref={input} id="video-url" name="url" type="text" inputMode="url" required maxLength={2048} placeholder="Paste a video link…" autoComplete="off" disabled={downloading} value={url} onChange={e => changeLink(e.target.value)}/>{url ? <button type="button" className="clear-button" aria-label="Clear link" disabled={downloading} onClick={() => { changeLink(""); input.current?.focus(); }}><X size={18}/></button> : <button type="button" className="paste-button" onClick={async () => { try { changeLink(await navigator.clipboard.readText()); input.current?.focus(); } catch { setError("Use Ctrl+V or long-press the link field to paste."); input.current?.focus(); } }}><Clipboard size={15}/>Paste</button>}</div>
            <div className="resolution-field">
              <label htmlFor="resolution">Resolution</label>
              <Select value={quality} onValueChange={setQuality} disabled={!video || working}>
                <SelectTrigger id="resolution" aria-describedby="resolution-hint"><SelectValue placeholder="Paste a link first" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">Best available</SelectItem>
                  {video?.qualities.filter(q => q > 0).map(q => <SelectItem key={q} value={String(q)}>{q}p</SelectItem>)}
                </SelectContent>
              </Select>
              <p id="resolution-hint">{busy && !video ? "Checking this video's available resolutions…" : video ? (video.qualities.some(q => q > 0) ? "Only resolutions available for this video are shown." : "This video doesn't report a resolution. Original quality will be used.") : "Paste a link to load its available resolutions."}</p>
            </div>
            <button className="primary-button analyze-button" disabled={working || !url.trim() || (!video && !error)} type="submit">{working ? <LoaderCircle size={19} className="spin"/> : <Download size={19}/>} {working ? (!video ? "Loading resolutions…" : "Downloading…") : (!video && error ? "Retry link" : "Download")}</button>
          </form>
          <div className="card-foot"><ShieldCheck size={15}/><span>Your chosen resolution. Video and audio together.</span></div>
          {error && <div className="error-message" role="alert">{error}</div>}
          {video && <section className="video-result" aria-label="Video details">
            <div className="video-meta">{video.thumbnail ? <img src={video.thumbnail} alt="" referrerPolicy="no-referrer" onError={e => { e.currentTarget.style.display = "none"; }}/> : <div className="video-placeholder"><Film/></div>}<div><span className="result-platform">{video.platform}</span><h3>{video.title}</h3><p>{video.creator}{video.duration ? ` · ${Math.floor(video.duration / 60)}:${String(Math.floor(video.duration % 60)).padStart(2, "0")}` : ""}</p></div></div>
            {job && <div className="job-status" aria-live="polite">{job.status === "ready" ? <><p><Check size={17}/>Your video is ready. Saving to your browser…</p><a className="primary-button save-button" href={`/api/backend/files/${job.id}`} download>Download again</a><small>If your browser didn’t start the download, use the button above.</small></> : job.status === "failed" ? <p className="error-message" role="alert">{job.error || "Download failed. Please try again."}</p> : <><p><LoaderCircle className="spin" size={17}/>{job.status === "queued" ? "Waiting to download…" : "Downloading and preparing your video…"}</p></>}</div>}
          </section>}
        </div>
        <div className="platforms" aria-label="Target platforms"><span className="platform-label">FOR LINKS FROM</span><div className="platform-list"><span><b className="youtube">▶</b>YouTube</span><span><b className="twitter">♪</b>TikTok</span><span><b className="instagram">◎</b>Instagram Reels</span><span><b className="twitter">𝕏</b>Twitter / X</span><span><b className="facebook">f</b>Facebook</span><span><b className="snapchat"><Film size={15}/></b>Snapchat Spotlight</span><span className="more-platforms"><Globe2 size={16}/>+ more</span></div></div>
        {connected === false && <div className="setup-notice" role="status"><span className="notice-dot"/><div><strong>Local downloader is offline.</strong><span>Start the app with npm run local to enable downloads.</span></div></div>}
      </section>
      <section id="how-it-works" className="how-section" aria-labelledby="how-heading"><div className="section-heading"><h2 id="how-heading">From link to library.</h2><span>THREE SIMPLE STEPS</span></div><div className="steps"><article><span className="step-number">01</span><h3>Copy the link</h3><p>Find a public video and copy its link from the share menu.</p></article><article><span className="step-number">02</span><h3>Make it yours</h3><p>Paste it above and choose from the resolutions available for that video.</p></article><article><span className="step-number">03</span><h3>Keep it close</h3><p>Click Download. Your browser saves the video when it’s ready.</p></article></div></section>
    </main>
    <footer><span className="footer-brand">clipdrop.</span><p>Download only videos you own or have permission to save.<br/>Availability varies by platform. Private and protected content isn’t supported.</p><span className="footer-note">POWERED BY <a href="https://github.com/yt-dlp/yt-dlp" target="_blank" rel="noreferrer">yt-dlp</a> + <a href="https://ffmpeg.org" target="_blank" rel="noreferrer">FFmpeg</a></span></footer>
  </div>;
}
