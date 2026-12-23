import { context, propagation, SpanStatusCode, trace, type Attributes, type Span } from "@opentelemetry/api";

/**
 * Thin tracing helpers. Without an SDK (no OTEL_EXPORTER_OTLP_ENDPOINT) these
 * are no-ops. Attributes carry ids, counts and names only: never prompts, tool
 * arguments or output.
 */
const tracer = () => trace.getTracer("agent-platform");

export async function withSpan<T>(name: string, attributes: Attributes, fn: (span: Span) => Promise<T>): Promise<T> {
  return tracer().startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn(span);
    } catch (e) {
      // The message may hold customer data; the error tracker stores a scrubbed copy.
      span.setStatus({ code: SpanStatusCode.ERROR, message: (e as Error)?.name ?? "Error" });
      throw e;
    } finally {
      span.end();
    }
  });
}

/** Carries the current trace across the queue in job data. */
export function injectTrace(): Record<string, string> | undefined {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return Object.keys(carrier).length ? carrier : undefined;
}

export const withRemoteTrace = <T>(carrier: Record<string, string> | undefined, fn: () => Promise<T>): Promise<T> =>
  carrier ? context.with(propagation.extract(context.active(), carrier), fn) : fn();
