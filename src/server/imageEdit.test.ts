import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_INPUT_BYTES,
  MAX_MODEL_CANDIDATES,
  buildEditInstruction,
  buildImageEditRequest,
  buildPhotoAssetName,
  checkModelPreference,
  decodeImagePayload,
  estimateImageJobTokens,
  extractGeneratedImages,
  imageExtensionFor,
  isImageModelName,
  mergeImageModels,
  normalizeAspectRatio,
  normalizeImageSize,
  normalizePrompt,
  normalizeUpscaleFactor,
  pickImageModelCandidates,
  sniffImageMime,
} from './imageEdit.ts';
import { ALLOWED_GEMINI_IMAGE_MODELS } from '../utils/aiConfig.ts';

/** Smallest buffers that still carry each format's magic bytes. */
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('rest-of-png'),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('rest-of-jpeg')]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPmore')]);

test('imageEdit: sniffImageMime identifies the three accepted formats', () => {
  assert.equal(sniffImageMime(PNG), 'image/png');
  assert.equal(sniffImageMime(JPEG), 'image/jpeg');
  assert.equal(sniffImageMime(WEBP), 'image/webp');
});

test('imageEdit: sniffImageMime refuses non-images and stubs', () => {
  assert.equal(sniffImageMime(Buffer.from('GIF89a...............')), null);
  assert.equal(sniffImageMime(Buffer.from([0x89, 0x50])), null);
  assert.equal(sniffImageMime(Buffer.alloc(0)), null);
});

test('imageEdit: decodeImagePayload accepts a data URL and reports sniffed type', () => {
  const result = decodeImagePayload(`data:image/png;base64,${PNG.toString('base64')}`);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.mimeType, 'image/png');
  assert.equal(result.bytes, PNG.length);
});

test('imageEdit: decodeImagePayload ignores a lying client MIME type', () => {
  // The label says PNG, the bytes are JPEG. The bytes win.
  const result = decodeImagePayload(`data:image/png;base64,${JPEG.toString('base64')}`);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.mimeType, 'image/jpeg');
});

test('imageEdit: decodeImagePayload rejects non-base64, empty, and unknown formats', () => {
  const bad = decodeImagePayload('not base64 at all!!');
  assert.equal(bad.ok, false);

  const empty = decodeImagePayload('');
  assert.equal(empty.ok, false);

  const gif = decodeImagePayload(Buffer.from('GIF89a...............').toString('base64'));
  assert.equal(gif.ok, false);
  if (!gif.ok) assert.match(gif.error, /PNG, JPEG/);
});

test('imageEdit: decodeImagePayload enforces the byte ceiling before decoding', () => {
  const oversized = Buffer.concat([PNG, Buffer.alloc(MAX_INPUT_BYTES)]);
  const result = decodeImagePayload(oversized.toString('base64'));
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /melebihi batas/);
});

test('imageEdit: isImageModelName accepts image families and rejects text models', () => {
  assert.equal(isImageModelName('gemini-3.1-flash-image'), true);
  assert.equal(isImageModelName('nano-banana-pro'), true);
  assert.equal(isImageModelName('imagen-4.0-generate'), true);
  assert.equal(isImageModelName('gemini-3.7-flash'), false);
  assert.equal(isImageModelName('gemini-3.5-transcribe'), false);
  assert.equal(isImageModelName(''), false);
  assert.equal(isImageModelName('bad model name'), false);
  assert.equal(isImageModelName(undefined), false);
});

test('imageEdit: pickImageModelCandidates drops a stale text preference', () => {
  const picked = pickImageModelCandidates(
    'gemini-3.7-flash',
    ['gemini-3.1-flash-image'],
    ['nano-banana-pro']
  );
  assert.deepEqual(picked, ['gemini-3.1-flash-image', 'nano-banana-pro']);
});

test('imageEdit: pickImageModelCandidates de-duplicates and caps the list', () => {
  const picked = pickImageModelCandidates(
    'nano-banana-pro',
    ['nano-banana-pro', 'nano-banana', 'gemini-3.1-flash-image', 'imagen-4', 'imagen-3', 'imagen-2'],
    ['nano-banana-pro']
  );
  assert.equal(picked[0], 'nano-banana-pro');
  assert.equal(picked.length, MAX_MODEL_CANDIDATES);
  assert.equal(new Set(picked).size, picked.length);
});

test('imageEdit: pickImageModelCandidates falls back when nothing else is listed', () => {
  const picked = pickImageModelCandidates('', [], ['imagen-4.0-generate']);
  assert.deepEqual(picked, ['imagen-4.0-generate']);
});

