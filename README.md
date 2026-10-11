# Clipdrop

A personal localhost video downloader using yt-dlp and FFmpeg.

**Local-only:** use `npm run local`. The former hosted app has been replaced with an HTTP 410 offline response. The Sites project record still exists because the connector does not offer deletion. Local changes are not published.

## Run locally

```sh
npm run local
```

Open **http://127.0.0.1:5173**. This starts both the interface and Python downloader on loopback addresses. The launcher generates a local API key and writes it to the git-ignored `.env`; no external hosting or account is required. Ctrl+C stops both services.

Paste a URL (or mobile share text containing a URL). The app loads the resolutions actually reported for that video; choose one or leave **Best available**, then click **Download**. Changing links clears the previous choices. yt-dlp resolves short links, chooses the real site extractor, selects the chosen resolution (or best available) with audio, and FFmpeg merges them where needed. The browser starts saving the file as soon as it is ready; a Download again link remains if the browser blocks automatic saving.

First-time setup on another machine:

```sh
npm install
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
# Also install FFmpeg and Node 22.13+ using your system package manager.
npm run local
```

The launcher currently targets Linux/macOS. `npm run dev` starts only the frontend for UI work. `npm run build` validates the production bundle; neither command deploys anything.

## Open-source integration

- [yt-dlp](https://github.com/yt-dlp/yt-dlp): platform detection, share-link redirects, video metadata and downloads. The service calls the Python environment's installed yt-dlp module directly with argument arrays, not a shell or a custom scraper.
- Downloads probe candidate streams and skip refused URLs while retaining the selected resolution. Public YouTube downloads use anonymous requests, with no sign-in or browser cookies. Stream errors and actual account restrictions are reported separately; sanitized yt-dlp errors appear in the local terminal.
- [FFmpeg](https://ffmpeg.org): merges video and audio streams locally.
- The API proxy streams completed files to the browser without buffering entire videos in JavaScript. Secrets stay on the server.

## Behavior and limits

- yt-dlp extractors support YouTube, TikTok, Instagram Reels, Twitter/X, Facebook, Snapchat **Spotlight**, and many other sources. Support is best effort, not an “any URL” guarantee. Snap stories, private content, DRM, login challenges, bot restrictions, and changing site implementations can prevent extraction. See [yt-dlp supported sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md).
- Maximum length: two hours; maximum final file: 500 MB; two concurrent extraction/download processes. Inspection times out after 90 seconds, downloads after ten minutes. Files expire after 30 minutes. Unknown-length files are also monitored during processing.
- Video and audio are merged when necessary. Original codecs are preserved; MP4 is preferred and MKV may be used when codecs require it. No promise of MP4 conversion or universal playback compatibility.
- No user cookies or passwords, analytics, download history, or durable user data.
- The API requires a bearer secret and uses random job identifiers. URL resolution and every HTTP(S) extraction/download connection go through a local forward proxy that blocks non-public addresses and pins DNS results before connecting. Only HTTP(S) media protocols are selected; FFmpeg is used for local merging.
- This is for personal localhost use. Keep yt-dlp updated as sites change. The included Dockerfile can be used for a future backend deployment if requested.

## Checks

```sh
npx tsc --noEmit
backend/.venv/bin/pip install -r backend/requirements-dev.txt
backend/.venv/bin/python -m unittest discover -s backend -p 'test_*.py'
npm run build
```

WebMCP-capable browsers can invoke `download_video_link`; unsupported browsers simply use the form. A supported WebMCP browser was not available during initial validation.
