import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthMiddleware, type AuthDeps } from './auth.ts';

function makeRes() {
  const res: any = {
    statusCode: 0,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    setHeader(key: string, value: string) {
      this.headers[key] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

function run(handler: any, req: any) {
  const res = makeRes();
  let nextCalled = false;
  return new Promise<{ res: any; nextCalled: boolean }>((resolve) => {
    void handler(req, res, () => {
      nextCalled = true;
      resolve({ res, nextCalled });
    });
    // Handlers that reject never call next(); settle on the next tick.
    setTimeout(() => resolve({ res, nextCalled }), 5);
  });
}

const okVerifier: AuthDeps = {
  async verifyIdToken(token: string) {
    if (token === 'good-token') return { uid: 'user-1', email: 'u@example.com' };
    throw new Error('invalid token');
  },
};

test('auth: rejects a request with no Authorization header', async () => {
  const handler = createAuthMiddleware(okVerifier);
  const { res, nextCalled } = await run(handler, { path: '/api/export/timeline', headers: {} });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
  assert.match(res.headers['WWW-Authenticate'], /Bearer/);
});

test('auth: rejects a non-Bearer Authorization header', async () => {
  const handler = createAuthMiddleware(okVerifier);
  const { res, nextCalled } = await run(handler, {
    path: '/api/upload',
    headers: { authorization: 'Basic dXNlcjpwYXNz' },
  });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test('auth: rejects an invalid token', async () => {
  const handler = createAuthMiddleware(okVerifier);
  const { res, nextCalled } = await run(handler, {
    path: '/api/upload',
    headers: { authorization: 'Bearer bad-token' },
  });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test('auth: rejects when the verifier throws', async () => {
  const handler = createAuthMiddleware({
    async verifyIdToken() {
      throw new Error('Firebase unreachable');
    },
  });
  const { res, nextCalled } = await run(handler, {
    path: '/api/ai/transcribe',
    headers: { authorization: 'Bearer anything' },
  });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test('auth: rejects a verifier result with no uid', async () => {
  const handler = createAuthMiddleware({
    async verifyIdToken() {
      return { uid: '' } as any;
    },
  });
  const { res, nextCalled } = await run(handler, {
    path: '/api/ai/transcribe',
    headers: { authorization: 'Bearer token' },
  });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test('auth: accepts a valid token and attaches the uid', async () => {
  const handler = createAuthMiddleware(okVerifier);
  const req: any = { path: '/api/export/timeline', headers: { authorization: 'Bearer good-token' } };
  const { nextCalled } = await run(handler, req);
  assert.equal(nextCalled, true);
  assert.equal(req.auth.uid, 'user-1');
  assert.equal(req.auth.email, 'u@example.com');
});

test('auth: is case-insensitive about the Bearer scheme', async () => {
  const handler = createAuthMiddleware(okVerifier);
  const req: any = { path: '/api/upload', headers: { authorization: 'bearer good-token' } };
  const { nextCalled } = await run(handler, req);
  assert.equal(nextCalled, true);
  assert.equal(req.auth.uid, 'user-1');
});

test('auth: skips verification for allowlisted paths only', async () => {
  let calls = 0;
  const handler = createAuthMiddleware(
    {
      async verifyIdToken(token: string) {
        calls += 1;
        if (token === 'good-token') return { uid: 'user-1' };
        throw new Error('invalid');
      },
    },
    { allowlist: [/^\/health$/] }
  );

  const health = await run(handler, { path: '/health', headers: {} });
  assert.equal(health.nextCalled, true);
  assert.equal(calls, 0);

  const guarded = await run(handler, { path: '/api/upload', headers: {} });
  assert.equal(guarded.nextCalled, false);
  assert.equal(guarded.res.statusCode, 401);
});