test('imageEdit: the seeded image models survive selection intact', () => {
  // Two things this guards, both of which were silently broken before: a name
  // in the seed that the image filter would reject (so the fallback list could
  // never be used at all), and the Imagen entry being cut off by the candidate
  // cap (so the dedicated upscaler was never a candidate).
  for (const model of ALLOWED_GEMINI_IMAGE_MODELS) {
    assert.equal(isImageModelName(model), true, `${model} harus lolos filter model gambar`);
  }

  const seeded = pickImageModelCandidates('', [], ALLOWED_GEMINI_IMAGE_MODELS);
  assert.equal(seeded.length, ALLOWED_GEMINI_IMAGE_MODELS.length);
  for (const model of ALLOWED_GEMINI_IMAGE_MODELS) {
    assert.ok(seeded.includes(model), `${model} hilang dari daftar kandidat`);
  }
  assert.ok(
    seeded.some((model) => /imagen/i.test(model)),
    'model Imagen harus bertahan agar upscaler khusus bisa dipakai'
  );
  // The newest model is the one that was asked for, so it is tried first.
  assert.equal(seeded[0], 'nano-banana-2.0');
  assert.ok(seeded.length <= MAX_MODEL_CANDIDATES);
});

test('imageEdit: buildImageEditRequest asks for an image, not prose', () => {
  const request: any = buildImageEditRequest({
    model: 'gemini-3.1-flash-image',
    prompt: 'buat lebih cerah',
    input: { mimeType: 'image/png', base64: PNG.toString('base64'), bytes: PNG.length },
    aspectRatio: '9:16',
    imageSize: '2K',
  });

  assert.equal(request.model, 'gemini-3.1-flash-image');
  // Left at defaults the model returns a description of the edit instead of the
  // edited picture; IMAGE must be explicit.
  assert.deepEqual(request.config.responseModalities, ['TEXT', 'IMAGE']);
  assert.equal(request.config.imageConfig.imageSize, '2K');
  assert.equal(request.config.imageConfig.aspectRatio, '9:16');

  const parts = request.contents[0].parts;
  assert.equal(parts.length, 2);
  assert.equal(parts[0].inlineData.mimeType, 'image/png');
  assert.equal(parts[1].text, 'buat lebih cerah');
});

test('imageEdit: buildImageEditRequest adds the mask as a second image part', () => {
  const request: any = buildImageEditRequest({
    model: 'gemini-3.1-flash-image',
    prompt: 'hapus',
    input: { mimeType: 'image/jpeg', base64: JPEG.toString('base64'), bytes: JPEG.length },
    mask: { mimeType: 'image/png', base64: PNG.toString('base64'), bytes: PNG.length },
  });

  const parts = request.contents[0].parts;
  assert.equal(parts.length, 3);
  assert.equal(parts[1].inlineData.mimeType, 'image/png');
  // No ratio requested means the model keeps the source framing.
  assert.equal('aspectRatio' in request.config.imageConfig, false);
});

test('imageEdit: extractGeneratedImages finds an image that follows a text part', () => {
  // The regression this guards: reading only parts[0] reports "no image" on a
  // perfectly successful call, because the model narrates first.
  const response = {
    candidates: [
      {
        content: {
          parts: [
            { text: 'Berikut hasil editnya.' },
            { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
          ],
        },
      },
    ],
  };

  const { images, note } = extractGeneratedImages(response);
  assert.equal(images.length, 1);
  assert.equal(images[0].base64, 'AAAA');
  assert.equal(images[0].mimeType, 'image/png');
  assert.equal(note, 'Berikut hasil editnya.');
});

test('imageEdit: extractGeneratedImages reads the Imagen-style result and de-duplicates', () => {
  const response = {
    candidates: [
      { content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'SAME' } }] } },
      { content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'SAME' } }] } },
    ],
    generatedImages: [
      { image: { imageBytes: 'OTHER', mimeType: 'image/jpeg' } },
      { image: { imageBytes: '', mimeType: 'image/png' } },
    ],
  };

  const { images } = extractGeneratedImages(response);
  assert.deepEqual(
    images.map((i) => i.base64),
    ['SAME', 'OTHER']
  );
  assert.equal(images[1].mimeType, 'image/jpeg');
});

test('imageEdit: extractGeneratedImages tolerates an empty or malformed response', () => {
  assert.deepEqual(extractGeneratedImages(null), { images: [], note: '' });
  assert.deepEqual(extractGeneratedImages({ candidates: [{}] }), { images: [], note: '' });
  assert.deepEqual(extractGeneratedImages({ candidates: 'nope' }), { images: [], note: '' });
});

