"""Bounded, authenticated yt-dlp service. Run one Uvicorn worker per instance."""
import asyncio
import contextlib
import hmac
import json
import logging
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from egress import public_addresses, start_proxy

API_KEY = os.environ.get("DOWNLOADER_API_KEY", "")
MAX_BYTES = 500 * 1024 * 1024
TTL = 1800
ROOT = Path(tempfile.mkdtemp(prefix="clipdrop-"))
VIDEOS = {}
JOBS = {}
LOCK = threading.RLock()
SLOTS = threading.BoundedSemaphore(2)
POOL = ThreadPoolExecutor(max_workers=2)
PROXY = ""
PROCESSES = set()
LOGGER = logging.getLogger("clipdrop.downloader")


def cleanup():
    now = time.time()
    with LOCK:
        for key, value in list(VIDEOS.items()):
            if now - value["created"] > TTL:
                del VIDEOS[key]
        for key, value in list(JOBS.items()):
            if value["status"] in ("ready", "failed") and now - value["updated"] > TTL:
                shutil.rmtree(ROOT / key, ignore_errors=True)
                del JOBS[key]


@asynccontextmanager
async def lifespan(app):
    global PROXY
    if len(API_KEY) < 32:
        raise RuntimeError("Set DOWNLOADER_API_KEY to a random secret of at least 32 characters")
    for executable in ("yt-dlp", "ffmpeg", "node"):
        if not shutil.which(executable):
            raise RuntimeError(f"Missing {executable}")
    server, PROXY = start_proxy()
    async def reaper():
        while True:
            await asyncio.sleep(60)
            cleanup()
    task = asyncio.create_task(reaper())
    yield
    task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await task
    with LOCK:
        for process in PROCESSES:
            with contextlib.suppress(ProcessLookupError):
                os.killpg(process.pid, signal.SIGKILL)
    POOL.shutdown(wait=True)
    server.shutdown()
    shutil.rmtree(ROOT, ignore_errors=True)


def authorized(authorization: str = Header(default="")):
    if not API_KEY or not hmac.compare_digest(authorization, f"Bearer {API_KEY}"):
        raise HTTPException(401, "Unauthorized.")


app = FastAPI(title="Clipdrop downloader", lifespan=lifespan, dependencies=[Depends(authorized)], docs_url=None, redoc_url=None, openapi_url=None)


class Inspect(BaseModel):
    url: str = Field(min_length=8, max_length=2048)


class Download(BaseModel):
    video_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    quality: int = Field(default=0, ge=0)


def validate_url(url):
    try:
        parsed = urlsplit(url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password or parsed.port not in (None, 80, 443):
            raise ValueError("Invalid URL")
        public_addresses(parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80))
    except (ValueError, OSError):
        raise HTTPException(400, "Use a public HTTP or HTTPS video link.")
    return url


def base_args():
    return [sys.executable, "-m", "yt_dlp", "--ignore-config", "--no-playlist", "--no-colors", "--socket-timeout", "20", "--retries", "2", "--fragment-retries", "2", "--js-runtimes", "node", "--proxy", PROXY]


def friendly_error(stderr):
    # Warnings can mention cookies/403 even when the actual failure is unrelated.
    errors = [line for line in stderr.splitlines() if line.startswith("ERROR:")]
    lower = "\n".join(errors or [stderr]).lower()
    if "unsupported url" in lower:
        return "This link isn't supported. Try the video's original public page."
    if "drm" in lower:
        return "This video is protected and cannot be downloaded."
    if any(word in lower for word in ("not a bot", "confirm you're not a bot", "confirm you’re not a bot")):
        return "The platform blocked this anonymous request. Wait a little and try again."
    if any(word in lower for word in ("private video", "login required", "sign in", "log in", "age-restricted")):
        return "This video requires an account or age verification on the original site. Try a public video."
    if "403" in lower:
        return "The platform refused the video stream (403). Try downloading again to request a fresh stream."
    if "requested format is not available" in lower:
        return "That resolution is currently unavailable. Reload the link or choose another resolution."
    if "postprocessing" in lower:
        return "The video downloaded, but its audio and video could not be merged. Try another resolution."
    return "The platform couldn't provide this video. It may be unavailable or temporarily restricted."


def run(args, timeout=90, directory=None):
    # No shell, user config, cookies, or inherited proxy bypass.
    environment = {k: v for k, v in os.environ.items() if k.lower() not in ("no_proxy", "http_proxy", "https_proxy", "all_proxy")}
    process = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, start_new_session=True, env=environment)
    with LOCK:
        PROCESSES.add(process)
    stopped = threading.Event()
    def stop():
        with contextlib.suppress(ProcessLookupError):
            os.killpg(process.pid, signal.SIGKILL)
    def monitor():
        deadline = time.monotonic() + timeout
        while not stopped.wait(.5):
            if time.monotonic() > deadline or directory and sum(p.stat().st_size for p in directory.rglob("*") if p.is_file()) > MAX_BYTES * 2:
                stop()
                return
    watcher = threading.Thread(target=monitor, daemon=True)
    watcher.start()
    try:
        output, error = process.communicate(timeout=timeout + 5)
    except subprocess.TimeoutExpired:
        stop()
        process.communicate()
        raise HTTPException(504, "The download took too long. Try a shorter video.")
    finally:
        stopped.set()
        watcher.join(timeout=1)
        with LOCK:
            PROCESSES.discard(process)
    if process.returncode:
        errors = [line for line in error.splitlines() if line.startswith("ERROR:")]
        diagnostic = "\n".join(errors) or "yt-dlp exited without an error message"
        LOGGER.warning("yt-dlp failed (%s): %s", process.returncode,
                       re.sub(r"https?://\S+", "[URL]", diagnostic)[:1000])
        raise HTTPException(422, friendly_error(error))
    return output


