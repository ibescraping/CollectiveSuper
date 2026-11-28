import crypto from 'crypto';
import { readJsonStore, writeJsonStore } from './persistence.ts';
import { OtelTraceEvent } from './types.ts';

const MAX_TRACE_EVENTS = 1000;
const TRACE_STORE_FILE = 'observability-traces.json';

const SENSITIVE_VALUE_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/g,
  /sk-[0-9A-Za-z_-]{20,}/g,
  /ghp_[0-9A-Za-z]{20,}/g,
  /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /(password|secret|token|api[_-]?key|authorization|cookie|passcode)\s*[:=]\s*['"]?([^\s'"&]+)/gi,
  /([?&](?:api_key|token|secret|key|passcode|auth)=)[^&\s]+/gi
];

const SENSITIVE_KEY_WORDS = ['KEY', 'SECRET', 'TOKEN', 'PASSWORD', 'PASSCODE', 'AUTH', 'COOKIE', 'CREDENTIAL', 'PRIVATE'];

export function redactSensitiveString(input: string): { sanitized: string; redacted: boolean } {
  let sanitized = input;
  let redacted = false;
  for (const re of SENSITIVE_VALUE_PATTERNS) {
    re.lastIndex = 0;
    const replaced = sanitized.replace(re, (match, group1) => {
      redacted = true;
      if (typeof group1 === 'string' && (group1.startsWith('?') || group1.startsWith('&'))) {
        return `${group1}[REDACTED]`;
      }
      return '[REDACTED]';
    });
    sanitized = replaced;
  }
  return { sanitized, redacted };
}

export function deepRedactObject<T>(val: T): T {
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') {
    return redactSensitiveString(val).sanitized as unknown as T;
  }
  if (Array.isArray(val)) {
    return val.map(item => deepRedactObject(item)) as unknown as T;
  }
  if (typeof val === 'object') {
    const res: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      const upper = k.toUpperCase();
      if (SENSITIVE_KEY_WORDS.some(w => upper.includes(w)) && typeof v === 'string') {
        res[k] = '[REDACTED]';
      } else {
        res[k] = deepRedactObject(v);
      }
    }
    return res as unknown as T;
  }
  return val;
}

export function sanitizeTraceAttributes(
  attrs: Record<string, string | number | boolean>
): { cleaned: Record<string, string | number | boolean>; redactedFields: string[] } {
  const cleaned: Record<string, string | number | boolean> = {};
  const redactedFields: string[] = [];

  for (const [k, v] of Object.entries(attrs)) {
    const upper = k.toUpperCase();
    if (SENSITIVE_KEY_WORDS.some(w => upper.includes(w))) {
      cleaned[k] = '[REDACTED]';
      redactedFields.push(k);
    } else if (typeof v === 'string') {
      const { sanitized, redacted } = redactSensitiveString(v);
      cleaned[k] = sanitized;
      if (redacted) redactedFields.push(k);
    } else {
      cleaned[k] = v;
    }
  }

  return { cleaned, redactedFields };
}

export function recordOtelEvent(params: {
  name: string;
  kind?: OtelTraceEvent['kind'];
  status?: 'OK' | 'ERROR';
  traceId?: string;
  parentSpanId?: string;
  attribution: OtelTraceEvent['attribution'];
  attributes?: Record<string, string | number | boolean>;
}): OtelTraceEvent {
  const { cleaned, redactedFields } = sanitizeTraceAttributes(params.attributes || {});
  const event: OtelTraceEvent = {
    traceId: params.traceId || crypto.randomBytes(16).toString('hex'),
    spanId: crypto.randomBytes(8).toString('hex'),
    parentSpanId: params.parentSpanId,
    timestamp: new Date().toISOString(),
    name: params.name,
    kind: params.kind || 'INTERNAL',
    status: params.status || 'OK',
    attribution: params.attribution,
    attributes: cleaned,
    redactedFields
  };

  const existing = readJsonStore<OtelTraceEvent[]>(TRACE_STORE_FILE, []);
  existing.push(event);
  if (existing.length > MAX_TRACE_EVENTS) {
    existing.splice(0, existing.length - MAX_TRACE_EVENTS);
  }
  writeJsonStore(TRACE_STORE_FILE, existing);
  return event;
}

export function listOtelEvents(limit: number = 100): OtelTraceEvent[] {
  const existing = readJsonStore<OtelTraceEvent[]>(TRACE_STORE_FILE, []);
  return existing.slice(-Math.max(1, limit)).reverse();
}
