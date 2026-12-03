import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatContent, oaiChat, parseJsonArrayLoose } from './oaiChat.ts';

const noSleep = async () => {};

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

function textResponse(status: number, text: string): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(text),
    text: async () => text,
  } as unknown as Response;
}

const reply = (content: string) => ({ choices: [{ message: { content } }] });
const base = { baseUrl: 'https://example.test/v1', apiKey: 'k', model: 'm', prompt: 'p' };

test('oaiChat: returns the assistant message on success', async () => {
  const calls: string[] = [];
  const res = await oaiChat({
    ...base,
    sleep: noSleep,
    fetchImpl: (async (url: any, init: any) => {
      calls.push(String(url));
      assert.equal(init.headers.Authorization, 'Bearer k');
      return jsonResponse(200, reply('[{"start":1}]'));
    }) as any,
  });

  assert.equal(res.content, '[{"start":1}]');
  assert.equal(res.usedFrames, false);
  assert.equal(calls[0], 'https://example.test/v1/chat/completions');
});

test('oaiChat: retries a 503 before giving up', async () => {
  let attempts = 0;
  const res = await oaiChat({
    ...base,
    sleep: noSleep,
    fetchImpl: (async () => {
      attempts += 1;
      if (attempts === 1) return textResponse(503, 'high demand');
      return jsonResponse(200, reply('ok'));
    }) as any,
  });

  assert.equal(res.content, 'ok');
  assert.equal(attempts, 2);
});

test('oaiChat: degrades from frames to text-only when the model rejects images', async () => {
  const bodies: any[] = [];
  const res = await oaiChat({
    ...base,
    frames: [{ ts: 1, b64: 'AAAA' }],
    sleep: noSleep,
    fetchImpl: (async (_url: any, init: any) => {
      bodies.push(JSON.parse(init.body));
      // First plan (with an image) is refused; the text-only plan is accepted.
      if (bodies.length === 1) {
        return textResponse(400, '{"error":{"message":"image input not supported"}}');
      }
      return jsonResponse(200, reply('degraded ok'));
    }) as any,
  });

  assert.equal(res.content, 'degraded ok');
  assert.equal(res.usedFrames, false);
  assert.equal(bodies.length, 2);
  assert.ok(Array.isArray(bodies[0].messages[0].content), 'first attempt should carry an image');
  assert.equal(typeof bodies[1].messages[0].content, 'string', 'fallback should be plain text');
});

test('oaiChat: does not retry an auth failure', async () => {
  let attempts = 0;
  await assert.rejects(
    oaiChat({
      ...base,
      sleep: noSleep,
      fetchImpl: (async () => {
        attempts += 1;
        return textResponse(401, 'API key not valid');
      }) as any,
    }),
    /401/
  );
  assert.equal(attempts, 1, 'a rejected key will be rejected again');
});

test('buildChatContent: labels each frame with its timestamp', () => {
  const content = buildChatContent('prompt', [{ ts: 2.5, b64: 'ZZ' }]) as any[];
  assert.equal(content[0].type, 'text');
  assert.equal(content[1].text, '[2.5s]');
  assert.equal(content[2].image_url.url, 'data:image/jpeg;base64,ZZ');
  assert.equal(buildChatContent('prompt'), 'prompt');
});

test('parseJsonArrayLoose: reads a bare array', () => {
  assert.deepEqual(parseJsonArrayLoose('[{"a":1}]'), [{ a: 1 }]);
});

test('parseJsonArrayLoose: tolerates prose and markdown fences', () => {
  const text = 'Berikut hasilnya:\n```json\n[{"start":1,"end":9}]\n```\nSemoga membantu!';
  assert.deepEqual(parseJsonArrayLoose(text), [{ start: 1, end: 9 }]);
});

test('parseJsonArrayLoose: survives brackets and braces inside strings', () => {
  const text = '[{"title":"hook [3 detik] {penting}","score":9}]';
  assert.deepEqual(parseJsonArrayLoose(text), [{ title: 'hook [3 detik] {penting}', score: 9 }]);
});

test('parseJsonArrayLoose: skips a broken array and finds a later valid one', () => {
  const text = '[{broken}, {"nope":] ... then [{"start":2,"end":4}]';
  assert.deepEqual(parseJsonArrayLoose(text), [{ start: 2, end: 4 }]);
});

test('parseJsonArrayLoose: an empty array is a valid answer, not an error', () => {
  assert.deepEqual(parseJsonArrayLoose('Tidak ada momen layak: []'), []);
});

test('parseJsonArrayLoose: returns [] when there is no array at all', () => {
  assert.deepEqual(parseJsonArrayLoose('maaf, saya tidak bisa membantu'), []);
  assert.deepEqual(parseJsonArrayLoose(''), []);
  assert.deepEqual(parseJsonArrayLoose(null as any), []);
});
