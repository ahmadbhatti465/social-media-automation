/** Turns a web page into the text a person would read. Pure, and linear in the size of the page, since the page is not ours. */

const SKIP = new Set(["script", "style", "noscript", "svg", "template", "iframe", "select", "nav", "footer"]);
const BLOCK = new Set(["p", "div", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "br", "tr", "td", "section", "article", "header", "main", "blockquote", "button", "label", "title"]);
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…", copy: "©", eacute: "é", pound: "£", euro: "€" };

export const decodeEntities = (s: string): string =>
  s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, e: string) => {
    if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? all;
    const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " ";
  });

export interface Page { title: string; description: string; lines: string[]; links: { href: string; text: string }[] }

const attr = (tag: string, name: string): string => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  return decodeEntities(m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim();
};

export function readHtml(html: string): Page {
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase()); // not toLowerCase(): Turkish İ would change the length
  const page: Page = { title: "", description: "", lines: [], links: [] };
  let line = "", title = "", inTitle = false, link: { href: string; text: string } | null = null;
  const seen = new Set<string>();
  // Remembered so that a hostile page cannot make each tag search the whole page again.
  const unclosed = new Set<string>();
  let gt = -1;
  const endLine = () => {
    const t = decodeEntities(line).replace(/\s+/g, " ").trim();
    line = "";
    if (t.length > 1 && !seen.has(t)) { seen.add(t); page.lines.push(t); } // menus and repeated blocks once
  };
  const text = (s: string) => { if (inTitle) title += s; else { line += s; if (link) link.text += s; } };

  for (let i = 0; i < html.length;) {
    const lt = html.indexOf("<", i);
    if (lt < 0) { text(html.slice(i)); break; }
    text(html.slice(i, lt));
    if (html.startsWith("<!--", lt)) { const e = html.indexOf("-->", lt + 4); if (e < 0) break; i = e + 3; continue; }
    if (gt < lt) gt = html.indexOf(">", lt);
    if (gt < 0) break;
    const tag = html.slice(lt, Math.min(gt, lt + 2000));
    const name = /^<\/?([a-z][a-z0-9]*)/i.exec(tag)?.[1].toLowerCase() ?? "";
    const closing = tag[1] === "/";
    i = gt + 1;
    if (!name) { if (tag[1] !== "!" && tag[1] !== "?") { text("<"); i = lt + 1; } continue; }
    if (SKIP.has(name) && !closing) {
      // Links in menus still tell us which pages exist.
      const end = unclosed.has(name) ? -1 : lower.indexOf(`</${name}`, i);
      if (end < 0) { unclosed.add(name); if (name === "script" || name === "style") break; continue; }
      if (name === "nav" || name === "footer") for (const m of html.slice(i, end).matchAll(/<a\s[^>]{0,2000}>/gi)) { const href = attr(m[0], "href"); if (href) page.links.push({ href, text: "" }); }
      const close = lower.indexOf(">", end);
      if (close < 0) break;
      i = close + 1;
      continue;
    }
    if (name === "title") { if (closing) inTitle = false; else if (!title) inTitle = true; continue; }
    if (name === "meta" && /^(description|og:description)$/i.test(attr(tag, "name") || attr(tag, "property"))) page.description ||= attr(tag, "content");
    if (name === "a") {
      if (link) { page.links.push({ href: link.href, text: decodeEntities(link.text).replace(/\s+/g, " ").trim() }); link = null; }
      if (!closing) { const href = attr(tag, "href"); if (href) link = { href, text: "" }; }
    }
    if (BLOCK.has(name)) endLine(); else line += " ";
  }
  endLine();
  page.title = decodeEntities(title).replace(/\s+/g, " ").trim().slice(0, 300);
  return page;
}
