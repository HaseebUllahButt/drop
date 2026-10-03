# Clipdrop

A hosted browser interface for a yt-dlp video downloader, with a separate Python/FFmpeg service.

**Current deployment:** the interface is hosted; its downloader service is intentionally not connected yet. It shows an honest unavailable state until the service is configured. No example videos or pretend download results are returned.

## Frontend

Requires Node 22.13+.

```sh
npm install
npm run dev
```

`app/api/backend/[...path]/route.ts` forwards only the necessary API routes. The backend key stays server-side. Completed downloads stream as attachments through this route; the browser never buffers the entire video in JavaScript.

## Deploy the downloader later

Deploy `backend/` as a Docker service on a Linux server/container host that supports long-running processes, writable temporary disk, outbound HTTPS, and HTTPS ingress. Allow at least 2 GB RAM and 12 GB ephemeral disk (at most 20 retained jobs, 500 MB each, plus working files). Use one service instance and one Uvicorn worker: jobs live in memory and temporary disk. Restarting loses pending and completed jobs. Multi-instance scaling requires a shared queue and object storage.

1. Generate a random secret, for example `openssl rand -hex 32`.
2. Set the backend's `DOWNLOADER_API_KEY` to that secret. Do not commit it.
3. Build with `docker build -t clipdrop-downloader ./backend` and run with `docker run --rm -p 127.0.0.1:8000:8000 --env DOWNLOADER_API_KEY clipdrop-downloader`. Put an HTTPS reverse proxy in front, or use the container host's HTTPS endpoint.
4. In the hosted Site's environment, set `DOWNLOADER_URL` to the HTTPS backend origin and `DOWNLOADER_API_KEY` to the same secret (marked secret). Redeploy the saved Site version to apply these values.
5. Check a short public video: inspect → choose quality → prepare → save. Repeat with representative links from each platform before advertising support.

For local backend development:

```sh
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
# Install FFmpeg and Node 22+ on the machine too.
cd backend
# Export DOWNLOADER_API_KEY first.
.venv/bin/uvicorn app:app --host 127.0.0.1 --port 8000 --workers 1
```

Copy `.env.example` to `.env` and set matching frontend values for local integration.

## Behavior and limits

- yt-dlp extractors support YouTube, Twitter/X, Facebook, Snapchat **Spotlight**, and many other sources. Support is best effort, not an “any URL” guarantee. Snap stories, private content, DRM, login challenges, bot restrictions, and changing site implementations can prevent extraction. See [yt-dlp supported sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md).
- Maximum length: two hours; maximum final file: 500 MB; two concurrent extraction/download processes. Inspection times out after 90 seconds, downloads after ten minutes. Files expire after 30 minutes. Unknown-length files are also monitored during processing.
- Video and audio are merged when necessary. Original codecs are preserved; MP4 is preferred and MKV may be used when codecs require it. No promise of MP4 conversion or universal playback compatibility.
- No user cookies or passwords, analytics, download history, or durable user data.
- The API requires a bearer secret and uses random job identifiers. URL resolution and every HTTP(S) extraction/download connection go through a local forward proxy that blocks non-public addresses and pins DNS results before connecting. Only HTTP(S) media protocols are selected; FFmpeg is used for local merging.
- The Site initially stays owner-private. Before opening a public high-traffic service, configure edge rate limits and per-user quotas appropriate to the host and costs. Aggregate concurrency/storage bounds are already enforced. Keep dependencies updated and revalidate platform support.

## Checks

```sh
npx tsc --noEmit
backend/.venv/bin/pip install -r backend/requirements-dev.txt
backend/.venv/bin/python -m unittest discover -s backend -p 'test_*.py'
npm run build
```

WebMCP-capable browsers can invoke `inspect_video_link`; unsupported browsers simply use the form. A supported WebMCP browser was not available during initial validation.
