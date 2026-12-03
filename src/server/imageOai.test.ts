import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpenAiImageEditForm,
  imageEditUnsupportedMessage,
  isImageEditUnsupported,
  looksLikeImageModel,
  openAiImageSize,
  parseOpenAiImageResponse,
} from './imageOai.ts';

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

test('imageOai: size follows the frame ratio, not a fixed square', () => {
  // A square-only size would silently throw the user's crop away.
  assert.equal(
    openAiImageSize({ imageSize: '1K', longEdge: 1024, aspectRatio: 1 }),
    '1024x1024'
  );
  assert.equal(
    openAiImageSize({ imageSize: '1K', longEdge: 1024, aspectRatio: 9 / 16 }),
    '576x1024'
  );
  assert.equal(
    openAiImageSize({ imageSize: '2K', longEdge: 2048, aspectRatio: 16 / 9 }),
    '2048x1152'
  );
});

test('imageOai: dimensions are rounded to a multiple of 64 and bounded', () => {
  const wide = openAiImageSize({ imageSize: '1K', longEdge: 1024, aspectRatio: 4 / 5 });
  const [width, height] = wide.split('x').map(Number);
  assert.equal(width % 64, 0);
  assert.equal(height % 64, 0);

  // A very long panorama collapses to the floor rather than to 0.
  const panorama = openAiImageSize({ imageSize: '1K', longEdge: 1024, aspectRatio: 21 / 9 });
  assert.equal(panorama, '1024x448');

  // An unknown size keyword falls back to 1K instead of producing NaN.
  assert.equal(openAiImageSize({ imageSize: '16K', longEdge: 0, aspectRatio: 1 }), '1024x1024');
});

test('imageOai: "sesuai potongan" reuses the photo\'s own pixel size', () => {
  assert.equal(
    openAiImageSize({
      imageSize: 'asli',
      longEdge: 1024,
      aspectRatio: 1,
      sourcePixels: { width: 1500, height: 1500 },
    }),
    '1472x1472'
  );
  // Without the source dimensions it must still answer something usable.
  assert.equal(openAiImageSize({ imageSize: 'asli', longEdge: 1024, aspectRatio: 1 }), '1024x1024');
  // Absurd input is clamped to the ceiling.
  assert.equal(
    openAiImageSize({
      imageSize: 'asli',
      longEdge: 1024,
      aspectRatio: 1,
      sourcePixels: { width: 9000, height: 9000 },
    }),
    '4096x4096'
  );
});

test('imageOai: the edit form carries the documented field names', () => {
  const form = buildOpenAiImageEditForm({
    model: 'seedream-3.0',
    prompt: 'buat lebih cerah',
    image: { base64: PNG_BASE64, mimeType: 'image/png', filename: 'foto.png' },
    size: '1024x1024',
  });

  assert.equal(form.get('model'), 'seedream-3.0');
  assert.equal(form.get('prompt'), 'buat lebih cerah');
  assert.equal(form.get('size'), '1024x1024');
  assert.equal(form.get('n'), '1');
  // Asking for inline bytes avoids a follow-up fetch of a gateway URL.
  assert.equal(form.get('response_format'), 'b64_json');
  assert.ok(form.get('image') instanceof Blob);
  assert.equal(form.get('mask'), null);
});

test('imageOai: the mask is attached only when there is one', () => {
  const withMask = buildOpenAiImageEditForm({
    model: 'seedream-3.0',
    prompt: 'hapus objek',
    image: { base64: PNG_BASE64, mimeType: 'image/png', filename: 'foto.png' },
    mask: { base64: PNG_BASE64, mimeType: 'image/png', filename: 'mask.png' },
    size: '1024x1024',
  });
  assert.ok(withMask.get('mask') instanceof Blob);
});

test('imageOai: an inline base64 response is read as-is', () => {
  const result = parseOpenAiImageResponse({
    data: [{ b64_json: PNG_BASE64, revised_prompt: 'prompt yang diperbaiki' }],
  });
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].mimeType, 'image/png');
  assert.equal(result.images[0].base64, PNG_BASE64);
  assert.equal(result.urls.length, 0);
  assert.equal(result.note, 'prompt yang diperbaiki');
});

test('imageOai: a URL response is reported for a safe fetch, not fetched here', () => {
  const result = parseOpenAiImageResponse({
    data: [{ url: 'https://cdn.example.com/a.png' }, { url: 'ftp://nope/a.png' }],
  });
  assert.deepEqual(result.urls, ['https://cdn.example.com/a.png']);
  assert.equal(result.images.length, 0);
});

test('imageOai: the MIME type is sniffed when the gateway lies or omits it', () => {
  const jpeg = parseOpenAiImageResponse({ data: [{ b64_json: '/9j/4AAQSkZJRgABAQ' }] });
  assert.equal(jpeg.images[0].mimeType, 'image/jpeg');

  const declared = parseOpenAiImageResponse({
    data: [{ b64_json: 'AAAA', mime_type: 'image/webp' }],
  });
  assert.equal(declared.images[0].mimeType, 'image/webp');
});

test('imageOai: an error envelope surfaces its message instead of pretending success', () => {
  const result = parseOpenAiImageResponse({
    error: { message: 'model tidak tersedia', type: 'invalid_request_error' },
  });
  assert.equal(result.images.length, 0);
  assert.equal(result.urls.length, 0);
  assert.match(result.note, /model tidak tersedia/);

  // Prose with no `data` array must not look like a successful edit.
  assert.deepEqual(parseOpenAiImageResponse('halo').images, []);
  assert.deepEqual(parseOpenAiImageResponse(null).urls, []);
});

test('imageOai: a missing edits endpoint is reported as unsupported', () => {
  assert.equal(isImageEditUnsupported(404, {}), true);
  assert.equal(isImageEditUnsupported(405, {}), true);
  assert.equal(isImageEditUnsupported(501, {}), true);
  assert.equal(isImageEditUnsupported(400, { error: { message: 'unknown endpoint' } }), true);
  // A plain bad request is not the gateway's fault and must stay retryable.
  assert.equal(isImageEditUnsupported(400, { error: { message: 'prompt terlalu panjang' } }), false);
  assert.equal(isImageEditUnsupported(500, {}), false);

  const message = imageEditUnsupportedMessage('seedream-3.0', 404);
  assert.match(message, /images\/edits/);
  assert.match(message, /seedream-3\.0/);
});

test('imageOai: image-model detection covers the gateway naming in use', () => {
  assert.equal(looksLikeImageModel('seedream-3.0'), true);
  assert.equal(looksLikeImageModel('nano-banana-2.0'), true);
  assert.equal(looksLikeImageModel('flux-pro-1.1'), true);
  // Video and text models must not be offered as image models.
  assert.equal(looksLikeImageModel('seedance-1.0-pro'), false);
  assert.equal(looksLikeImageModel('gpt-4o-mini'), false);
});
