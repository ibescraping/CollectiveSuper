import crypto from 'crypto';
import { readJsonStore, writeJsonStore } from './persistence.ts';
import { OtelTraceEvent } from './types.ts';

const MAX_TRACE_EVENTS = 1000;
const TRACE_STORE_FILE = 'observability-traces.json';

const FIELD_SEPARATOR = String.raw`[\s\u00a0\u2000-\u200b\u202f\u205f\u3000\u2010-\u2015_-]*`;
const OTP_LABEL_SOURCE = String.raw`(?:one${FIELD_SEPARATOR}time${FIELD_SEPARATOR}(?:code|passcode)|(?:otp|mfa|2fa)(?:${FIELD_SEPARATOR}(?:code|passcode))?|two${FIELD_SEPARATOR}factor${FIELD_SEPARATOR}(?:code|passcode)|(?:verification|confirmation|security|login|sign${FIELD_SEPARATOR}in|authentication|recovery)${FIELD_SEPARATOR}(?:code|passcode))`;

const SENSITIVE_VALUE_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/g,
  /sk-[0-9A-Za-z_-]{20,}/g,
  /ghp_[0-9A-Za-z]{20,}/g,
  /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /(password|secret|token|api[_-]?key|authorization|cookie|passcode)\s*[:=]\s*['"]?([^\s'"&]+)/gi,
  /([?&](?:api[_-]?key|access[_-]?token|id[_-]?token|refresh[_-]?token|token|secret|key|passcode|password|auth|otp|code|verification(?:_|%5[fF])code|confirmation(?:_|%5[fF])code|recovery(?:_|%5[fF])code|magic(?:_|%5[fF])link|reset(?:_|%5[fF])(?:link|token)|login(?:_|%5[fF])token|one(?:_|%5[fF])time(?:_|%5[fF])code)=)[^&#\s]*/gi,
  /((?:\/(?:magic(?:[-_]?link|[-_]?login)|password[-_]?reset|reset[-_]?password|verify[-_]?email|email[-_]?verification|auth\/confirm|recovery[-_]?link)\/))([A-Za-z0-9._~%+-]{8,})/gi
];

const SENSITIVE_KEY_TOKENS = new Set([
  'key', 'secret', 'token', 'password', 'passcode', 'authorization',
  'cookie', 'credential', 'private', 'otp', 'mfa'
]);
const SENSITIVE_CODE_CONTEXTS = new Set([
  'one', 'time', 'verification', 'confirmation', 'security',
  'login', 'signin', 'authentication', 'recovery', 'two', 'factor', 'auth'
]);
const SENSITIVE_LINK_CONTEXTS = new Set([
  'magic', 'reset', 'password', 'verification', 'verify', 'recovery', 'login', 'signin'
]);

function isSensitiveFieldName(key: string): boolean {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  if (words.some(word => SENSITIVE_KEY_TOKENS.has(word))) return true;
  if (words.includes('code') && words.some(word => SENSITIVE_CODE_CONTEXTS.has(word))) return true;
  if (words.some(word => word === 'link' || word === 'url' || word === 'uri') &&
      words.some(word => SENSITIVE_LINK_CONTEXTS.has(word))) return true;
  return false;
}

function createOtpPatterns(): RegExp[] {
  return [
    new RegExp(String.raw`(\b${OTP_LABEL_SOURCE}\b\s*(?:is\s*|[:=#]\s*))([\p{L}\p{N}]{4,12})\b`, 'giu'),
    new RegExp(String.raw`(\b${OTP_LABEL_SOURCE}\b\s*(?:(?:is|[:=#])\s*)?)([\p{Nd}](?:[\p{Nd}\s\u00a0\u2010-\u2015-]{2,16}[\p{Nd}]))\b`, 'giu'),
    /(\b(?:magic[\s\u2010-\u2015_-]*link|reset[\s\u2010-\u2015_-]*link|password[\s\u2010-\u2015_-]*reset[\s\u2010-\u2015_-]*link|email[\s\u2010-\u2015_-]*verification[\s\u2010-\u2015_-]*link|recovery[\s\u2010-\u2015_-]*link)\s*(?:is\s*|[:=]\s*))((?:https?:\/\/|www\.)[^\s<>"']+)/giu
  ];
}

function replacePattern(
  input: string,
  pattern: RegExp,
  replacement: string,
  onRedacted: () => void
): string {
  pattern.lastIndex = 0;
  return input.replace(pattern, (...args: unknown[]) => {
    onRedacted();
    const captures = args.slice(1, -2);
    if (captures.length >= 2 && typeof captures[0] === 'string') {
      return captures[0] + replacement;
    }
    if (captures.length === 1 && typeof captures[0] === 'string' &&
        (captures[0].startsWith('?') || captures[0].startsWith('&') || captures[0].startsWith('/'))) {
      return captures[0] + replacement;
    }
    return replacement;
  });
}

export function redactSensitiveString(input: string): { sanitized: string; redacted: boolean } {
  let sanitized = input;
  let redacted = false;
  const markRedacted = () => { redacted = true; };

  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    pattern.lastIndex = 0;
    sanitized = sanitized.replace(pattern, (...args: unknown[]) => {
      markRedacted();
      const groups = args.slice(1, -2);
      if (groups.length >= 2 && typeof groups[0] === 'string') {
        return groups[0] + '[REDACTED]';
      }
      if (groups.length === 1 && typeof groups[0] === 'string' &&
          (groups[0].startsWith('?') || groups[0].startsWith('&'))) {
        return groups[0] + '[REDACTED]';
      }
      return '[REDACTED]';
    });
  }

  for (const pattern of createOtpPatterns()) {
    sanitized = replacePattern(sanitized, pattern, '[REDACTED]', markRedacted);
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
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(val)) {
      result[key] = isSensitiveFieldName(key) ? '[REDACTED]' : deepRedactObject(value);
    }
    return result as T;
  }
  return val;
}

export function sanitizeTraceAttributes(
  attrs: Record<string, string | number | boolean>
): { cleaned: Record<string, string | number | boolean>; redactedFields: string[] } {
  const cleaned: Record<string, string | number | boolean> = {};
  const redactedFields: string[] = [];

  for (const [key, value] of Object.entries(attrs)) {
    if (isSensitiveFieldName(key)) {
      cleaned[key] = '[REDACTED]';
      redactedFields.push(key);
    } else if (typeof value === 'string') {
      const result = redactSensitiveString(value);
      cleaned[key] = result.sanitized;
      if (result.redacted) redactedFields.push(key);
    } else {
      cleaned[key] = value;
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
  const safeName = redactSensitiveString(params.name).sanitized;
  const safeAttribution = deepRedactObject(params.attribution) as OtelTraceEvent['attribution'];
  const event: OtelTraceEvent = {
    traceId: params.traceId || crypto.randomBytes(16).toString('hex'),
    spanId: crypto.randomBytes(8).toString('hex'),
    parentSpanId: params.parentSpanId,
    timestamp: new Date().toISOString(),
    name: safeName,
    kind: params.kind || 'INTERNAL',
    status: params.status || 'OK',
    attribution: safeAttribution,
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
  return existing
    .slice(-Math.max(1, limit))
    .reverse()
    .map(event => deepRedactObject(event));
}
