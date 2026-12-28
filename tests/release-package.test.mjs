import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MakerWorldTools } from '../src/tools.mjs';

const draftUrl = 'https://makerworld.com/en/my/models/drafts/999/edit';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=', 'base64');
const writeJson = (file, value) => writeFile(file, JSON.stringify(value, null, 2));

// Isolated synthetic contract demo. Its tiny image, STL text and ZIP-header
// placeholder are not printable release assets and never reach MakerWorld.
async function demo(t, execute) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'makerworld-release-demo-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pkg = join(root, 'Demo_Upload');
  const text = join(pkg, 'text');
  await Promise.all(['Images', 'stl3mf', 'text'].map(name => mkdir(join(pkg, name), { recursive: true })));
  const manifestPath = join(text, 'Submission manifest.json');
  const uploadPlanPath = join(text, 'Upload plan.json');
  const designContextPath = join(text, 'Design context.json');
  const handoffPath = join(text, 'Release handoff.json');
  const modelFile = join(pkg, 'stl3mf', 'Demo.stl');
  const imageFile = join(pkg, 'Images', 'Demo.png');
  const plan = {
    model: { title: 'Demo case', category: 'Organizers', tags: ['demo'], description: 'Prepared demo description.' },
    profile: { title: 'Complete demo parts', description: 'Prepared demo settings.', file: '../stl3mf/Demo.3mf' },
    images: [{ slot: 'real_life', files: ['../Images/Demo.png'] }, { slot: 'print_profile', files: ['../Images/Demo.png'] }],
  };
  const manifest = {
    model: { name: plan.model.title, description_file: 'model_titleDescription.txt', classification:'Original' },
    print_profiles: [{ name: plan.profile.title, file: plan.profile.file, description_file: 'print_profile_titleDescription.txt', parts: [{ name: 'Demo', quantity: 1, stl: '../stl3mf/Demo.stl' }] }],
    community: { post_file: 'community_post.txt' },
    source_photos: [{ path: '../Images/Demo.png' }],
    image_inventory_file: 'Image inventory.json',
    print_verification_file: 'Print verification.json',
    evidence_audit_file: 'Photo evidence audit.md',
  };
  await Promise.all([
    writeJson(manifestPath, manifest), writeJson(uploadPlanPath, plan),
    writeJson(designContextPath, { id: 'demo-design-context', version: 3, style: { accent: 'teal' } }),
    writeFile(imageFile, png), writeFile(modelFile, 'solid synthetic-demo\nendsolid synthetic-demo\n'),
    writeFile(join(pkg, 'stl3mf', 'Demo.3mf'), Buffer.from('PK\u0003\u0004SYNTHETIC-NOT-A-PRINTABLE-3MF')),
    ...['model_titleDescription.txt', 'print_profile_titleDescription.txt', 'community_post.txt', 'Submission sheet.md', 'Photo evidence audit.md'].map(name => writeFile(join(text, name), `Synthetic demo only: ${name}\n`)),
    writeJson(join(text, 'Image inventory.json'), { synthetic: true }),
    writeJson(join(text, 'Print verification.json'), { synthetic: true, printable: false }),
  ]);
  const calls = [];
  let adapterCreations = 0;
  const service = new MakerWorldTools({
    runValidator: async () => ({ok:true, code:'OFFLINE_CHECKS_PASSED'}),
    workspaceRoot: root, journalPath: join(root, 'receipts.json'),
    adapterFactory: () => {
      adapterCreations++;
      return {
        async execute(request) {
          calls.push(request);
          return { result: execute ? await execute(request) : { ok: true, persisted: true, saved: true, published: false, draftUrl } };
        },
        async close() {}, async connect() {},
        status() { return { serverConnected: false, browserSessionVerified: false }; },
      };
    },
  });
  t.after(() => service.close());
  const create = () => service.call('createReleaseHandoff', { manifestPath, uploadPlanPath, designContextPath });
  return { root, text, pkg, manifestPath, uploadPlanPath, designContextPath, handoffPath, modelFile, imageFile, plan, manifest, service, calls, create, adapterCreations: () => adapterCreations };
}

