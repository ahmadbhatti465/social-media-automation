import { headers } from "next/headers";

/** Who is asking, for rate limits. With a chain of proxies the last hop is the one ours added; the rest can be made up. */
export async function visitor(): Promise<{ ip: string; userAgent: string }> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",").map((p) => p.trim()).filter(Boolean).at(-1);
  return { ip: h.get("x-real-ip")?.trim() || forwarded || "local", userAgent: h.get("user-agent") ?? "" };
}
