import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';

export type TraceAttrs = Record<string, string | number | boolean | string[] | undefined>;
type Span = (outcome: string, attrs?: TraceAttrs) => void;
type DataKind = 'request' | 'response' | 'tool-result';
interface TraceSpan {
  id: string;
  finish: Span;
  data: (kind: DataKind, payload: object) => void;
}
const parent = new AsyncLocalStorage<string>();

export function traceRedactor(apiKey?: string): (value: string) => string {
  const keys = [apiKey, process.env.GEN_API_KEY, process.env.REVIEW_API_KEY, process.env.OPENAI_API_KEY]
    .filter((value): value is string => Boolean(value?.trim())).map((value) => value.trim());
  const secrets = [...new Set(keys.flatMap((key) => [key, JSON.stringify(key).slice(1, -1)]))]
    .sort((a, b) => b.length - a.length);
  return (value) => {
    let text = value;
    for (const secret of secrets) text = text.replaceAll(secret, '[REDACTED]');
    return text.replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
      .replace(/\bsk-[a-z0-9_-]{8,}\b/gi, '[REDACTED]');
  };
}

export function traceIdentity() {
  const traceId = process.env.COG_TRACE_ID;
  const jobId = process.env.COG_JOB_ID;
  return traceId && jobId ? { traceId, jobId } : undefined;
}

function start(name: string, attrs: TraceAttrs, apiKey?: string): TraceSpan | undefined {
  const identity = traceIdentity();
  const parentSpanId = parent.getStore() ?? process.env.COG_PARENT_SPAN_ID;
  if (!identity || !parentSpanId) return;
  const id = randomBytes(8).toString('hex');
  const started = performance.now();
  const common = { v: 1, ...identity, spanId: id, parentSpanId, name };
  const event = (data: object) => console.log('@@trace ' + JSON.stringify({ ...common, at: Date.now(), ...data }));
  const redact = traceRedactor(apiKey);
  event({ event: 'start', attrs });
  let ended = false;
  return {
    id,
    data(kind, payload) {
      const safePayload = JSON.parse(JSON.stringify(payload, (_key, value: unknown) =>
        typeof value === 'string' ? redact(value) : value));
      event({ event: 'data', kind, payload: safePayload });
    },
    finish(outcome, attrs = {}) {
      if (ended) return;
      ended = true;
      event({ event: 'end', outcome, durationMs: Math.round(performance.now() - started), attrs });
    },
  };
}

export function traceSpan(name: string, attrs: TraceAttrs, apiKey?: string): TraceSpan | undefined {
  return start(name, attrs, apiKey);
}

export async function traced<T>(name: string, attrs: TraceAttrs, work: (finish: Span) => Promise<T>): Promise<T> {
  const span = start(name, attrs);
  if (!span) return work(() => {});
  return parent.run(span.id, async () => {
    try {
      const value = await work(span.finish);
      span.finish('ok');
      return value;
    } catch (error) {
      span.finish('error');
      throw error;
    }
  });
}

export function tracedSync<T>(name: string, attrs: TraceAttrs, work: (finish: Span) => T): T {
  const span = start(name, attrs);
  if (!span) return work(() => {});
  return parent.run(span.id, () => {
    try {
      const value = work(span.finish);
      span.finish('ok');
      return value;
    } catch (error) {
      span.finish('error');
      throw error;
    }
  });
}