test('missing prepared outputs return a preparation task without starting preparation or Chrome', async t => {
  const f = await demo(t);
  for (const [name, args] of [['inspectRelease', { handoffPath: f.handoffPath }], ['uploadRelease', { handoffPath: f.handoffPath, draftUrl }]]) {
    const result = await f.service.call(name, args);
    assert.equal(result.code, 'RELEASE_PREPARATION_REQUIRED');
    assert.match(result.nextStep, /Prepare missing outputs/);
    assert.equal(result.preparationStarted, false);
    assert.match(result.skillPath, /makerworld-release[\\/]SKILL\.md$/);
  }
  assert.equal(f.adapterCreations(), 0);
  assert.equal(f.calls.length, 0);
});

test('one-time demo handoff carries saved context and fingerprints declared support files', async t => {
  const f = await demo(t);
  const created = await f.create();
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(created.uploaded, false);
  const handoff = JSON.parse(await readFile(f.handoffPath, 'utf8'));
  for (const name of ['Design context.json', 'Upload plan.json', 'Submission manifest.json', 'model_titleDescription.txt', 'print_profile_titleDescription.txt', 'community_post.txt', 'Submission sheet.md', '../stl3mf/Demo.stl', 'Print verification.json', 'Image inventory.json']) {
    assert.ok(handoff.files.some(file => file.path === name), `Fingerprint missing: ${name}`);
  }
  const result = await f.service.call('inspectRelease', { handoffPath: f.handoffPath });
  assert.equal(result.code, 'RELEASE_PREPARED');
  assert.equal(result.mode, 'draft');
  assert.equal(result.modelReviewRepeated, false);
  assert.deepEqual(result.designContext, { id: 'demo-design-context', version: 3, snapshot: 'Design context.json' });
  assert.equal(result.designContextData.style.accent, 'teal');
  assert.deepEqual(result.upload.model, f.plan.model);
  assert.equal(result.upload.profile.file, join(f.pkg, 'stl3mf', 'Demo.3mf'));
  assert.equal(f.adapterCreations(), 0);
});

test('changed raw model blocks transfer until preparation is confirmed', async t => {
  const f = await demo(t);
  assert.equal((await f.create()).ok, true);
  await writeFile(f.modelFile, 'changed synthetic geometry');
  const result = await f.service.call('uploadRelease', { handoffPath: f.handoffPath, draftUrl });
  assert.equal(result.code, 'RELEASE_PREPARATION_REQUIRED');
  assert.match(result.reason, /Changed prepared file/);
  assert.equal(result.preparationStarted, false);
  assert.equal(f.adapterCreations(), 0);
});

test('manually omitted canonical description fingerprint invalidates the handoff', async t => {
  const f = await demo(t);
  await f.create();
  const handoff = JSON.parse(await readFile(f.handoffPath, 'utf8'));
  handoff.files = handoff.files.filter(file => file.path !== 'model_titleDescription.txt');
  await writeJson(f.handoffPath, handoff);
  const result = await f.service.call('inspectRelease', { handoffPath: f.handoffPath });
  assert.equal(result.code, 'RELEASE_PREPARATION_REQUIRED');
  assert.equal(f.adapterCreations(), 0);
});

test('new upload creates one draft and reuses its URL and initial attachments on retry', async t => {
  const f = await demo(t);
  await f.create();
  const args = { handoffPath: f.handoffPath };
  const first = await f.service.call('uploadRelease', args);
  assert.equal(first.code, 'RELEASE_DRAFT_SAVED', JSON.stringify(first));
  assert.equal(first.draftUrl, draftUrl);
  assert.deepEqual(f.calls[0].args.rawFiles, [f.modelFile]);
  assert.equal(f.calls[0].operation, 'createDraft');
  assert.ok(!f.calls.some(call => call.operation === 'uploadPrintProfile'));
  await f.service.call('uploadRelease', args);
  assert.equal(f.calls.filter(call => call.operation === 'createDraft').length, 1);
});

