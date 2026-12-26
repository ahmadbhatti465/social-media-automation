import http from "node:http";

/** A stand-in for Postiz that refuses whatever docs.postiz.com/public-api does not allow. */
export interface FakePost { id: string; integration: string; content: string; image: { id: string; path: string }[]; settings: Record<string, unknown>; type: string; date: string; state: string; releaseURL: string; error: string | null }

const ALLOWED = ["type", "date", "shortLink", "tags", "posts", "order", "inter"];
const REPLY = ["everyone", "following", "mentionedUsers", "subscribers", "verified"];

export async function fakePostiz(channels: { id: string; identifier: string; name: string; profile: string; disabled?: boolean; reconnectSuggested?: boolean }[], key = "pk-test") {
  const posts: FakePost[] = [], uploads: { id: string; path: string }[] = [], log: string[] = [];
  const s = { channels, posts, uploads, log, analytics: {} as Record<string, unknown[]>, dropAfterPost: false, dropBeforePost: false, limited: 0, url: "", close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };

  function problem(b: any): string {
    if (!["draft", "schedule", "now"].includes(b.type)) return "type";
    if (typeof b.date !== "string" || !/^\d{4}-.*Z$/.test(b.date)) return "date";
    if (typeof b.shortLink !== "boolean") return "shortLink";
    if (!Array.isArray(b.tags)) return "tags";
    const extra = Object.keys(b).find((k) => !ALLOWED.includes(k));
    if (extra) return `unknown field ${extra}`;
    if (!Array.isArray(b.posts) || !b.posts.length) return "posts";
    for (const p of b.posts) {
      const ch = channels.find((c) => c.id === p.integration?.id);
      if (!ch) return "integration.id";
      if (!Array.isArray(p.value) || typeof p.value[0]?.content !== "string") return "value.content";
      for (const m of p.value[0].image ?? []) if (!uploads.some((u) => u.id === m.id && u.path === m.path)) return "image was not uploaded";
      if (p.settings?.__type !== ch.identifier) return "settings.__type";
      if (ch.identifier === "x" && !REPLY.includes(p.settings.who_can_reply_post)) return "who_can_reply_post";
      if (ch.identifier.startsWith("instagram") && !["post", "story"].includes(p.settings.post_type)) return "post_type";
    }
    return "";
  }

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const u = new URL(req.url!, "http://x"), path = u.pathname.replace("/public/v1", "");
      log.push(`${req.method} ${path}`);
      const send = (status: number, body: unknown, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
      if (req.headers.authorization !== key) return send(401, { msg: "Invalid API key" });
      if (!u.pathname.startsWith("/public/v1")) return send(404, {});
      if (s.limited > 0) { s.limited--; return send(429, { msg: "Too many requests" }, { "retry-after": "2" }); }
      const body = raw ? JSON.parse(raw) : {};
      if (req.method === "GET" && path === "/integrations") return send(200, channels.map((c) => ({ disabled: false, reconnectSuggested: false, picture: "", ...c })));
      if (req.method === "POST" && path === "/upload-from-url") {
        if (!/^https:\/\//.test(body.url ?? "")) return send(400, { msg: "url must be public https" });
        const f = { id: `m${uploads.length + 1}`, path: `https://uploads.postiz.com/${uploads.length + 1}.png` };
        uploads.push(f);
        return send(200, { ...f, name: "x", status: "ready" });
      }
      if (req.method === "POST" && path === "/posts") {
        const bad = problem(body);
        if (bad) return send(400, { msg: `invalid: ${bad}` });
        if (s.dropBeforePost) { s.dropBeforePost = false; return void req.socket.destroy(); }
        const made = body.posts.map((p: any) => {
          const post: FakePost = { id: `pz-${posts.length + 1}`, integration: p.integration.id, content: p.value[0].content, image: p.value[0].image ?? [], settings: p.settings, type: body.type, date: body.date, state: "QUEUE", releaseURL: "", error: null };
          posts.push(post);
          return { postId: post.id, integration: post.integration };
        });
        if (s.dropAfterPost) { s.dropAfterPost = false; return void req.socket.destroy(); }
        return send(200, made);
      }
      if (req.method === "GET" && path === "/posts") {
        const from = Date.parse(u.searchParams.get("startDate") ?? ""), to = Date.parse(u.searchParams.get("endDate") ?? "");
        if (!from || !to) return send(400, { msg: "startDate and endDate are required" });
        const hit = posts.filter((p) => Date.parse(p.date) >= from && Date.parse(p.date) <= to);
        return send(200, { posts: hit.map((p) => ({ id: p.id, content: p.content, publishDate: p.date, state: p.state, releaseURL: p.releaseURL, error: p.error, integration: { id: p.integration } })), total: hit.length, page: 0, limit: 100, hasMore: false });
      }
      const a = /^\/analytics\/post\/(.+)$/.exec(path);
      if (req.method === "GET" && a) return u.searchParams.get("date") ? send(200, s.analytics[a[1]] ?? []) : send(400, { msg: "date" });
      return send(404, { msg: "not found" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  s.url = `http://127.0.0.1:${(server.address() as { port: number }).port}/public/v1`;
  return s;
}
