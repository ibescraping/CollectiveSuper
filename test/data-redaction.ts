import assert from 'node:assert/strict';
import {
  deepRedactObject,
  listOtelEvents,
  redactSensitiveString,
  recordOtelEvent,
  sanitizeTraceAttributes
} from '../src/server/sef/observability.ts';

function expectRedacted(input: string, secret: string): string {
  const result = redactSensitiveString(input);
  assert.equal(result.redacted, true, 'Expected a sensitive value to be detected: ' + input);
  assert.ok(!result.sanitized.includes(secret), 'Sensitive value survived redaction: ' + secret);
  assert.ok(result.sanitized.includes('[REDACTED]'), 'Expected a visible redaction marker.');
  return result.sanitized;
}

expectRedacted('Authorization: Bearer header.payload.signature12345', 'signature12345');
expectRedacted('The provider key is sk-abcdefghijklmnopqrstuvwxyz123456', 'sk-abcdefghijklmnopqrstuvwxyz123456');
expectRedacted('Your verification code is 731204. It expires shortly.', '731204');
expectRedacted('Use this one‑time code: 731 204 to finish signing in.', '731 204');
expectRedacted('Your OTP 731204 is valid for five minutes.', '731204');
expectRedacted('Your MFA code=ALPHA829 must remain private.', 'ALPHA829');
expectRedacted('Your 2FA passcode: 483920', '483920');
expectRedacted('Continue with this magic link: https://accounts.example.test/continue?state=opaqueMagicState123', 'opaqueMagicState123');
expectRedacted('Reset link: https://accounts.example.test/reset?reset_token=opaqueResetToken987654', 'opaqueResetToken987654');
expectRedacted('https://accounts.example.test/magic-login/pathToken_123456789', 'pathToken_123456789');
expectRedacted('https://accounts.example.test/password-reset/resetPathToken_987654', 'resetPathToken_987654');
expectRedacted('https://accounts.example.test/callback?verification%5Fcode=encodedCodeSecret123&keep=visible', 'encodedCodeSecret123');
expectRedacted('https://accounts.example.test/callback?otp=731204&keep=visible', '731204');
expectRedacted('password=example-password-value', 'example-password-value');

const ordinaryText = redactSensitiveString(
  'The order code is 1234, the HTTP statusCode is 200, and 731204 is a public build number.'
);
assert.equal(ordinaryText.redacted, false);
assert.equal(
  ordinaryText.sanitized,
  'The order code is 1234, the HTTP statusCode is 200, and 731204 is a public build number.'
);

const structured = deepRedactObject({
  profile: {
    email: 'synthetic-user@example.test',
    statusCode: 200
  },
  otp: 731204,
  verificationCode: 731204,
  oneTimeCode: 'ABCD-1234',
  passwordResetUrl: 'https://accounts.example.test/reset?token=opaque',
  magicLink: { href: 'https://accounts.example.test/magic/opaque' },
  attemptsRemaining: 3,
  messages: [
    { text: 'Your login code is 915204.' },
    { confirmationCode: 715309 }
  ]
});
assert.equal(structured.profile.email, 'synthetic-user@example.test');
assert.equal(structured.profile.statusCode, 200);
assert.equal(structured.otp, '[REDACTED]');
assert.equal(structured.verificationCode, '[REDACTED]');
assert.equal(structured.oneTimeCode, '[REDACTED]');
assert.equal(structured.passwordResetUrl, '[REDACTED]');
assert.equal(structured.magicLink, '[REDACTED]');
assert.equal(structured.attemptsRemaining, 3);
assert.equal(structured.messages[0].text, 'Your login code is [REDACTED].');
assert.equal(structured.messages[1].confirmationCode, '[REDACTED]');

const traceAttributes = sanitizeTraceAttributes({
  otpCode: 731204,
  statusCode: 200,
  message: 'Verification code: 123 456',
  ordinaryText: 'Routine synthetic event'
});
assert.equal(traceAttributes.cleaned.otpCode, '[REDACTED]');
assert.equal(traceAttributes.cleaned.statusCode, 200);
assert.equal(traceAttributes.cleaned.message, 'Verification code: [REDACTED]');
assert.deepEqual(traceAttributes.redactedFields.sort(), ['message', 'otpCode']);

const recorded = recordOtelEvent({
  name: 'security regression OTP: 731204',
  attribution: {
    operator: 'synthetic-operator',
    agent: 'synthetic-agent',
    machine: 'synthetic-machine',
    runtimeIncarnation: 'synthetic-incarnation',
    mission: 'verification code 654321',
    workspace: '/synthetic/workspace',
    permissionGrant: 'TEST'
  },
  attributes: {
    recoveryCode: 735190,
    details: 'Magic link: https://accounts.example.test/continue?ticket=syntheticSecretTicket'
  }
});
assert.equal(recorded.name, 'security regression OTP: [REDACTED]');
assert.equal(recorded.attribution.mission, 'verification code [REDACTED]');
assert.equal(recorded.attributes.recoveryCode, '[REDACTED]');
assert.ok(!String(recorded.attributes.details).includes('syntheticSecretTicket'));

const loaded = listOtelEvents(100).find(event => event.traceId === recorded.traceId);
assert.ok(loaded, 'Expected the newly recorded trace event to be readable.');
assert.equal(loaded.attributes.recoveryCode, '[REDACTED]');
assert.ok(!JSON.stringify(loaded).includes('syntheticSecretTicket'));

console.log('[PASS] DATA-01 redaction covers OTPs, verification codes, magic/reset links, nested sensitive values, telemetry writes, and telemetry reads.');
