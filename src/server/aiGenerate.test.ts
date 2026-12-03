import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWithFallback, isModelIncapable, isModelUnavailable } from './aiGenerate.ts';

const noSleep = async () => {};
const cfg = { model: 'gemini-4-hydrogen', availableModels: ['gemini-4-hydrogen', 'gemini-3.7-flash'] };

/** Records which models were asked for, and fails per a script. */
function fakeClient(fail: Record<string, any> = {}, alwaysFail?: any) {
  const asked: string[] = [];
  return {
    asked,
    models: {
      async generateContent(request: any) {
        asked.push(request.model);
        const err = alwaysFail ?? fail[request.model];
        if (err) throw err;
        return { text: `ok:${request.model}` };
      },
    },
  };
}

/** Mirrors how @google/genai surfaces failures: an Error carrying a status. */
function apiError(status: number, message: string) {
  const err: any = new Error(message);
  err.status = status;
  return err;
}

const unavailable = apiError(
  503,
  'This model is currently experiencing high demand. Spikes in demand are usually temporary.'
);
const hardError = apiError(400, 'Invalid JSON payload received.');

test('aiGenerate: returns the chosen model when it answers', async () => {
  const client = fakeClient();
  const res = await generateWithFallback(client, cfg, (m) => ({ model: m }), { sleep: noSleep });
  assert.equal(res.model, 'gemini-4-hydrogen');
  assert.deepEqual(client.asked, ['gemini-4-hydrogen']);
});

test('aiGenerate: retries the same model before substituting', async () => {
  const asked: string[] = [];
  let calls = 0;
  const client = {
    models: {
      async generateContent(request: any) {
        asked.push(request.model);
        calls += 1;
        if (calls === 1) throw unavailable;
        return { text: 'ok' };
      },
    },
  };

  const res = await generateWithFallback(client, cfg, (m) => ({ model: m }), { sleep: noSleep });
  assert.equal(res.model, 'gemini-4-hydrogen');
  assert.equal(calls, 2, 'should have retried once before moving on');
  assert.deepEqual(asked, ['gemini-4-hydrogen', 'gemini-4-hydrogen']);
});

test('aiGenerate: substitutes a sibling model when the chosen one stays down', async () => {
  const client = fakeClient({ 'gemini-4-hydrogen': unavailable });
  const substitutions: string[] = [];

  const res = await generateWithFallback(client, cfg, (m) => ({ model: m }), {
    sleep: noSleep,
    onSubstitute: (_chosen, used) => substitutions.push(used),
  });

  assert.equal(res.model, 'gemini-3.7-flash');
  assert.deepEqual(substitutions, ['gemini-3.7-flash']);
  assert.deepEqual(client.asked, ['gemini-4-hydrogen', 'gemini-4-hydrogen', 'gemini-3.7-flash']);
});

test('aiGenerate: marks the chosen model as primary and substitutes as not', async () => {
  const client = fakeClient({ 'gemini-4-hydrogen': unavailable });
  const flags: Array<[string, boolean]> = [];

  await generateWithFallback(client, cfg, (m, isPrimary) => {
    flags.push([m, isPrimary]);
    return { model: m };
  }, { sleep: noSleep });

  assert.deepEqual(flags, [
    ['gemini-4-hydrogen', true],
    ['gemini-4-hydrogen', true],
    ['gemini-3.7-flash', false],
  ]);
});

test('aiGenerate: does not substitute on a request error', async () => {
  const client = fakeClient({}, hardError);
  await assert.rejects(
    generateWithFallback(client, cfg, (m) => ({ model: m }), { sleep: noSleep }),
    /Invalid JSON payload/
  );
  assert.deepEqual(client.asked, ['gemini-4-hydrogen'], 'a bad request would fail on every model');
});

test('aiGenerate: reports every model it tried when all are down', async () => {
  const client = fakeClient({}, unavailable);
  await assert.rejects(
    generateWithFallback(client, cfg, (m) => ({ model: m }), { sleep: noSleep }),
    (err: any) => {
      assert.match(err.message, /gemini-4-hydrogen/);
      assert.match(err.message, /gemini-3\.7-flash/);
      assert.match(err.message, /high demand/);
      return true;
    }
  );
});

