import { release, setErrorForwarder } from "./errors";

const g = globalThis as { __opsStarted?: boolean; __opsStop?: () => Promise<void> };

/**
 * Starts the optional exporters. Both are off unless configured:
 *   OTEL_EXPORTER_OTLP_ENDPOINT  traces to any OpenTelemetry collector
 *   SENTRY_DSN                   a scrubbed copy of each error to Sentry
 * Errors are always stored in the database and shown at /admin/errors.
 */
export async function startOps(service: string): Promise<void> {
  if (g.__opsStarted) return;
  g.__opsStarted = true;
  const stops: (() => Promise<unknown>)[] = [];

  if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) {
    try {
      // Traces only, unless the operator asks for more through the standard variables.
      process.env.OTEL_METRICS_EXPORTER ??= "none";
      process.env.OTEL_LOGS_EXPORTER ??= "none";
      const { startNodeSdk } = await import("@opentelemetry/sdk-node");
      const sdk = startNodeSdk({ resourceAttributes: { "service.name": service, ...(release() ? { "service.version": release() } : {}) } });
      stops.push(() => sdk.shutdown());
      console.info(`[ops] tracing on (${service})`);
    } catch (e) { console.error("[ops] tracing could not start", (e as Error).message); }
  }

  if (process.env.SENTRY_DSN) {
    try {
      const Sentry = await import("@sentry/node");
      // The SDK's defaults attach request bodies, headers, cookies and AI prompts. Start with no integrations
      // and rebuild every event from the already-scrubbed error, so only that leaves the server.
      Sentry.initWithoutDefaultIntegrations({
        dsn: process.env.SENTRY_DSN,
        release: release() || undefined,
        environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV,
        beforeSend: (event) => ({
          type: undefined, event_id: event.event_id, timestamp: event.timestamp, platform: event.platform, level: event.level,
          release: event.release, environment: event.environment, sdk: event.sdk, exception: event.exception, tags: event.tags, fingerprint: event.fingerprint,
        }),
      });
      setErrorForwarder((error, ctx, fp) => {
        Sentry.captureException(error, { fingerprint: [fp], tags: { service, source: ctx.source, location: ctx.location, ...(ctx.clientId ? { workspace_id: ctx.clientId } : {}) } });
      });
      stops.push(() => Sentry.close(2000));
      console.info(`[ops] Sentry on (${service})`);
    } catch (e) { console.error("[ops] Sentry could not start", (e as Error).message); }
  }
  g.__opsStop = async () => { await Promise.allSettled(stops.map((s) => s())); };
}

/** Flushes buffered spans and errors; call before the process exits. */
export const stopOps = async () => { await g.__opsStop?.(); };