test('imageEdit: estimateImageJobTokens scales with output size and count', () => {
  const small = estimateImageJobTokens('generatif', { imageSize: '1K' });
  const large = estimateImageJobTokens('generatif', { imageSize: '4K' });
  assert.ok(large > small, 'a 4K result must cost more than a 1K one');

  const one = estimateImageJobTokens('generatif', { imageCount: 1 });
  const three = estimateImageJobTokens('generatif', { imageCount: 3 });
  assert.equal(three, one * 3);

  // Enhance never asks the model for new content, so it is the cheapest edit.
  assert.ok(estimateImageJobTokens('enhance') < estimateImageJobTokens('background'));
});

test('imageEdit: normalizers clamp to the supported values', () => {
  assert.equal(normalizeAspectRatio('asli'), '');
  assert.equal(normalizeAspectRatio('16:9'), '16:9');
  assert.equal(normalizeAspectRatio('16:10'), '');
  assert.equal(normalizeImageSize('4k'), '4K');
  assert.equal(normalizeImageSize('8K'), '1K');
  assert.equal(normalizeUpscaleFactor('x4'), 'x4');
  assert.equal(normalizeUpscaleFactor('x99'), 'x2');
  assert.equal(normalizePrompt('  halo\u0000 dunia  '), 'halo  dunia');
  assert.equal(normalizePrompt('x'.repeat(5000)).length, 1200);
});

test('imageEdit: buildEditInstruction keeps the guard clause in every mode', () => {
  for (const mode of ['generatif', 'hapus-objek', 'background', 'enhance'] as const) {
    const text = buildEditInstruction(mode, 'instruksi saya');
    assert.match(text, /Pertahankan identitas dan fitur wajah/);
  }

  assert.match(buildEditInstruction('hapus-objek', ''), /mask/i);
  assert.match(buildEditInstruction('generatif', 'tambah topi'), /tambah topi/);
  assert.match(buildEditInstruction('background', 'pantai'), /pantai/);
});

test('imageEdit: asset names carry the right extension and mode label', () => {
  const name = buildPhotoAssetName('enhance', 'image/png', new Date('2026-12-03T04:05:00Z'));
  assert.match(name, /^Perbaikan Kualitas /);
  assert.match(name, /\.png$/);
  assert.equal(imageExtensionFor('image/webp'), '.webp');
  assert.equal(imageExtensionFor('image/jpeg'), '.jpg');
});

test('imageEdit: the picker offers the live list with the seed appended', () => {
  // The regression this guards: the seed used to be consulted only when the
  // live call failed, so a model named in the seed was invisible on every key
  // that could list models — and a job can only use what the picker offers.
  const { models, live } = mergeImageModels(
    ['nano-banana-pro', 'gemini-3.1-flash-image'],
    ['nano-banana-2.0', 'nano-banana-pro', 'imagen-4.0-generate-001']
  );
  assert.deepEqual(models, [
    'nano-banana-pro',
    'gemini-3.1-flash-image',
    'nano-banana-2.0',
    'imagen-4.0-generate-001',
  ]);
  // `live` is what the key itself listed, so the UI can label the extras.
  assert.deepEqual(live, ['nano-banana-pro', 'gemini-3.1-flash-image']);
});

test('imageEdit: merging drops junk and never duplicates', () => {
  const { models, live } = mergeImageModels(
    ['nano-banana-pro', 'nano-banana-pro', 'gemini-3.7-flash', ''],
    ['nano-banana-pro', 'imagen-4', 'bukan model gambar']
  );
  assert.deepEqual(models, ['nano-banana-pro', 'imagen-4']);
  assert.deepEqual(live, ['nano-banana-pro']);
  // No live list at all still yields the seed.
  assert.deepEqual(mergeImageModels(null, ['nano-banana-2.0']).models, ['nano-banana-2.0']);
  assert.deepEqual(mergeImageModels(null, ['nano-banana-2.0']).live, []);
});

test('imageEdit: an unusable requested model is an error, not a substitution', () => {
  // Silently swapping it would run the job on a different model than the one on
  // screen, which reads as the app ignoring the choice.
  const rejected = checkModelPreference('gemini-3.7-flash');
  assert.match(rejected.error ?? '', /bukan model gambar/);
  assert.equal(rejected.model, 'gemini-3.7-flash');

  assert.equal(checkModelPreference('nano-banana-2.0').error, undefined);
  // No preference is not an error: the server picks from the list itself.
  assert.deepEqual(checkModelPreference(''), { model: '' });
  assert.equal(checkModelPreference(undefined).error, undefined);
  assert.equal(checkModelPreference('   ').model, '');
});

test('imageEdit: pickImageModelCandidates places an explicit preference first', () => {
  const picked = pickImageModelCandidates(
    'nano-banana-2.0',
    ['nano-banana-pro', 'imagen-4'],
    ['nano-banana']
  );
  assert.equal(picked[0], 'nano-banana-2.0');
});