test('aiGenerate: honours an explicit candidate list over the profile list', async () => {
  const client = fakeClient();
  const res = await generateWithFallback(client, cfg, (m) => ({ model: m }), {
    sleep: noSleep,
    candidates: ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'],
  });
  assert.equal(res.model, 'gemini-3.8-flash-tts');
  assert.deepEqual(client.asked, ['gemini-3.8-flash-tts']);
});

test('aiGenerate: de-duplicates candidates and caps how many it tries', async () => {
  const client = fakeClient({}, unavailable);
  await assert.rejects(
    generateWithFallback(client, cfg, (m) => ({ model: m }), {
      sleep: noSleep,
      candidates: ['a', 'a', 'b', 'c', 'd'],
      attemptsPerModel: 1,
      maxModels: 3,
    }),
    /\(a, b, c\)/
  );
  assert.deepEqual(client.asked, ['a', 'b', 'c']);
});

test('isModelUnavailable: separates overload from a malformed request', () => {
  assert.equal(isModelUnavailable({ status: 503 }), true);
  assert.equal(isModelUnavailable({ status: 429 }), true);
  assert.equal(isModelUnavailable({ status: 404 }), true);
  assert.equal(isModelUnavailable({ error: { code: 500 } }), true);
  assert.equal(isModelUnavailable({ message: 'UNAVAILABLE: high demand' }), true);
  assert.equal(isModelUnavailable({ message: 'no longer available to new users' }), true);

  assert.equal(isModelUnavailable({ status: 400, message: 'Invalid JSON payload' }), false);
  assert.equal(isModelUnavailable({ status: 401, message: 'API key not valid' }), false);
  assert.equal(isModelUnavailable({ status: 403, message: 'permission denied' }), false);
});

test('isModelIncapable: detects the JSON-mode mismatch reported in production', () => {
  assert.equal(
    isModelIncapable({
      status: 400,
      message: 'JSON mode is not enabled for this model',
    }),
    true
  );
  assert.equal(isModelIncapable({ message: 'x is not supported for this model' }), true);
  assert.equal(isModelIncapable({ message: 'Invalid JSON payload received.' }), false);
  assert.equal(isModelIncapable({ status: 503, message: 'high demand' }), false);
});

test('aiGenerate: skips an incapable model without retrying it', async () => {
  // The production case: the chosen model is overloaded, and the profile's only
  // sibling is a transcription model that cannot answer in JSON mode.
  const asked: string[] = [];
  const client = {
    models: {
      async generateContent(request: any) {
        asked.push(request.model);
        if (request.model === 'gemini-4-hydrogen') throw unavailable;
        throw apiError(400, 'JSON mode is not enabled for this model');
      },
    },
  };

  await assert.rejects(
    generateWithFallback(
      client,
      { model: 'gemini-4-hydrogen', availableModels: ['gemini-4-hydrogen', 'gemini-3.5-transcribe'] },
      (m) => ({ model: m }),
      { sleep: noSleep }
    ),
    /Tidak ada model yang mendukung permintaan ini/
  );

  assert.deepEqual(
    asked,
    ['gemini-4-hydrogen', 'gemini-4-hydrogen', 'gemini-3.5-transcribe'],
    'the incapable model should be tried once, never retried'
  );
});

test('aiGenerate: falls through an incapable model to a capable one', async () => {
  const client = {
    models: {
      async generateContent(request: any) {
        if (request.model === 'gemini-3.5-transcribe') {
          throw apiError(400, 'JSON mode is not enabled for this model');
        }
        if (request.model === 'gemini-4-hydrogen') throw unavailable;
        return { text: `ok:${request.model}` };
      },
    },
  };

  const res = await generateWithFallback(
    client,
    {
      model: 'gemini-4-hydrogen',
      availableModels: ['gemini-4-hydrogen', 'gemini-3.5-transcribe', 'gemini-3.7-flash'],
    },
    (m) => ({ model: m }),
    { sleep: noSleep }
  );

  assert.equal(res.model, 'gemini-3.7-flash');
});
