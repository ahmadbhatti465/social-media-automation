import { assertConfigured, simulated } from "./providers";

const BASE = (process.env.POSTIZ_API_URL || "").replace(/\/$/, "");
const KEY = process.env.POSTIZ_API_KEY || "";

const CONFIGURED = Boolean(BASE && KEY);
export const POSTIZ_MOCK = simulated(CONFIGURED);

export interface PostizTarget {
  integrationId: string;
  platform: string;
  content: string;
  mediaUrls: string[];
}

export interface PostizResult {
  id: string;
  mode: "mock" | "live";
  scheduledFor: string;
}

/**
 * Creates one scheduled post across N integrations.
 * Postiz API: POST /posts  { type, date, posts: [{ integration, value }] }
 */
export async function createPost(
  targets: PostizTarget[],
  scheduledFor: Date,
): Promise<PostizResult> {
  if (POSTIZ_MOCK) {
    const id = `mock-${Math.random().toString(36).slice(2, 10)}`;
    console.info(
      `[postiz:mock] ${targets.length} target(s) at ${scheduledFor.toISOString()} -> ${id}`,
    );
    return { id, mode: "mock", scheduledFor: scheduledFor.toISOString() };
  }

  assertConfigured(CONFIGURED, "Publishing through Postiz is");
  const body = {
    type: "schedule",
    date: scheduledFor.toISOString(),
    posts: targets.map((t) => ({
      integration: { id: t.integrationId },
      value: [
        {
          content: t.content,
          image: t.mediaUrls.map((path) => ({ path })),
        },
      ],
    })),
  };

  const res = await fetch(`${BASE}/posts`, {
    method: "POST",
    headers: { Authorization: KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Postiz createPost failed: ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as { id?: string; postId?: string };
  return {
    id: String(data.id || data.postId || ""),
    mode: "live",
    scheduledFor: scheduledFor.toISOString(),
  };
}

export async function listIntegrations(): Promise<
  { id: string; platform: string; name: string }[]
> {
  if (POSTIZ_MOCK || !CONFIGURED) return [];
  const res = await fetch(`${BASE}/integrations`, {
    headers: { Authorization: KEY },
  });
  if (!res.ok) throw new Error(`Postiz integrations failed: ${res.status}`);
  const data = (await res.json()) as Array<Record<string, unknown>>;
  return data.map((i) => ({
    id: String(i.id ?? ""),
    platform: String(i.providerIdentifier ?? i.platform ?? ""),
    name: String(i.name ?? ""),
  }));
}

export async function deletePost(id: string): Promise<void> {
  if (POSTIZ_MOCK || !CONFIGURED) return;
  await fetch(`${BASE}/posts/${id}`, {
    method: "DELETE",
    headers: { Authorization: KEY },
  });
}
