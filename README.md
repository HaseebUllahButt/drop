# Clipdrop

Save a video from a public link using [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [FFmpeg](https://ffmpeg.org). The interface and downloader run on your computer. The hosted app is offline.

## Start on Linux or macOS

Install Node.js 22.13 or newer, Python 3 with venv, and FFmpeg. From the project folder, run:

```sh
npm install
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
npm run local
```

Next time, run only `npm run local`. The launcher starts both services on loopback and saves a generated API key in the ignored `.env` file. Press **Ctrl+C** to stop both.

## Try a download

1. Open [Clipdrop](http://127.0.0.1:5173) and paste a video URL or mobile share text.
2. Choose a resolution from those available or leave **Best available** selected.
3. Click **Download**. If your browser blocks the save, select **Download again**.

Clipdrop prefers MP4. FFmpeg joins separate audio and video tracks without changing their codecs. Some combinations require MKV.

## Limits

| Resource | Limit |
| --- | --- |
| Video length and file size | 2 hours and 500 MB |
| Concurrent jobs | 2 |
| Inspection and download timeouts | 90 seconds and 10 minutes |
| Temporary file lifetime | 30 minutes |

Check [supported sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) and keep yt-dlp current. Some sites block anonymous requests. Login challenges, private videos, DRM and site changes can prevent downloads.

<details>
<summary>Local access and privacy</summary>

The downloader uses anonymous requests without browser cookies. It keeps no analytics or download history. The API requires a bearer token and assigns random job IDs. A local proxy checks HTTP and HTTPS destinations, blocks non-public addresses and pins DNS results before connecting. Keep both services on localhost.

WebMCP browsers can use `download_video_link`. The form works without WebMCP.

</details>

<details>
<summary>Development and checks</summary>

Use `npm run dev` for the interface alone. Use the local launcher to test downloads.

```sh
npx tsc --noEmit
backend/.venv/bin/pip install -r backend/requirements-dev.txt
backend/.venv/bin/python -m unittest discover -s backend -p 'test_*.py'
npm run build
```

</details>
