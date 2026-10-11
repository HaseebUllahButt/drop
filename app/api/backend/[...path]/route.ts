import { env } from "cloudflare:workers";

async function proxy(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const route = path.join("/");
  const valid = request.method === "GET" ? /^(health|jobs\/[a-f0-9]{32}|files\/[a-f0-9]{32})$/.test(route) : /^(inspect|jobs)$/.test(route);
  if (!valid) return Response.json({ detail: "Not found." }, { status: 404 });
  if (request.method === "POST" && request.headers.get("Origin") !== new URL(request.url).origin) return Response.json({ detail: "Request origin is not allowed." }, { status: 403 });
  const config = env as unknown as { DOWNLOADER_URL?: string; DOWNLOADER_API_KEY?: string };
  if (!config.DOWNLOADER_URL || !config.DOWNLOADER_API_KEY) return Response.json({ detail: "The local downloader is not running. Start the app with npm run local." }, { status: 503 });
  let body: string | undefined;
  if (request.method === "POST") {
    if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ detail: "Expected JSON." }, { status: 415 });
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = []; let size = 0;
    if (reader) { while (true) { const { value, done } = await reader.read(); if (done) break; size += value.length; if (size > 4096) { await reader.cancel(); return Response.json({ detail: "Request too large." }, { status: 413 }); } chunks.push(value); } }
    const joined = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; } body = new TextDecoder().decode(joined);
  }
  try {
    const upstream = new URL(config.DOWNLOADER_URL);
    if (upstream.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(upstream.hostname)) throw new Error("HTTPS required");
    upstream.pathname = `${upstream.pathname.replace(/\/$/, "")}/${route}`;
    const result = await fetch(upstream, { method: request.method, headers: { Authorization: `Bearer ${config.DOWNLOADER_API_KEY}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body, redirect: "manual", signal: AbortSignal.timeout(route.startsWith("files/") ? 3_600_000 : 95_000) });
    if (result.status >= 300 && result.status < 400) throw new Error("Unexpected backend redirect");
    const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    for (const name of ["content-type", "content-disposition", "content-length"]) { const value = result.headers.get(name); if (value) headers.set(name, value); }
    return new Response(result.body, { status: result.status, headers });
  } catch { return Response.json({ detail: "The download service isn't responding. Please try again shortly." }, { status: 502 }); }
}
export const GET = proxy;
export const POST = proxy;
