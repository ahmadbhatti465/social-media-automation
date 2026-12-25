import { safeGet } from "../runtime/safe-http";
import { readHtml, type Page } from "./html";

const MAX_PAGES = 4;
const MAX_CHARS = 24_000;
/** Pages that say who a business is and how it talks, in the languages we see most. */
const TELLING = /about|story|team|service|product|menu|treatment|shop|blog|news|faq|ueber|über|leistung|a-propos|nosotros|servicio|producto|chi-siamo|sobre|servico|من-نحن|خدمات|hakkimizda|hizmet/i;

export function normalizeSite(raw: string): URL {
  const s = raw.trim();
  if (!s) throw new Error("Enter your website address.");
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`); } catch { throw new Error("That website address is not valid."); }
  if (!u.hostname.includes(".") && u.hostname !== "localhost") throw new Error("That website address is not valid.");
  u.hash = "";
  return u;
}

/** Same site, not a file, the telling ones first. */
export function pickLinks(base: URL, page: Page, max = MAX_PAGES - 1): string[] {
  const host = base.hostname.replace(/^www\./, "");
  const out = new Map<string, number>();
  for (const l of page.links) {
    let u: URL;
    try { u = new URL(l.href, base); } catch { continue; }
    if (u.protocol !== base.protocol || u.hostname.replace(/^www\./, "") !== host || u.pathname === base.pathname || u.pathname === "/") continue;
    if (/\.(pdf|jpe?g|png|gif|webp|svg|zip|mp4|docx?|xml|json)$/i.test(u.pathname) || /login|signin|cart|checkout|account|privacy|terms|cookie/i.test(u.pathname)) continue;
    u.hash = ""; u.search = "";
    let path = u.pathname;
    try { path = decodeURIComponent(path); } catch { /* keep as written */ }
    out.set(u.toString(), TELLING.test(`${path} ${l.text}`) ? 0 : 1 + path.split("/").length);
  }
  return [...out].sort((a, b) => a[1] - b[1]).slice(0, max).map(([u]) => u);
}

export interface Site { url: string; pages: string[]; text: string; lines: string[] }

async function get(url: URL): Promise<{ page: Page; url: URL }> {
  const r = await safeGet(url, { accept: /^(text\/html|application\/xhtml\+xml)/i });
  return { page: readHtml(r.text), url: r.url };
}

/** Reads the home page and up to three more. Only the home page has to work. */
export async function readSite(raw: string): Promise<Site> {
  const start = normalizeSite(raw);
  let home: Awaited<ReturnType<typeof get>>;
  try { home = await get(start); } catch (e) { throw new Error(`We could not read ${start.hostname}: ${(e as Error).message}. Check the address, or paste some of your posts instead.`); }
  const more = await Promise.allSettled(pickLinks(home.url, home.page).map((u) => get(new URL(u))));
  const pages = [home, ...more.flatMap((m) => (m.status === "fulfilled" ? [m.value] : []))];
  const seen = new Set<string>();
  const lines: string[] = [];
  let text = "";
  for (const { page, url } of pages) {
    const own = page.lines.filter((l) => !seen.has(l) && (seen.add(l), true));
    lines.push(...own);
    text += `\n\n# ${url.pathname} ${page.title}\n${page.description}\n${own.join("\n")}`;
  }
  // A page that builds itself in the browser has almost no text of its own.
  if (lines.join(" ").length < 200) throw new Error(`We found almost no text on ${home.url.hostname}. Paste some of your posts instead.`);
  return { url: home.url.origin, pages: pages.map((p) => p.url.toString()), text: text.trim().slice(0, MAX_CHARS), lines };
}
