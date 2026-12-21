import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

import { validateSafeOutboundUrl } from './auth.ts';

export interface SafeResolvedAddress {
  address: string;
  family: 4 | 6;
}

export interface SafeOutboundResponse {
  status: number;
  statusText: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  url: string;
}

export interface SafeOutboundRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer | Uint8Array;
  timeoutMs?: number;
  maxResponseBytes?: number;
  allowLoopbackInDev?: boolean;
  allowLoopbackOnly?: boolean;
  signal?: AbortSignal;
  resolveHost?: (hostname: string) => Promise<SafeResolvedAddress[]>;
}

export type SafeOutboundResult =
  | { ok: true; response: SafeOutboundResponse }
  | { ok: false; code: string; error: string };

const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

function normalizedHostname(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
}

function addressUrl(protocol: string, address: string, family: number): string {
  const host = family === 6 ? `[${address}]` : address;
  return `${protocol}//${host}/`;
}

function isLoopbackAddress(address: string, family: number): boolean {
  if (family === 4) return net.isIPv4(address) && address.split('.')[0] === '127';
  if (family !== 6 || !net.isIPv6(address)) return false;
  const normalized = address.toLowerCase().split('%')[0];
  return normalized === '::1' || normalized === '0:0:0:0:0:0:0:1';
}

async function resolveAddresses(
  hostname: string,
  resolver?: (hostname: string) => Promise<SafeResolvedAddress[]>
): Promise<SafeResolvedAddress[]> {
  const family = net.isIP(hostname);
  if (family === 4 || family === 6) {
    return [{ address: hostname, family }];
  }
  if (resolver) return resolver(hostname);
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  return records.map(record => ({
    address: record.address,
    family: record.family as 4 | 6
  }));
}

/**
 * Make one HTTP(S) request to a prevalidated and DNS-pinned address.
 * Redirect responses are returned as a policy error; they are never followed.
 */
