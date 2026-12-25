/**
 * Whether a provider call is simulated. Without keys, development pretends;
 * production must not: a text that was never sent would be shown to a customer
 * as sent, and charged for.
 */
export const simulated = (configured: boolean): boolean =>
  process.env.MOCK_MODE === "true" || (!configured && process.env.NODE_ENV !== "production");

/** Call before using a live provider. */
export function assertConfigured(configured: boolean, what: string): void {
  if (!configured) throw Object.assign(new Error(`${what} not set up on this server.`), { retryable: false });
}
