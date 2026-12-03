import test from 'node:test';
import assert from 'node:assert/strict';
import { signMediaToken, verifyMediaToken } from './mediaToken.ts';

const SECRET = 'test-secret-value';
const base = { uid: 'user-abc', bucket: 'uploads', filename: 'clip-1a2b3c.mp4' };

test('media token: round-trips a valid token', () => {
  const token = signMediaToken(base, SECRET, 60_000, 1_000);
  const payload = verifyMediaToken(token, SECRET, 2_000);
  assert.ok(payload);
  assert.equal(payload.uid, 'user-abc');
  assert.equal(payload.bucket, 'uploads');
  assert.equal(payload.filename, 'clip-1a2b3c.mp4');
  assert.equal(payload.exp, 61_000);
});

test('media token: rejects an expired token', () => {
  const token = signMediaToken(base, SECRET, 60_000, 1_000);
  assert.equal(verifyMediaToken(token, SECRET, 61_001), null);
});

test('media token: rejects a token whose payload was edited', () => {
  const token = signMediaToken(base, SECRET, 60_000, 1_000);
  const body = token.slice(0, token.indexOf('.'));
  const forgedBody = Buffer.from(
    JSON.stringify({ ...base, uid: 'someone-else', exp: 61_000 }),
    'utf8'
  ).toString('base64url');
  const forged = `${forgedBody}.${token.slice(token.indexOf('.') + 1)}`;

  assert.equal(body.length > 0, true);
  assert.equal(verifyMediaToken(forged, SECRET, 2_000), null);
});

test('media token: rejects a token signed with a different secret', () => {
  const token = signMediaToken(base, 'other-secret', 60_000, 1_000);
  assert.equal(verifyMediaToken(token, SECRET, 2_000), null);
});

test('media token: rejects malformed and empty input', () => {
  assert.equal(verifyMediaToken('', SECRET, 1_000), null);
  assert.equal(verifyMediaToken('no-dot', SECRET, 1_000), null);
  assert.equal(verifyMediaToken('.sig', SECRET, 1_000), null);
  assert.equal(verifyMediaToken('body.', SECRET, 1_000), null);
  assert.equal(verifyMediaToken('not-base64.abc', SECRET, 1_000), null);
});

test('media token: rejects path-traversal shaped payloads even when signed', () => {
  const token = signMediaToken(
    { uid: 'user-abc', bucket: 'uploads', filename: '../../etc/passwd' },
    SECRET,
    60_000,
    1_000
  );
  assert.equal(verifyMediaToken(token, SECRET, 2_000), null);
});

test('media token: refuses to sign without a configured secret', () => {
  assert.throws(() => signMediaToken(base, '', 60_000, 1_000), /MEDIA_TOKEN_SECRET/);
});
