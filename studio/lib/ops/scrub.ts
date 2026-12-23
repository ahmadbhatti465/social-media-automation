import crypto from "node:crypto";

import { redactPii } from "../runtime/safety";

/** Secrets that commonly end up inside error messages (connection strings, tokens, keys). */
const SECRETS: [RegExp, string][] = [
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]*:[^\s/@]+@/gi, "$1[credentials]@"],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [secret]"],
  [/\b(?:sk|pk|rk|gk|whsec|xox[abp]|ghp|re)[_-][A-Za-z0-9_-]{8,}/g, "[secret]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g, "[token]"],
  [/((?:password|passwd|secret|token|api[_-]?key|authorization|code)["']?\s*[=:]\s*["']?)[^\s"'&,;}]{4,}/gi, "$1[secret]"],
];

/** Removes credentials and personal data from text that will be stored or sent elsewhere. */
export function scrub(text: string, max = 2000): string {
  let t = text.slice(0, max * 2);
  for (const [re, to] of SECRETS) t = t.replace(re, to);
  return redactPii(t).text.slice(0, max);
}

/** The variable parts of a message (ids, numbers, quoted values) must not split one bug into many groups. */
export const normalizeMessage = (m: string): string =>
  m.split("\n")[0]
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/\b[0-9a-f]{12,}\b/gi, "<hex>")
    .replace(/"[^"]{1,200}"/g, '"<v>"')
    .replace(/\d+/g, "<n>")
    .slice(0, 300);

export const fingerprint = (source: string, location: string, name: string, message: string): string =>
  crypto.createHash("sha256").update([source, location, name, normalizeMessage(message)].join("\u0000")).digest("hex").slice(0, 32);