test('an uncertain new draft cannot be blindly created twice', async t => {
  const f = await demo(t, () => ({ok:false,code:'SAVE_NOT_VERIFIED'}));
  await f.create();
  const args = { handoffPath: f.handoffPath };
  for (let i=0;i<2;i++) assert.equal((await f.service.call('uploadRelease',args)).code,'DRAFT_CREATION_UNCERTAIN');
  assert.equal(f.calls.length,1);
});

test('prepared transfer defaults to verified draft and repeated invocation reuses receipts', async t => {
  const f = await demo(t);
  await f.create();
  const args = { handoffPath: f.handoffPath, draftUrl };
  const result = await f.service.call('uploadRelease', args);
  assert.equal(result.code, 'RELEASE_DRAFT_SAVED', JSON.stringify(result));
  assert.equal(result.mode, 'draft');
  assert.equal(result.persisted, true);
  assert.equal(result.published, false);
  assert.equal(result.modelReviewRepeated, false);
  assert.equal(result.designContext.id, 'demo-design-context');
  assert.deepEqual(f.calls.map(call => call.operation), [
    'fillModelInfo', 'saveDraft', 'uploadImage', 'uploadPrintProfile', 'fillPrintProfile', 'saveDraft', 'uploadImage', 'saveDraft',
  ]);
  assert.deepEqual(f.calls[0].args, { ...f.plan.model, draftUrl });
  assert.ok(f.calls.every(call => !/publish|agreement|enroll|review|inspectMesh/i.test(call.operation)));
  const before = f.calls.length;
  const repeated = await f.service.call('uploadRelease', args);
  assert.equal(repeated.code, 'RELEASE_DRAFT_SAVED');
  assert.equal(repeated.receiptOnly, true);
  assert.equal(f.calls.length, before);
});

test('uncertain upload stops the sequence and blocks a blind resume', async t => {
  const f = await demo(t, request => request.operation === 'uploadImage'
    ? { ok: false, code: 'SAVE_NOT_VERIFIED', inspectionRequired: true }
    : { ok: true, persisted: true, draftUrl });
  await f.create();
  const args = { handoffPath: f.handoffPath, draftUrl };
  const first = await f.service.call('uploadRelease', args);
  assert.equal(first.code, 'RELEASE_UPLOAD_STOPPED');
  assert.equal(first.step, 'real_life');
  assert.equal(first.result.code, 'SAVE_NOT_VERIFIED');
  assert.deepEqual(f.calls.map(call => call.operation), ['fillModelInfo', 'saveDraft', 'uploadImage']);
  const before = f.calls.length;
  const resumed = await f.service.call('uploadRelease', args);
  assert.equal(resumed.code, 'RELEASE_UPLOAD_STOPPED');
  assert.equal(resumed.result.code, 'UPLOAD_STATE_UNCERTAIN');
  assert.equal(f.calls.length, before);
});

test('unverified text persistence leaves an uncertain checkpoint', async t => {
  const f = await demo(t, () => ({ ok: true, persisted: false }));
  await f.create();
  const args = { handoffPath: f.handoffPath, draftUrl };
  const first = await f.service.call('uploadRelease', args);
  assert.equal(first.code, 'RELEASE_UPLOAD_STOPPED');
  assert.equal(first.result.code, 'SAVE_NOT_VERIFIED');
  const before = f.calls.length;
  const resumed = await f.service.call('uploadRelease', args);
  assert.equal(resumed.code, 'UPLOAD_STATE_UNCERTAIN');
  assert.equal(f.calls.length, before);
});

test('package-relative paths cannot escape to another workspace file', async t => {
  const f = await demo(t);
  await writeFile(join(f.root, 'outside.png'), png);
  f.plan.images[0].files = ['../../outside.png'];
  await writeJson(f.uploadPlanPath, f.plan);
  const result = await f.create();
  assert.equal(result.code, 'OUTSIDE_PACKAGE');
  assert.equal(f.adapterCreations(), 0);
});

