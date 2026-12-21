export type PlatformId = "linkedin" | "x" | "instagram" | "meta";
export const PLATFORM_IDS: PlatformId[] = ["linkedin", "x", "instagram", "meta"];

export interface Connection {
  clientId: string;
  platform: PlatformId;
  accountRef: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: Date | null;
  scopes: string[];
  meta: Record<string, unknown>;
}

export interface ConnectResult {
  accountRef: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date | null;
  scopes: string[];
  meta: Record<string, unknown>;
}

export interface RefreshResult {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date | null;
}

export interface PublishInput {
  text: string;
  mediaUrl?: string;
  idempotencyKey: string;
}

export interface Metrics {
  impressions: number;
  reach: number;
  clicks: number;
  engagements: number;
  /** Fields the platform API could not provide for this account/post (reported as 0). */
  partial: string[];
}

export interface RemoteComment {
  id: string;
  text: string;
  authorId?: string;
  authorName?: string;
  createdAt?: string;
}

export interface PlatformAdapter {
  platform: PlatformId;
  label: string;
  /** True when the OAuth app credentials are present in the environment. */
  configured(): boolean;
  authUrl(p: { state: string; redirectUri: string; codeChallenge: string }): string;
  exchange(p: { code: string; redirectUri: string; codeVerifier: string }): Promise<ConnectResult>;
  refresh(conn: Connection): Promise<RefreshResult>;
  publish(conn: Connection, input: PublishInput): Promise<{ externalId: string; warnings: string[] }>;
  metrics(conn: Connection, externalId: string): Promise<Metrics>;
  listComments(conn: Connection, externalId: string): Promise<RemoteComment[]>;
  reply(conn: Connection, externalId: string, commentId: string, text: string): Promise<{ id: string }>;
}

export class PlatformError extends Error {
  constructor(
    message: string,
    public opts: { status?: number; retryable?: boolean; outcomeUnknown?: boolean } = {},
  ) {
    super(message);
  }
  get retryable() {
    return this.opts.retryable ?? false;
  }
}
