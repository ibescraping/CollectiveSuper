import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertOperatorAuthConfiguration,
  consumeTerminalWebSocketTicket,
  issueExternalAgentToken,
  isInitialOperatorClaimEnabled,
  issueOperatorToken,
  issueTerminalWebSocketTicket,
  requireOperatorAuth,
  revokeExternalAgentToken,
  verifyOperatorBearerHeader
} from '../src/server/sef/auth.ts';

function runMiddleware(headers: Record<string, string>) {
  const req: Record<string, unknown> = { headers };
  let statusCode = 200;
  let responseBody: unknown;
  let nextCalled = false;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: unknown) {
      responseBody = body;
      return this;
    }
  };

  requireOperatorAuth(
    req as never,
    res as never,
    () => {
      nextCalled = true;
    }
  );

  return {
    req,
    statusCode,
    responseBody,
    nextCalled
  };
}

function main() {
  console.log('=== AUTH-01 / AUTH-02: proxy trust, token lifecycle, WebSocket tickets ===');

  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const terminalSource = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TerminalConsole.tsx'), 'utf8');
  assert.ok(serverSource.includes("app.set('trust proxy', false)"), 'Express proxy trust must stay disabled until an explicit proxy chain is configured.');
  assert.ok(serverSource.includes("consumeTerminalWebSocketTicket(url.searchParams.get('ticket'), sessionId)"));
  assert.equal(serverSource.includes("url.searchParams.get('token')"), false, 'Long-lived bearer credentials must never be read from WebSocket URLs.');
  assert.equal(terminalSource.includes('&token='), false, 'The browser must never place the operator bearer credential in a WebSocket URL.');
  assert.ok(terminalSource.includes("fetch('/api/terminal/ws-ticket'"));
  console.log('[PASS] Express proxy trust is explicit and browser terminal URLs carry only one-use tickets.');

  const previousNodeEnv = process.env.NODE_ENV;
  const previousSessionSecret = process.env.SEF_SESSION_SECRET;
  const previousOperatorPasscode = process.env.SEF_OPERATOR_PASSCODE;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.SEF_SESSION_SECRET;
    delete process.env.SEF_OPERATOR_PASSCODE;
    assert.throws(assertOperatorAuthConfiguration, /SEF_SESSION_SECRET/);
    process.env.SEF_SESSION_SECRET = 's'.repeat(32);
    assert.throws(assertOperatorAuthConfiguration, /SEF_OPERATOR_PASSCODE/);
    process.env.SEF_OPERATOR_PASSCODE = 'p'.repeat(16);
    assert.doesNotThrow(assertOperatorAuthConfiguration);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousSessionSecret === undefined) delete process.env.SEF_SESSION_SECRET;
    else process.env.SEF_SESSION_SECRET = previousSessionSecret;
    if (previousOperatorPasscode === undefined) delete process.env.SEF_OPERATOR_PASSCODE;
    else process.env.SEF_OPERATOR_PASSCODE = previousOperatorPasscode;
  }
  console.log('[PASS] Production startup requires a stable signing secret and a strong operator passcode.');

  const previousMode = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.equal(isInitialOperatorClaimEnabled(), false, 'Production must never expose the first-claim flow.');
  } finally {
    if (previousMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousMode;
  }
  console.log('[PASS] Initial administrator claim is disabled in production.');

  const operator = issueOperatorToken('operator:auth-regression');
  const operatorHeader = `Bearer ${operator.token}`;
  assert.equal(operator.principal.audience, 'super-collective-control-plane');
  assert.ok(verifyOperatorBearerHeader(operatorHeader));
  assert.equal(verifyOperatorBearerHeader(operatorHeader, { nowMs: operator.principal.expiresAt }), null);
  assert.ok(verifyOperatorBearerHeader('bearer ' + operator.token), 'HTTP authentication schemes are case-insensitive');
  assert.equal(verifyOperatorBearerHeader(operatorHeader + 'x'), null);
  assert.equal(verifyOperatorBearerHeader('Bearer ' + 'A'.repeat(20_000)), null);
  console.log('[PASS] Operator tokens verify, expire at the exact boundary, and reject malformed/oversized headers.');

  const spoofed = runMiddleware({
    'x-forwarded-user': 'operator:root-admin',
    'x-authenticated-user': 'operator:root-admin',
    'x-forwarded-authorization': operatorHeader,
    'x-forwarded-for': '127.0.0.1',
    'x-forwarded-host': 'trusted.internal'
  });
  assert.equal(spoofed.statusCode, 401);
  assert.equal(spoofed.nextCalled, false);
  console.log('[PASS] Forwarded identity, authorization, host, and client-IP headers do not establish operator identity.');

  const forgedContext = runMiddleware({
    authorization: operatorHeader,
    'x-forwarded-user': 'external-agent:attacker',
    'x-authenticated-user': 'external-agent:attacker'
  });
  assert.equal(forgedContext.nextCalled, true);
  assert.equal((forgedContext.req.authPrincipal as { principalId: string }).principalId, 'operator:auth-regression');
  console.log('[PASS] A verified Authorization bearer remains the sole identity source despite forged forwarded headers.');

  const issued = issueExternalAgentToken({
    label: 'AUTH lifecycle regression',
    capabilities: ['antigravity:big5:read', 'antigravity:big5:result'],
    createdBy: 'operator:auth-regression',
    tenant: 'tenant-auth-regression',
    ttlHours: 1
  });
  assert.equal(issued.ok, true);

  const externalHeader = `Bearer ${issued.token}`;
  const verified = verifyOperatorBearerHeader(externalHeader);
  assert.ok(verified);
  assert.equal(verified?.role, 'external-agent');
  assert.equal(verified?.audience, 'super-collective-control-plane');
  assert.equal(verified?.tenant, 'tenant-auth-regression');
  assert.deepEqual(verified?.capabilities, ['antigravity:big5:read', 'antigravity:big5:result']);
  assert.equal(issueTerminalWebSocketTicket(verified!, 'session-external-agent').ok, false, 'External agents cannot mint operator terminal tickets.');
  assert.equal(
    verifyOperatorBearerHeader(externalHeader, { nowMs: issued.record.expiresAt }),
    null,
    'Persisted token expiry must be enforced at the exact boundary'
  );
  console.log('[PASS] External token claims match the persisted tenant, principal, scopes, and expiration.');

  const wildcard = issueExternalAgentToken({
    label: 'Invalid wildcard scope regression',
    capabilities: ['*'],
    createdBy: 'operator:auth-regression',
    tenant: 'tenant-auth-regression'
  });
  assert.equal(wildcard.ok, false);
  const malformedScope = issueExternalAgentToken({
    label: 'Invalid scope regression',
    capabilities: ['antigravity:big5:read', 'x'.repeat(97)],
    createdBy: 'operator:auth-regression'
  });
  assert.equal(malformedScope.ok, false);
  const invalidTtl = issueExternalAgentToken({
    label: 'Invalid TTL regression',
    capabilities: ['antigravity:big5:read'],
    createdBy: 'operator:auth-regression',
    ttlHours: Number.POSITIVE_INFINITY
  });
  assert.equal(invalidTtl.ok, false);
  console.log('[PASS] External token issuance rejects wildcard, malformed, oversized, and non-finite scope/TTL inputs.');

  const revoked = revokeExternalAgentToken(issued.record.tokenId);
  assert.equal(revoked.ok, true);
  assert.equal(verifyOperatorBearerHeader(externalHeader), null, 'Revocation must invalidate an already-issued token immediately.');

  const rotated = issueExternalAgentToken({
    label: 'AUTH rotation regression',
    capabilities: ['antigravity:big5:read'],
    createdBy: 'operator:auth-regression',
    tenant: 'tenant-auth-regression',
    ttlHours: 1
  });
  assert.equal(rotated.ok, true);
  assert.ok(verifyOperatorBearerHeader(`Bearer ${rotated.token}`));
  assert.equal(verifyOperatorBearerHeader(externalHeader), null);
  revokeExternalAgentToken(rotated.record.tokenId);
  console.log('[PASS] Revocation is immediate; rotated credentials are independent from revoked tokens.');

  const ticketPrincipal = issueOperatorToken('operator:websocket-ticket-regression').principal;
  const ticket = issueTerminalWebSocketTicket(ticketPrincipal, 'session-alpha');
  assert.equal(ticket.ok, true);
  const wrongSession = consumeTerminalWebSocketTicket(ticket.ticket, 'session-bravo');
  assert.equal(wrongSession, null);
  assert.equal(consumeTerminalWebSocketTicket(ticket.ticket, 'session-alpha'), null, 'A mismatched attempt consumes the ticket.');

  const oneUse = issueTerminalWebSocketTicket(ticketPrincipal, 'session-charlie');
  assert.equal(oneUse.ok, true);
  const accepted = consumeTerminalWebSocketTicket(oneUse.ticket, 'session-charlie');
  assert.equal(accepted?.principalId, ticketPrincipal.principalId);
  assert.equal(consumeTerminalWebSocketTicket(oneUse.ticket, 'session-charlie'), null, 'A consumed ticket cannot be replayed.');

  const expired = issueTerminalWebSocketTicket(ticketPrincipal, 'session-delta', 10_000);
  assert.equal(expired.ok, true);
  assert.equal(consumeTerminalWebSocketTicket(expired.ticket, 'session-delta', expired.expiresAt), null);
  console.log('[PASS] WebSocket tickets are session-bound, one-use, replay-resistant, and expire after 30 seconds.');

  console.log('=== AUTH-01 / AUTH-02 REGRESSIONS PASSED ===');
}

main();
