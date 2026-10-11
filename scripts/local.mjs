import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const python = path.join(root, 'backend/.venv/bin/python');
if (!existsSync(python) || spawnSync(python, ['-c', 'import fastapi, uvicorn, yt_dlp'], { stdio: 'ignore' }).status !== 0) {
  console.error('Install the local backend first:\npython3 -m venv backend/.venv\nbackend/.venv/bin/pip install -r backend/requirements.txt');
  process.exit(1);
}
const frontendProbe = createServer();
try {
  await new Promise((resolve, reject) => { frontendProbe.once('error', reject); frontendProbe.listen(5173, '127.0.0.1', resolve); });
  await new Promise(resolve => frontendProbe.close(resolve));
} catch {
  console.error('Port 5173 is already in use. If Clipdrop is running, open http://127.0.0.1:5173. Otherwise stop the process using that port first.');
  process.exit(1);
}
const listener = createServer();
await new Promise((resolve, reject) => { listener.once('error', reject); listener.listen(0, '127.0.0.1', resolve); });
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
let envText = existsSync('.env') ? readFileSync('.env', 'utf8') : '';
const existing = parseEnv(envText);
const key = existing.DOWNLOADER_API_KEY?.length >= 32 ? existing.DOWNLOADER_API_KEY : randomBytes(32).toString('hex');
const origin = `http://127.0.0.1:${port}`;
for (const [name, value] of Object.entries({ DOWNLOADER_API_KEY: key, DOWNLOADER_URL: origin })) {
  const pattern = new RegExp(`^${name}=.*$`, 'm');
  envText = pattern.test(envText) ? envText.replace(pattern, `${name}=${value}`) : `${envText}\n${name}=${value}\n`;
}
writeFileSync('.env', envText, { mode: 0o600 });
chmodSync('.env', 0o600);
const env = { ...process.env, PATH: `${root}/backend/.venv/bin:${process.env.PATH}`, DOWNLOADER_API_KEY: key, DOWNLOADER_URL: origin, PYTHONUNBUFFERED: '1' };
const children = new Set();
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
  setTimeout(() => { for (const child of children) child.kill('SIGKILL'); }, 5000).unref();
}
function start(command, args, cwd) {
  const child = spawn(command, args, { cwd, env, stdio: 'inherit' });
  children.add(child);
  child.on('error', error => { console.error(error.message); stop(1); });
  child.on('exit', code => { children.delete(child); if (!stopping) stop(code || 1); });
  return child;
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
start(python, ['-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', String(port), '--workers', '1', '--no-access-log'], path.join(root, 'backend'));
let ready = false;
for (let attempt = 0; attempt < 40 && !stopping; attempt++) {
  try { const response = await fetch(`${origin}/health`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(500) }); if (response.ok) { ready = true; break; } } catch {}
  await new Promise(resolve => setTimeout(resolve, 250));
}
if (!ready) { console.error('Local downloader did not start. Check the message above.'); stop(1); }
else {
  console.log('\nClipdrop: http://127.0.0.1:5173 — paste a link and download.\nPress Ctrl+C to stop both services.\n');
  start(process.execPath, ['scripts/run-framework.mjs', 'dev', '--host', '127.0.0.1', '--port', '5173', '--strictPort'], root);
}