test('publishing and extra mode flags are not accepted by the draft upload contract', async t => {
  const f = await demo(t);
  await f.create();
  const result = await f.service.call('uploadRelease', { handoffPath: f.handoffPath, draftUrl, publish: true });
  assert.equal(result.code, 'INVALID_ARGUMENTS');
  assert.equal((await f.service.call('publish', { draftUrl })).code, 'UNKNOWN_TOOL');
  assert.equal(f.adapterCreations(), 0);
});

test('regenerating a changed handoff cannot bypass uncertain draft receipts', async t => {
  const f = await demo(t, request => request.operation === 'uploadImage'
    ? { ok: false, code: 'SAVE_NOT_VERIFIED' }
    : { ok: true, persisted: true, draftUrl });
  await f.create();
  const args = { handoffPath: f.handoffPath, draftUrl };
  assert.equal((await f.service.call('uploadRelease', args)).code, 'RELEASE_UPLOAD_STOPPED');
  const before = f.calls.length;
  await writeFile(f.modelFile, 'revised synthetic demo geometry');
  assert.equal((await f.create()).ok, true);
  assert.equal((await f.service.call('inspectRelease', { handoffPath: f.handoffPath })).ok, true);
  const result = await f.service.call('uploadRelease', args);
  assert.equal(result.code, 'RELEASE_DRAFT_CONFLICT');
  assert.equal(result.inspectionRequired, true);
  assert.equal(f.calls.length, before);
});

test('trailing-slash draft URL alias cannot bypass receipts for the same draft', async t => {
  const f = await demo(t, request => request.operation === 'uploadImage'
    ? { ok: false, code: 'SAVE_NOT_VERIFIED' }
    : { ok: true, persisted: true, draftUrl });
  await f.create();
  assert.equal((await f.service.call('uploadRelease', { handoffPath: f.handoffPath, draftUrl })).code, 'RELEASE_UPLOAD_STOPPED');
  const before = f.calls.length;
  await writeFile(f.modelFile, 'revised synthetic geometry for alias test');
  await f.create();
  const result = await f.service.call('uploadRelease', { handoffPath: f.handoffPath, draftUrl: draftUrl + '/' });
  assert.equal(result.code, 'RELEASE_DRAFT_CONFLICT');
  assert.equal(f.calls.length, before);
});

test('invalid prepared images are rejected before any browser fields change', async t => {
  const f = await demo(t);
  await writeFile(f.imageFile, 'not an image');
  assert.equal((await f.create()).ok, true);
  const result = await f.service.call('uploadRelease', { handoffPath: f.handoffPath, draftUrl });
  assert.equal(result.code, 'RELEASE_PREPARATION_REQUIRED');
  assert.equal(f.adapterCreations(), 0);
  assert.equal(f.calls.length, 0);
});

test('invalid prepared 3MF is rejected before any browser fields change', async t => {
  const f = await demo(t);
  await writeFile(join(f.pkg, 'stl3mf', 'Demo.3mf'), 'not a 3mf');
  assert.equal((await f.create()).ok, true);
  const result = await f.service.call('uploadRelease', { handoffPath: f.handoffPath, draftUrl });
  assert.equal(result.code, 'RELEASE_PREPARATION_REQUIRED');
  assert.match(result.reason, /ZIP-based/);
  assert.equal(f.adapterCreations(), 0);
});

test('wrong prepared cover ratio is rejected before any browser fields change', async t => {
  const f = await demo(t);
  f.plan.images.push({ slot: 'web_cover', files: ['../Images/Demo.png'] });
  await writeJson(f.uploadPlanPath, f.plan);
  assert.equal((await f.create()).ok, true);
  const result = await f.service.call('uploadRelease', { handoffPath: f.handoffPath, draftUrl });
  assert.equal(result.code, 'RELEASE_PREPARATION_REQUIRED');
  assert.match(result.reason, /aspect ratio/);
  assert.equal(f.adapterCreations(), 0);
});

