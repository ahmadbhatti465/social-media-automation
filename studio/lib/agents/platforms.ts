export const PLATFORM_LIMITS: Record<string, number> = {
  x: 280,
  linkedin: 3000,
  instagram: 2200,
  meta: 5000,
  facebook: 5000,
  tiktok: 2200,
};
export const limitFor = (p: string) => PLATFORM_LIMITS[p.toLowerCase()] ?? 2000;

/** X counts most non-Latin, Greek, Cyrillic, Arabic or Hebrew characters (and emoji) as two. */
const single = (cp: number) => cp <= 4351 || (cp >= 8192 && cp <= 8205) || (cp >= 8208 && cp <= 8223) || (cp >= 8242 && cp <= 8247);
const weight = (platform: string, ch: string) => (platform.toLowerCase() === "x" ? (single(ch.codePointAt(0)!) ? 1 : 2) : ch.length);

/** Length the way the platform counts it. */
export const postLength = (platform: string, text: string): number => [...text].reduce((n, ch) => n + weight(platform, ch), 0);

/** Cuts text to the platform's limit without splitting a character in half. */
export function clip(platform: string, text: string, max = limitFor(platform)): string {
  let n = 0, out = "";
  for (const ch of text) {
    n += weight(platform, ch);
    if (n > max) break;
    out += ch;
  }
  return out;
}