export async function safeOutboundRequest(
  rawUrl: string,
  options: SafeOutboundRequestOptions = {}
): Promise<SafeOutboundResult> {
  const allowLoopbackInDev = options.allowLoopbackInDev === true && process.env.NODE_ENV !== 'production';
  let rawParsed: URL;
  try {
    rawParsed = new URL(rawUrl);
  } catch {
    return { ok: false, code: 'UNSAFE_OUTBOUND_URL', error: 'Invalid URL syntax.' };
  }
  const rawHostname = normalizedHostname(rawParsed);
  const rawIpFamily = net.isIP(rawHostname);
  const rawHostIsLoopback = rawHostname === 'localhost' || rawHostname.endsWith('.localhost') ||
    (rawIpFamily === 4 && rawHostname.startsWith('127.')) ||
    (rawIpFamily === 6 && rawHostname === '::1');
  const allowLoopbackOnly = options.allowLoopbackOnly === true && rawHostIsLoopback;
  const parsed = validateSafeOutboundUrl(rawUrl, { allowLoopbackInDev, allowLoopbackOnly });
  if (options.allowLoopbackOnly === true && !rawHostIsLoopback) {
    return { ok: false, code: 'OUTBOUND_LOOPBACK_EXCEPTION_INVALID', error: 'Loopback-only mode requires a literal loopback or localhost hostname.' };
  }
  if (!parsed.ok) return { ok: false, code: 'UNSAFE_OUTBOUND_URL', error: parsed.error };

  const url = parsed.url;
  const hostname = normalizedHostname(url);
  let addresses: SafeResolvedAddress[];
  try {
    const dnsTimeoutMs = Math.max(100, Math.min(10_000, options.timeoutMs || DEFAULT_TIMEOUT_MS));
    let dnsTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        dnsTimer = setTimeout(() => reject(new Error('DNS resolution timed out.')), dnsTimeoutMs);
      });
      addresses = await Promise.race([
        resolveAddresses(hostname, options.resolveHost),
        timeout
      ]);
    } finally {
      if (dnsTimer) clearTimeout(dnsTimer);
    }
  } catch (error) {
    return {
      ok: false,
      code: 'OUTBOUND_DNS_FAILED',
      error: `Unable to resolve outbound host ${hostname}: ${error instanceof Error ? error.message : 'DNS lookup failed'}`
    };
  }

  if (addresses.length === 0) {
    return { ok: false, code: 'OUTBOUND_DNS_EMPTY', error: 'Outbound hostname resolved to no addresses.' };
  }
  if (addresses.length > 64) {
    return { ok: false, code: 'OUTBOUND_DNS_TOO_MANY', error: 'Outbound hostname resolved to an excessive number of addresses.' };
  }

  if (options.allowLoopbackOnly === true && !addresses.every(record => isLoopbackAddress(record.address, record.family))) {
    return { ok: false, code: 'OUTBOUND_LOOPBACK_ANSWER_NOT_LOOPBACK', error: 'Loopback-only mode requires every resolved address to remain in a loopback range.' };
  }

  for (const record of addresses) {
    const family = net.isIP(record.address);
    if ((family !== 4 && family !== 6) || family !== record.family) {
      return { ok: false, code: 'OUTBOUND_DNS_INVALID', error: 'DNS returned an invalid address record.' };
    }
    const target = validateSafeOutboundUrl(addressUrl(url.protocol, record.address, family), { allowLoopbackInDev, allowLoopbackOnly: options.allowLoopbackOnly });
    if (!target.ok) {
      return {
        ok: false,
        code: 'OUTBOUND_DNS_UNSAFE',
        error: `Outbound host ${hostname} resolved to a prohibited network address.`
      };
    }
  }

  // Pin the socket to one of the already-validated DNS answers. There is no second DNS lookup.
  const selected = addresses[0];
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  const requestPath = `${url.pathname || '/'}${url.search}`;
  const client = url.protocol === 'https:' ? https : http;
  const requestHeaders: Record<string, string> = {
    accept: 'application/json',
    'accept-encoding': 'identity',
    connection: 'close',
    ...options.headers,
    host: url.host
  };

  return new Promise<SafeOutboundResult>(resolve => {
    let settled = false;
    const finish = (result: SafeOutboundResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const requestOptions: https.RequestOptions = {
      hostname: selected.address,
      family: selected.family,
      port,
      method: (options.method || 'GET').toUpperCase(),
      path: requestPath,
      headers: requestHeaders
    };
    if (url.protocol === 'https:' && net.isIP(hostname) === 0) {
      requestOptions.servername = hostname;
    }

    const request = client.request(requestOptions, response => {
      const status = response.statusCode || 0;
      const statusText = response.statusMessage || '';
      if (status >= 300 && status < 400) {
        response.resume();
        finish({
          ok: false,
          code: 'OUTBOUND_REDIRECT_BLOCKED',
          error: 'Outbound redirects are disabled. Configure the final approved endpoint directly.'
        });
        return;
      }

      const encoding = String(response.headers['content-encoding'] || 'identity').toLowerCase();
      if (encoding !== 'identity') {
        response.destroy();
        finish({
          ok: false,
          code: 'OUTBOUND_CONTENT_ENCODING_BLOCKED',
          error: 'Compressed outbound responses are not accepted by the safe transport.'
        });
        return;
      }

      const maxBytes = Math.max(1, Math.min(50 * 1024 * 1024, options.maxResponseBytes || DEFAULT_MAX_RESPONSE_BYTES));
      const chunks: Buffer[] = [];
      let received = 0;
      response.on('data', (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        received += bytes.length;
        if (received > maxBytes) {
          response.destroy(new Error('Response exceeded the configured byte limit.'));
          finish({
            ok: false,
            code: 'OUTBOUND_RESPONSE_TOO_LARGE',
            error: `Outbound response exceeded the ${maxBytes}-byte limit.`
          });
          return;
        }
        chunks.push(bytes);
      });
      response.on('end', () => {
        finish({
          ok: true,
          response: {
            status,
            statusText,
            headers: response.headers,
            body: Buffer.concat(chunks, received),
            url: url.toString()
          }
        });
      });
      response.on('error', error => {
        finish({
          ok: false,
          code: 'OUTBOUND_RESPONSE_FAILED',
          error: error.message
        });
      });
    });

    const abortRequest = () => request.destroy(new Error('Outbound request aborted.'));
    options.signal?.addEventListener('abort', abortRequest, { once: true });
    request.once('close', () => options.signal?.removeEventListener('abort', abortRequest));
    if (options.signal?.aborted) abortRequest();

    request.setTimeout(Math.max(100, Math.min(300_000, options.timeoutMs || DEFAULT_TIMEOUT_MS)), () => {
      request.destroy(new Error('Outbound request timed out.'));
    });
    request.on('error', error => {
      finish({
        ok: false,
        code: options.signal?.aborted ? 'OUTBOUND_REQUEST_ABORTED' : 'OUTBOUND_REQUEST_FAILED',
        error: options.signal?.aborted ? 'Outbound request was cancelled.' : error.message
      });
    });

    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}