def inspect_video(url):
    try:
        validate_url(url)
        raw = run(base_args() + ["--skip-download", "--dump-single-json", "--", url])
        info = json.loads(raw)
        if info.get("_type") in ("playlist", "multi_video") or info.get("is_live") or info.get("has_drm"):
            raise HTTPException(422, "Use a single, unprotected video that isn't live.")
        duration = info.get("duration")
        if duration and duration > 7200:
            raise HTTPException(422, "Choose a video shorter than two hours.")
        formats = [f for f in info.get("formats", []) if f.get("vcodec") != "none" and not f.get("has_drm") and f.get("protocol") in ("https", "http", "m3u8_native")]
        if not formats:
            raise HTTPException(422, "No downloadable video format was found.")
        heights = [int(f["height"]) for f in formats if f.get("height")]
        qualities = sorted({h for h in heights if h > 0}, reverse=True) or [0]
        key = uuid.uuid4().hex
        thumbnail = info.get("thumbnail")
        if thumbnail:
            try:
                if urlsplit(thumbnail).scheme != "https":
                    raise ValueError("HTTPS thumbnail required")
                validate_url(thumbnail)
            except (HTTPException, ValueError):
                thumbnail = None
        result = {"id": key, "title": str(info.get("title") or "Video")[:300], "creator": str(info.get("uploader") or "")[:150], "platform": str(info.get("extractor_key") or "Video"), "duration": duration, "qualities": qualities, "thumbnail": thumbnail}
        with LOCK:
            if len(VIDEOS) >= 200:
                raise HTTPException(429, "The service is busy. Try again later.")
            VIDEOS[key] = {**result, "url": url, "created": time.time()}
        return result
    finally:
        SLOTS.release()


@app.get("/health")
def health():
    return {"ready": True}


@app.post("/inspect")
async def inspect_video_route(body: Inspect):
    cleanup()
    if not SLOTS.acquire(blocking=False):
        raise HTTPException(429, "The service is busy. Try again in a moment.")
    return await asyncio.to_thread(inspect_video, body.url)


def update_job(key, **values):
    with LOCK:
        JOBS[key].update(values, updated=time.time())


def format_selector(quality):
    height = f"[height={quality}]" if quality else ""
    protocol = "[protocol~='^(https?|m3u8_native)$']"
    return f"bv*{height}{protocol}+ba{protocol}/b{height}{protocol}"


def download_job(key, video, quality):
    directory = ROOT / key
    directory.mkdir()
    try:
        update_job(key, status="downloading", progress=0)
        selector = format_selector(quality)
        # Probe candidate streams so yt-dlp skips refused URLs while preserving
        # the requested resolution. No account or browser cookies are used.
        run(base_args() + ["--format", selector, "--format-sort", "res,vcodec:h264,acodec:aac", "--check-formats", "--downloader", "native", "--no-progress", "--max-filesize", str(MAX_BYTES), "--merge-output-format", "mp4/mkv", "--restrict-filenames", "--output", str(directory / "video.%(ext)s"), "--", video["url"]], timeout=600, directory=directory)
        files = [p for p in directory.iterdir() if p.is_file() and p.suffix.lower() in (".mp4", ".mkv", ".webm", ".mov")]
        if len(files) != 1 or not 0 < files[0].stat().st_size <= MAX_BYTES:
            raise HTTPException(422, "The video could not be prepared within the 500 MB limit.")
        title = re.sub(r"[^\w .-]", "", video["title"]).strip(" .")[:120] or "video"
        update_job(key, status="ready", progress=100, path=str(files[0]), filename=title + files[0].suffix)
    except Exception as error:
        update_job(key, status="failed", error=error.detail if isinstance(error, HTTPException) else "Couldn't prepare this video. Try another link.")
        shutil.rmtree(directory, ignore_errors=True)
    finally:
        SLOTS.release()


@app.post("/jobs", status_code=202)
def create_job(body: Download):
    cleanup()
    with LOCK:
        video = VIDEOS.get(body.video_id)
        if not video:
            raise HTTPException(410, "This video preview has expired. Paste the link again.")
        if body.quality != 0 and body.quality not in video["qualities"]:
            raise HTTPException(400, "Choose an available quality.")
        if len(JOBS) >= 20 or not SLOTS.acquire(blocking=False):
            raise HTTPException(429, "The service is busy. Try again later.")
        key = uuid.uuid4().hex
        JOBS[key] = {"id": key, "status": "queued", "progress": 0, "updated": time.time()}
        POOL.submit(download_job, key, video.copy(), body.quality)
        return public_job(JOBS[key])


def public_job(job):
    return {k: v for k, v in job.items() if k not in ("path", "updated")}


@app.get("/jobs/{key}")
def get_job(key: str):
    cleanup()
    with LOCK:
        if key not in JOBS:
            raise HTTPException(404, "This download expired. Paste the link again.")
        return public_job(JOBS[key])


@app.get("/files/{key}")
def get_file(key: str):
    cleanup()
    with LOCK:
        job = JOBS.get(key)
        if not job or job["status"] != "ready":
            raise HTTPException(404, "The download is not ready or has expired.")
        job["updated"] = time.time()
        return FileResponse(job["path"], filename=job["filename"], media_type="application/octet-stream", headers={"Cache-Control": "no-store"})
