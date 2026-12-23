/** Opaque keyset cursor over (created_at DESC, id DESC). */
export interface Cursor { t: string; id: string }

export const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString("base64url");

export function decodeCursor(raw: string | null): Cursor | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (typeof c?.t === "string" && !Number.isNaN(Date.parse(c.t)) && typeof c?.id === "string" && /^[0-9a-f-]{36}$/i.test(c.id)) return { t: c.t, id: c.id };
  } catch { /* fallthrough */ }
  throw new Error("invalid cursor");
}

export function pageLimit(raw: string | null, def = 25, max = 100): number {
  const n = Number(raw ?? def);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : def;
}

/** Rows fetched with limit+1: trims the extra row and builds the next cursor. */
export function paginate<T extends { id: string; created_at: string | Date }>(rows: T[], limit: number): { data: T[]; next_cursor: string | null } {
  const more = rows.length > limit;
  const data = more ? rows.slice(0, limit) : rows;
  const last = data.at(-1);
  return { data, next_cursor: more && last ? encodeCursor({ t: new Date(last.created_at).toISOString(), id: last.id }) : null };
}