test('files changed during a browser step stop transfer before further uploads', async t => {
  let f;
  f = await demo(t, async request => {
    if (request.operation === 'fillModelInfo') await writeFile(f.modelFile, 'changed while uploading');
    return { ok: true, persisted: true, draftUrl };
  });
  await f.create();
  const result = await f.service.call('uploadRelease', { handoffPath: f.handoffPath, draftUrl });
  assert.equal(result.code, 'RELEASE_CHANGED_DURING_UPLOAD');
  assert.equal(result.step, 'real_life');
  assert.equal(result.inspectionRequired, true);
  assert.deepEqual(f.calls.map(call => call.operation), ['fillModelInfo', 'saveDraft']);
});

async function productionDemo(t, submit) {
  const f = await demo(t, request => request.operation === 'submitRelease'
    ? submit(request) : {ok:true, persisted:true, draftUrl});
  await writeJson(f.designContextPath, {id:'demo-design-context',version:3,account:{handle:'fixture-owner'}});
  Object.assign(f.manifest.model, {license:'Standard Digital File License', visibility:'Public', exclusive_program:false});
  f.plan.publication = {license:f.manifest.model.license, exclusive:false, profileGuidelinesReviewed:true};
  f.plan.model.communityPost = f.manifest.community.inline_text = 'A little more space on the bench!';
  await writeJson(f.manifestPath, f.manifest);
  await writeJson(f.uploadPlanPath, f.plan);
  assert.equal((await f.create()).ok,true);
  return f;
}

test('production requires explicit authorization, readiness and a separately verified draft', async t => {
  const f = await productionDemo(t, () => ({ok:true, code:'MODEL_PUBLISHED',url:'https://makerworld.com/en/models/123-demo'}));
  const args = {handoffPath:f.handoffPath, authorizePublication:true};
  assert.equal((await f.service.call('publishRelease',{handoffPath:f.handoffPath})).code,'INVALID_ARGUMENTS');
  f.service.runValidator = async () => ({ok:false,code:'SUBMISSION_INCOMPLETE'});
  assert.equal((await f.service.call('publishRelease',args)).code,'SUBMISSION_INCOMPLETE');
  assert.equal(f.calls.length,0);
  f.service.runValidator = async () => ({ok:true});
  const result = await f.service.call('publishRelease',args);
  assert.equal(result.published,true, JSON.stringify(result));
  assert.deepEqual(f.calls.slice(-3).map(c=>c.operation),['configureRelease','verifyRelease','submitRelease']);
  assert.equal(f.calls.at(-2).args.fresh,true);
  assert.equal(f.calls.find(c=>c.operation==='fillModelInfo').args.communityPost,f.plan.model.communityPost);
  assert.equal((await f.service.call('publishRelease',args)).replayed,true);
  assert.equal(f.calls.filter(c=>c.operation==='submitRelease').length,1);
});

test('production retries cannot duplicate an uncertain submission', async t => {
  const f = await productionDemo(t, () => { throw new Error('lost connection'); });
  const args = {handoffPath:f.handoffPath,authorizePublication:true};
  for (const attempt of [1,2]) assert.equal((await f.service.call('publishRelease',args)).code,'PUBLICATION_UNCERTAIN',String(attempt));
  assert.equal(f.calls.filter(c=>c.operation==='submitRelease').length,1);
});

test('a review acknowledgement is distinct from a public listing', async t => {
  const f = await productionDemo(t, () => ({ok:true,code:'SUBMITTED_FOR_REVIEW',url:draftUrl}));
  const result = await f.service.call('publishRelease',{handoffPath:f.handoffPath,authorizePublication:true});
  assert.equal(result.code,'SUBMITTED_FOR_REVIEW');
  assert.equal(result.published,false);
});

test('production requires an owner handle before any browser action', async t => {
  const f = await productionDemo(t, () => { throw new Error('unexpected submit'); });
  await writeJson(f.designContextPath, {id:'demo-design-context',version:3,account:{handle:null}});
  assert.equal((await f.create()).ok,true);
  const result = await f.service.call('publishRelease',{handoffPath:f.handoffPath,authorizePublication:true});
  assert.equal(result.code,'OWNER_HANDLE_REQUIRED');
  assert.equal(f.calls.length,0);
});
