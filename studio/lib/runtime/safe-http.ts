import dnsCb from "node:dns";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. */
export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19))
    );
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === "::1" || v === "::") return true;
    // Canonicalise any IPv4 embedded in the IPv6 address and re-check it, so a
    // mapped/compat form cannot smuggle a private v4 target past the v4 rules.
    const embedded = embeddedIpv4(v);
    if (embedded) return isPrivateIp(embedded);
    // Unique-local (fc/fd), link-local (fe80::/10 → fe8/fe9/fea/feb),
    // multicast (ff), and the unspecified/loopback handled above.
    return v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff");
  }
  return true; // not an IP: caller must resolve first
}

/**
 * Returns the dotted-quad IPv4 embedded in an IPv6 address, for the mapped
 * (::ffff:a.b.c.d and the hex ::ffff:aabb:ccdd) and IPv4-compatible (::a.b.c.d)
 * forms. Returns "" when there is none. Guards against SSRF via ::ffff:7f00:1.
 */
function embeddedIpv4(v: string): string {
  const dotted = v.match(/^::(?:ffff:)?(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (dotted) return dotted[1];
  const hex = v.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return "";
}

const allowPrivate = () => process.env.ALLOW_PRIVATE_HTTP_TOOLS === "true" && process.env.NODE_ENV !== "production";

export function hostAllowed(host: string, allowed: string[]): boolean {
  const h = host.toLowerCase();
  return allowed.some((a) => {
    const x = a.trim().toLowerCase();
    return x && (h === x || h.endsWith("." + x));
  });
}

/**
 * Validates the final URL an HTTP tool would call. Throws on anything unsafe.
 * Syntactic checks only; `resolveAndCheck` handles DNS.
 */
export function assertSafeUrl(raw: string, allowedHosts: string[]): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error("invalid URL"); }
  if (u.username || u.password) throw new Error("credentials in URL are not allowed");
  const https = u.protocol === "https:";
  if (!https && !(u.protocol === "http:" && allowPrivate())) throw new Error("only https URLs are allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!hostAllowed(host, allowedHosts)) throw new Error(`host ${host} is not in the connection's allowed hosts`);
  if (net.isIP(host) && isPrivateIp(host) && !allowPrivate()) throw new Error("private addresses are blocked");
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(host) && !allowPrivate()) throw new Error("internal hostnames are blocked");
  return u;
}

/** Resolves the host and rejects if ANY address is non-public (DNS-rebinding guard). */
export async function resolveAndCheck(u: URL): Promise<void> {
  if (allowPrivate()) return;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) return; // already checked syntactically
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length) throw new Error("host did not resolve");
  for (const a of addrs) if (isPrivateIp(a.address)) throw new Error("host resolves to a private address");
}

/** Fills `{param}` placeholders from args; returns the path and the unused args. */
export function fillPath(template: string, args: Record<string, unknown>): { path: string; rest: Record<string, unknown> } {
  const rest = { ...args };
  const path = template.replace(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g, (_m, key: string) => {
    const v = rest[key];
    if (v === undefined || v === null || typeof v === "object") throw new Error(`missing path parameter ${key}`);
    delete rest[key];
    const s = String(v);
    if (s === "." || s === ".." || /[\/\\]/.test(s)) throw new Error(`invalid path parameter ${key}`);
    return encodeURIComponent(s);
  });
  if (!path.startsWith("/")) throw new Error("path template must start with /");
  return { path, rest };
}

interface Schema {
  type?: string; properties?: Record<string, Schema>; required?: string[]; enum?: unknown[];
  items?: Schema; additionalProperties?: boolean; minimum?: number; maximum?: number; maxLength?: number;
}

