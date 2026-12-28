import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MakerWorldTools } from '../src/tools.mjs';

const draftUrl = 'https://makerworld.com/en/my/models/drafts/999/edit';
// Valid 1x1 PNG. No browser/network is involved in these backend tests.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=', 'base64');
async function fixture(t, result = { ok: true, code: 'IMAGE_UPLOADED' }) {
  const root = await mkdtemp(join(tmpdir(), 'makerworld-tools-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let calls = 0;
  const file = join(root, 'image.png');
  await writeFile(file, png);
  const journalPath = join(root, 'journal.json');
  const service = new MakerWorldTools({ workspaceRoot: root, journalPath, adapterFactory: () => ({
    async execute() { calls++; if (result instanceof Error) throw result; return { result }; },
    async connect() {}, status() { return { serverConnected: false, browserSessionVerified: false }; }, async close() {}
  }) });
  t.after(() => service.close());
  return { service, file, root, journalPath, calls: () => calls };
}
test('completed upload key replays receipt and never uploads twice', async t => {
  const f = await fixture(t);
  const args = { draftUrl, slot: 'real_life', files: [f.file], idempotencyKey: 'photo-1' };
  assert.equal((await f.service.call('uploadImage', args)).ok, true);
  assert.equal((await f.service.call('uploadImage', args)).replayed, true);
  assert.equal(f.calls(), 1);
});
test('changed bytes invalidate a previous idempotency key', async t => {
  const f = await fixture(t);
  const args = { draftUrl, slot: 'real_life', files: [f.file], idempotencyKey: 'photo-1' };
  await f.service.call('uploadImage', args);
  await writeFile(f.file, Buffer.concat([png, Buffer.from('changed')]));
  assert.equal((await f.service.call('uploadImage', args)).code, 'IDEMPOTENCY_CONFLICT');
  assert.equal(f.calls(), 1);
});
test('uncertain upload cannot silently retry', async t => {
  const f = await fixture(t, new Error('Connection interrupted after upload'));
  const args = { draftUrl, slot: 'real_life', files: [f.file], idempotencyKey: 'photo-1' };
  assert.equal((await f.service.call('uploadImage', args)).ok, false);
  assert.equal((await f.service.call('uploadImage', args)).code, 'UPLOAD_STATE_UNCERTAIN');
  assert.equal(f.calls(), 1);
});
test('file outside selected workspace is blocked before browser use', async t => {
  const f = await fixture(t);
  const outside = await mkdtemp(join(tmpdir(), 'makerworld-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const file = join(outside, 'photo.png'); await writeFile(file, png);
  assert.equal((await f.service.call('uploadImage', { draftUrl, slot: 'real_life', files: [file], idempotencyKey: 'out' })).code, 'OUTSIDE_WORKSPACE');
  assert.equal(f.calls(), 0);
});
test('cover wrong aspect ratio is rejected before browser use', async t => {
  const f = await fixture(t);
  assert.equal((await f.service.call('uploadImage', { draftUrl, slot: 'web_cover', files: [f.file], idempotencyKey: 'cover' })).code, 'INVALID_COVER_RATIO');
  assert.equal(f.calls(), 0);
});
test('duplicate batch contents are blocked', async t => {
  const f = await fixture(t);
  const file = join(f.root, 'copy.png'); await writeFile(file, png);
  assert.equal((await f.service.call('uploadImage', { draftUrl, slot: 'real_life', files: [f.file, file], idempotencyKey: 'batch' })).code, 'DUPLICATE_INPUT');
  assert.equal(f.calls(), 0);
});
test('cover ratio honors the JPEG displayed EXIF orientation', async t => {
  const f = await fixture(t);
  const file = join(f.root, 'rotated.jpg');
  await writeFile(file, await readFile(fileURLToPath(new URL('./fixtures/rotated-cover.jpg', import.meta.url))));
  const result = await f.service.call('uploadImage', { draftUrl, slot: 'web_cover', files: [file], idempotencyKey: 'rotated-cover' });
  assert.equal(result.code, 'INVALID_COVER_RATIO');
  assert.equal(f.calls(), 0);
});
test('tool schema rejects arbitrary code and non-MakerWorld destinations', async t => {
  const f = await fixture(t);
  assert.equal((await f.service.call('inspectDraft', { draftUrl: 'https://example.com', code: 'steal()' })).code, 'INVALID_ARGUMENTS');
  assert.equal((await f.service.call('publish', { draftUrl })).code, 'UNKNOWN_TOOL');
  assert.equal(f.calls(), 0);
});
test('title limits count browser UTF-16 units', async t => {
  const f = await fixture(t);
  assert.equal((await f.service.call('fillModelInfo', { draftUrl, title: 'x'.repeat(49) + '😀' })).code, 'INVALID_ARGUMENTS');
});
test('validator is called as a function and returns its structured report', async t => {
  const f = await fixture(t);
  const manifest = join(f.root, 'manifest.json'); await writeFile(manifest, '{}');
  f.service.runValidator = async (file, ready) => ({ ok: true, file, ready, report: { errors: 0 } });
  const result = await f.service.call('validateSubmission', { manifestPath: manifest, ready: true });
  assert.equal(result.ready, true); assert.equal(result.report.errors, 0); assert.equal(f.calls(), 0);
});
test('corrupt receipt store blocks uploading', async t => {
  const f = await fixture(t); await writeFile(f.journalPath, '{broken');
  assert.equal((await f.service.call('uploadImage', { draftUrl, slot: 'real_life', files: [f.file], idempotencyKey: 'photo-1' })).code, 'RECEIPT_STORE_INVALID');
  assert.equal(f.calls(), 0);
});
