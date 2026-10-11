/** Pull a URL out of mobile share text; detection is only a UI hint.
 * yt-dlp chooses the real extractor, including after shortened-link redirects.
 */
export function videoLink(value: string): { url: string; platform: string } {
  const match = value.match(/https?:\/\/[^\s<>"']+/i);
  const candidate = (match?.[0] ?? value.trim()).replace(/[),.!]+$/, "");
  const url = new URL(candidate.includes("://") ? candidate : `https://${candidate}`);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname.includes('.')) throw new Error('Paste a valid public video link.');
  const host = url.hostname.toLowerCase();
  const domain = (name: string) => host === name || host.endsWith(`.${name}`);
  const platform = domain('youtube.com') || domain('youtu.be') ? 'YouTube'
    : domain('tiktok.com') ? 'TikTok'
    : domain('instagram.com') ? 'Instagram Reels'
    : domain('snapchat.com') ? 'Snapchat'
    : domain('x.com') || domain('twitter.com') || domain('t.co') ? 'Twitter / X'
    : domain('facebook.com') || domain('fb.watch') || domain('fb.com') ? 'Facebook'
    : 'Video link';
  return { url: url.href, platform };
}