/** Small JSON-Schema subset validator (type, required, enum, additionalProperties, items, bounds). */
export function validateInput(schema: Schema, value: unknown, path = "input"): string[] {
  const errs: string[] = [];
  const t = schema.type;
  const typeOk = (v: unknown) =>
    t === undefined ? true :
    t === "object" ? v !== null && typeof v === "object" && !Array.isArray(v) :
    t === "array" ? Array.isArray(v) :
    t === "integer" ? Number.isInteger(v) :
    t === "number" ? typeof v === "number" && Number.isFinite(v) :
    typeof v === t;
  if (!typeOk(value)) return [`${path} must be ${t}`];
  if (schema.enum && !schema.enum.includes(value)) errs.push(`${path} must be one of ${schema.enum.join(", ")}`);
  if (typeof value === "string" && schema.maxLength !== undefined && value.length > schema.maxLength) errs.push(`${path} is too long`);
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) errs.push(`${path} must be >= ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errs.push(`${path} must be <= ${schema.maximum}`);
  }
  if (t === "object" && value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const k of schema.required ?? []) if (obj[k] === undefined) errs.push(`${path}.${k} is required`);
    for (const [k, v] of Object.entries(obj)) {
      const sub = schema.properties?.[k];
      if (sub) errs.push(...validateInput(sub, v, `${path}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${path}.${k} is not allowed`);
    }
  }
  if (t === "array" && schema.items && Array.isArray(value)) value.forEach((v, i) => errs.push(...validateInput(schema.items!, v, `${path}[${i}]`)));
  return errs;
}

export const MAX_RESPONSE_BYTES = 256 * 1024;

/** Reads a response body up to the cap, never buffering more. */
export async function readCapped(res: Response, max = MAX_RESPONSE_BYTES): Promise<{ text: string; truncated: boolean }> {
  if (!res.body) return { text: "", truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { chunks.push(value.slice(0, value.byteLength - (size - max))); truncated = true; await reader.cancel(); break; }
    chunks.push(value);
  }
  return { text: Buffer.concat(chunks).toString("utf8"), truncated };
}

/** Looks a name up for the connection itself, so the address that was checked is the one connected to. */
const publicLookup: net.LookupFunction = (host, opts, cb) => {
  dnsCb.lookup(host, { ...opts, all: true }, (err, found) => {
    const addrs = found as unknown as { address: string; family: number }[];
    if (err) return cb(err, "", 0);
    if (!addrs.length || (!allowPrivate() && addrs.some((a) => isPrivateIp(a.address)))) return cb(new Error("that address is not public"), "", 0);
    if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: typeof addrs) => void)(null, addrs);
    else cb(null, addrs[0].address, addrs[0].family);
  });
};

const MAX_PAGE_BYTES = 1024 * 1024;

/** The page's own words about its encoding, which is not always UTF-8 outside English. */
function decode(body: Buffer, type: string): string {
  const label = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]{0,200}charset=["']?([\w-]+)/i.exec(body.subarray(0, 4096).toString("latin1"))?.[1] ?? "utf-8";
  try { return new TextDecoder(label).decode(body); } catch { return body.toString("utf8"); }
}

/** Fetches a public web page that a user typed in. Each redirect is checked again; nothing is sent but the request. */
export async function safeGet(start: URL, o: { accept: RegExp; timeoutMs?: number }): Promise<{ url: URL; text: string }> {
  const deadline = Date.now() + (o.timeoutMs ?? 12_000);
  let url = start;
  for (let hop = 0; hop < 5; hop++) {
    url = assertSafeUrl(url.toString(), [url.hostname.replace(/^\[|\]$/g, "")]);
    if (url.port && !allowPrivate()) throw new Error("only the standard web port is allowed");
    const res = await new Promise<{ status: number; location: string; type: string; body: Buffer }>((resolve, reject) => {
      const lib = url.protocol === "https:" ? https : http;
      const left = Math.max(1, deadline - Date.now());
      const req = lib.get(url, { lookup: publicLookup, headers: { "User-Agent": "Mozilla/5.0 (compatible; StudioSiteReader/1.0)", Accept: "text/html,application/xhtml+xml", "Accept-Encoding": "identity" } }, (r) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const done = () => { clearTimeout(timer); resolve({ status: r.statusCode ?? 0, location: r.headers.location ?? "", type: r.headers["content-type"] ?? "", body: Buffer.concat(chunks) }); };
        r.on("data", (c: Buffer) => { size += c.length; chunks.push(c); if (size > MAX_PAGE_BYTES) { done(); req.destroy(); } });
        r.on("end", done);
        r.on("error", reject);
      });
      const timer = setTimeout(() => req.destroy(new Error("it took too long to answer")), left);
      req.on("error", (e) => { clearTimeout(timer); reject(e); });
    });
    if ([301, 302, 303, 307, 308].includes(res.status) && res.location) { url = new URL(res.location, url); continue; }
    if (res.status !== 200) throw new Error(`it answered with an error (${res.status})`);
    if (!o.accept.test(res.type)) throw new Error("it is not a web page");
    return { url, text: decode(res.body, res.type) };
  }
  throw new Error("it redirects too many times");
}
