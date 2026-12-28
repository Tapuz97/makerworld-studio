import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { browserOperation, makeBrowserAction } from '../src/browser-actions.mjs';

const DRAFT_URL = 'https://makerworld.com/en/my/models/drafts/999/edit';
const EDITOR_NAME = 'Editor editing area: main. Press Alt+0 for help.';
let browser;
let fixtureDirectory;
let imageFiles;

before(async () => {
  fixtureDirectory = await mkdtemp(path.join(tmpdir(), 'makerworld-browser-fixture-'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ioAAAAASUVORK5CYII=', 'base64');
  imageFiles = [0, 1].map(index => path.join(fixtureDirectory, `photo-${index}.png`));
  await Promise.all(imageFiles.map(file => writeFile(file, png)));
  try {
    // No persistent context, user-data directory or real account state is used.
    browser = await chromium.launch({ channel: 'chrome', headless: true });
  } catch (error) {
    await rm(fixtureDirectory, { recursive: true, force: true });
    throw error;
  }
});

after(async () => {
  await browser?.close();
  if (fixtureDirectory) await rm(fixtureDirectory, { recursive: true, force: true });
});

function fixtureHtml(stage = 'model', options = {}) {
  const model = stage === 'model';
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Local MakerWorld fixture</title></head><body>
<label>Search<input id="search" value="search must stay unchanged"></label>
<main>
  <section aria-label="Title field">
    <h1>${model ? 'Model Name' : 'Print Profile Name'}</h1>
    <input id="title" aria-label="${model ? 'Model title' : 'Describe the main difference compared to the existing print profiles'}" value="Original title">
  </section>
  <div id="editor" contenteditable="true" role="textbox" aria-label="${EDITOR_NAME}">Original description</div>
  <label><input type="radio" name="visibility" value="Private" checked>Private</label>
  <label><input type="radio" name="visibility" value="Public">Public</label>
  ${model ? `
  <section><span id="real-count">Real life photos ( 0 / 16 )</span>
    <button type="button" data-upload="real_life">Add Photo</button>
    <input type="file" id="real_life" multiple hidden accept="image/*">
  </section>
  <section><span id="model-count">Model Pictures ( 0 / 16 )</span>
    <button type="button" data-upload="model_picture">Add Photo</button>
    <input type="file" id="model_picture" multiple hidden accept="image/*">
  </section>
  <button type="button" data-cover="web_cover">4:3 Cover</button>
  <input type="file" id="web_cover" hidden accept="image/*">
  <button type="button" data-cover="app_cover">3:4 Cover is prioritized in App</button>
  <input type="file" id="app_cover" hidden accept="image/*">
  ` : `
  <section><span id="profile-count">Print Profile Pictures ( 0 / 37 )</span>
    <button type="button" data-upload="print_profile">Add Photo</button>
    <input type="file" id="print_profile" multiple hidden accept="image/*">
  </section>
  `}
  <div id="busy"></div>
  ${options.navigation ? `<button type="button" id="navigate">${model ? 'Add Print Profile' : 'Previous'}</button>` : ''}
  <button type="button" id="save">Save to draft</button>
</main>
<script>
  const save = document.getElementById('save');
  const title = document.getElementById('title');
  const editor = document.getElementById('editor');
  const saved = JSON.parse(localStorage.getItem('fixture-saved') || 'null');
  if (saved) { title.value = saved.title; editor.textContent = saved.description; }
  const counts = Object.assign({ real_life: 0, model_picture: 0, print_profile: 0 }, saved && saved.counts);
  const covers = Object.assign({ web_cover: false, app_cover: false }, saved && saved.covers);
  const labels = {
    real_life: ['real-count', 'Real life photos', 16],
    model_picture: ['model-count', 'Model Pictures', 16],
    print_profile: ['profile-count', 'Print Profile Pictures', 37]
  };
  window.fixture = Object.assign({ uploadEvents: [], coverEvents: [], saveEvents: 0, navigationEvents: [] }, JSON.parse(localStorage.getItem('fixture-history') || 'null'));
  function recordHistory() { localStorage.setItem('fixture-history', JSON.stringify(window.fixture)); }
  function renderCount(slot) {
    const [id, label, maximum] = labels[slot];
    const element = document.getElementById(id);
    if (element) element.textContent = label + ' ( ' + counts[slot] + ' / ' + maximum + ' )';
  }
  function renderCover(slot) {
    const button = document.querySelector('[data-cover="' + slot + '"]');
    if (button) {
      const image = document.createElement('img');
      image.alt = 'cover';
      image.setAttribute('data-saved-cover', slot);
      image.src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ioAAAAASUVORK5CYII=';
      button.replaceWith(image);
    }
  }
  for (const slot of Object.keys(counts)) renderCount(slot);
  for (const slot of Object.keys(covers)) if (covers[slot]) renderCover(slot);
  function beginBusy() {
    save.disabled = true;
    document.getElementById('busy').innerHTML = '<span>uploading...</span><div role="progressbar"></div>';
  }
  function finishBusy() {
    document.getElementById('busy').replaceChildren();
    save.disabled = false;
  }
  for (const button of document.querySelectorAll('[data-upload]')) {
    const slot = button.dataset.upload;
    const input = document.getElementById(slot);
    button.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const names = Array.from(input.files, file => file.name);
      window.fixture.uploadEvents.push({ slot, names });
      recordHistory();
      beginBusy();
      counts[slot] += input.files.length;
      renderCount(slot);
      setTimeout(finishBusy, 450);
    });
  }
  for (const button of document.querySelectorAll('[data-cover]')) {
    const slot = button.dataset.cover;
    const input = document.getElementById(slot);
    button.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const dialog = document.createElement('dialog');
      dialog.setAttribute('aria-label', slot === 'web_cover' ? 'Web/App cover 4:3' : 'App cover 3:4');
      dialog.innerHTML = '<p>Local cover crop fixture</p><button type="button">Submit</button>';
      dialog.querySelector('button').addEventListener('click', () => {
        window.fixture.coverEvents.push({ slot, filename: input.files[0].name });
        recordHistory();
        covers[slot] = true;
        renderCover(slot);
        dialog.close();
        dialog.remove();
      });
      document.body.appendChild(dialog);
      dialog.showModal();
    });
  }
  save.addEventListener('click', () => {
    window.fixture.saveEvents++;
    recordHistory();
    beginBusy();
    const countsToStore = ${options.failImagePersistence ? 'saved && saved.counts || { real_life: 0, model_picture: 0, print_profile: 0 }' : 'counts'};
    localStorage.setItem('fixture-saved', JSON.stringify({ title: title.value, description: editor.innerText, counts: countsToStore, covers }));
    setTimeout(finishBusy, 700);
  });
  const navigate = document.getElementById('navigate');
  if (navigate) navigate.addEventListener('click', async () => {
    const next = ${model ? '"profile"' : '"model"'};
    window.fixture.navigationEvents.push(next);
    recordHistory();
    await window.fixtureNavigate(next);
    location.reload();
  });
</script></body></html>`;
}

async function withFixture(stage, run, options = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const attemptedRequests = [];
  let currentStage = stage;
  await context.exposeFunction('fixtureNavigate', next => { currentStage = next; });
  await context.route('**/*', async route => {
    const requestUrl = route.request().url();
    attemptedRequests.push(requestUrl);
    if (requestUrl === DRAFT_URL) {
      const document = fixtureHtml(currentStage, options);
      const body = options.redirectDraft
        ? document.replace('<head>', '<head><script>history.replaceState(null, "", "/en/my/models/drafts/998/edit")</script>')
        : document;
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
    } else {
      await route.abort('blockedbyclient');
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  try {
    if (!options.redirectDraft) await page.goto(DRAFT_URL);
    await run(page);
    assert.ok(attemptedRequests.length > 0, 'Fixture document was actually requested');
    // Every request is intercepted. No origin is contacted by the test.
  } finally {
    await context.close();
  }
}

test('inspectDraft reads actual model and profile count labels', async () => {
  await withFixture('model', async page => {
    const result = await browserOperation(page, { operation: 'inspectDraft', args: { draftUrl: DRAFT_URL } });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.code, 'DRAFT_INSPECTED');
    assert.equal(result.stage, 'model');
    assert.deepEqual(result.real_life, { current: 0, maximum: 16 });
    assert.deepEqual(result.model_picture, { current: 0, maximum: 16 });
    assert.equal(result.print_profile, null);
  });
  await withFixture('profile', async page => {
    const result = await browserOperation(page, { operation: 'inspectDraft', args: { draftUrl: DRAFT_URL } });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.stage, 'profile');
    assert.deepEqual(result.print_profile, { current: 0, maximum: 37 });
  });
});

test('real file choosers upload into distinct real-life and model-picture controls', async () => {
  await withFixture('model', async page => {
    const real = await browserOperation(page, { operation: 'uploadImage', args: { draftUrl: DRAFT_URL, slot: 'real_life', files: imageFiles } });
    assert.deepEqual(real, { ok: true, code: 'IMAGE_UPLOADED', slot: 'real_life', before: 0, after: 2, uploaded: 2, saved: true, persisted: true });
    const illustration = await browserOperation(page, { operation: 'uploadImage', args: { draftUrl: DRAFT_URL, slot: 'model_picture', files: [imageFiles[0]] } });
    assert.deepEqual(illustration, { ok: true, code: 'IMAGE_UPLOADED', slot: 'model_picture', before: 0, after: 1, uploaded: 1, saved: true, persisted: true });
    const final = await browserOperation(page, { operation: 'inspectDraft', args: { draftUrl: DRAFT_URL } });
    assert.equal(final.real_life.current, 2);
    assert.equal(final.model_picture.current, 1);
    assert.deepEqual(await page.evaluate(() => window.fixture.uploadEvents), [
      { slot: 'real_life', names: imageFiles.map(file => path.basename(file)) },
      { slot: 'model_picture', names: [path.basename(imageFiles[0])] }
    ]);
    assert.equal(await page.getByRole('button', { name: 'Save to draft', exact: true }).isEnabled(), true);
  });
});

test('fillModelInfo changes only the requested model title', async () => {
  await withFixture('model', async page => {
    const result = await browserOperation(page, { operation: 'fillModelInfo', args: { draftUrl: DRAFT_URL, title: 'Fixture desk organizer' } });
    assert.deepEqual(result, { ok: true, code: 'MODEL_FIELDS_FILLED', changed: ['title'], saved: false });
    assert.equal(await page.getByRole('textbox', { name: 'Model title', exact: true }).inputValue(), 'Fixture desk organizer');
    assert.equal(await page.getByRole('textbox', { name: 'Search', exact: true }).inputValue(), 'search must stay unchanged');
    assert.equal(await page.getByRole('textbox', { name: EDITOR_NAME, exact: true }).innerText(), 'Original description');
    assert.equal(await page.getByRole('radio', { name: 'Private', exact: true }).isChecked(), true);
    assert.deepEqual(await page.evaluate(() => window.fixture.uploadEvents), []);
    assert.equal(await page.evaluate(() => window.fixture.saveEvents), 0);
  });
});

test('wrong-stage operations return structured failures without choosing a file', async () => {
  await withFixture('profile', async page => {
    const upload = await browserOperation(page, { operation: 'uploadImage', args: { draftUrl: DRAFT_URL, slot: 'real_life', files: imageFiles } });
    assert.equal(upload.ok, false);
    assert.equal(upload.code, 'WRONG_STAGE');
    const fill = await browserOperation(page, { operation: 'fillModelInfo', args: { draftUrl: DRAFT_URL, title: 'Wrong stage must not write' } });
    assert.equal(fill.ok, false);
    assert.equal(fill.code, 'WRONG_STAGE');
    assert.equal(await page.getByRole('textbox', { name: 'Describe the main difference compared to the existing print profiles', exact: true }).inputValue(), 'Original title');
    assert.deepEqual(await page.evaluate(() => window.fixture.uploadEvents), []);
  });
});

test('unknown browser operations cannot run a mutation or enter generated allowlist code', async () => {
  assert.throws(() => makeBrowserAction('publish', { draftUrl: DRAFT_URL }), /Unsupported browser operation/);
  await withFixture('model', async page => {
    const result = await browserOperation(page, { operation: 'publish', args: { draftUrl: DRAFT_URL } });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'UNSUPPORTED_OPERATION');
    assert.equal(await page.evaluate(() => window.fixture.saveEvents), 0);
    assert.deepEqual(await page.evaluate(() => window.fixture.uploadEvents), []);
  });
});

test('saveDraft observes busy completion and verifies title and description after reload', async () => {
  await withFixture('model', async page => {
    const fill = await browserOperation(page, { operation: 'fillModelInfo', args: { draftUrl: DRAFT_URL, title: 'Persisted fixture title', description: 'A saved fixture description.' } });
    assert.equal(fill.ok, true, JSON.stringify(fill));
    const result = await browserOperation(page, { operation: 'saveDraft', args: { draftUrl: DRAFT_URL } });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.code, 'DRAFT_SAVED');
    assert.equal(result.persisted, true);
    assert.equal(result.published, false);
    assert.equal(await page.getByRole('textbox', { name: 'Model title', exact: true }).inputValue(), 'Persisted fixture title');
    assert.equal(await page.getByRole('textbox', { name: EDITOR_NAME, exact: true }).innerText(), 'A saved fixture description.');
  });
});

test('prepared covers use their own choosers and completed crop dialogs', async () => {
  await withFixture('model', async page => {
    for (const slot of ['web_cover', 'app_cover']) {
      const result = await browserOperation(page, { operation: 'uploadImage', args: { draftUrl: DRAFT_URL, slot, files: [imageFiles[0]] } });
      assert.deepEqual(result, { ok: true, code: 'IMAGE_UPLOADED', slot, uploaded: 1, saved: true, persisted: true });
    }
    assert.deepEqual(await page.evaluate(() => window.fixture.coverEvents), [
      { slot: 'web_cover', filename: path.basename(imageFiles[0]) },
      { slot: 'app_cover', filename: path.basename(imageFiles[0]) }
    ]);
    assert.deepEqual(await page.evaluate(() => window.fixture.uploadEvents), []);
    const duplicate = await browserOperation(page, { operation: 'uploadImage', args: { draftUrl: DRAFT_URL, slot: 'web_cover', files: [imageFiles[0]] } });
    assert.equal(duplicate.ok, false);
    assert.equal(duplicate.code, 'COVER_ALREADY_SET');
  });
});

test('upload reports SAVE_NOT_VERIFIED when an optimistic count is lost after server save', async () => {
  await withFixture('model', async page => {
    const result = await browserOperation(page, { operation: 'uploadImage', args: { draftUrl: DRAFT_URL, slot: 'real_life', files: [imageFiles[0]] } });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'SAVE_NOT_VERIFIED');
    const after = await browserOperation(page, { operation: 'inspectDraft', args: { draftUrl: DRAFT_URL } });
    assert.equal(after.real_life.current, 0);
    assert.equal(await page.evaluate(() => window.fixture.uploadEvents.length), 1, 'The UI upload occurred before its persistence failed');
    assert.equal(await page.evaluate(() => window.fixture.saveEvents), 1, 'A save was attempted and completed before reload verification');
  }, { failImagePersistence: true });
});

test('an inserted header textbox cannot redirect the model-title write', async () => {
  await withFixture('model', async page => {
    await page.evaluate(() => {
      const label = document.createElement('label');
      label.textContent = 'Another header field';
      const input = document.createElement('input');
      input.id = 'extra-header';
      input.value = 'extra header must stay unchanged';
      label.appendChild(input);
      document.querySelector('main').before(label);
    });
    const result = await browserOperation(page, { operation: 'fillModelInfo', args: { draftUrl: DRAFT_URL, title: 'Precisely selected model title' } });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(await page.getByRole('textbox', { name: 'Model title', exact: true }).inputValue(), 'Precisely selected model title');
    assert.equal(await page.getByRole('textbox', { name: 'Another header field', exact: true }).inputValue(), 'extra header must stay unchanged');
    assert.equal(await page.getByRole('textbox', { name: 'Search', exact: true }).inputValue(), 'search must stay unchanged');
  });
});

test('ambiguous Model Name context returns UI_CHANGED without changing either input', async () => {
  await withFixture('model', async page => {
    await page.evaluate(() => {
      const other = document.createElement('input');
      other.setAttribute('aria-label', 'Ambiguous title sibling');
      other.value = 'untouched sibling';
      document.getElementById('title').parentElement.appendChild(other);
    });
    const result = await browserOperation(page, { operation: 'fillModelInfo', args: { draftUrl: DRAFT_URL, title: 'Must not guess this field' } });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'UI_CHANGED');
    assert.equal(await page.getByRole('textbox', { name: 'Model title', exact: true }).inputValue(), 'Original title');
    assert.equal(await page.getByRole('textbox', { name: 'Ambiguous title sibling', exact: true }).inputValue(), 'untouched sibling');
  });
});

test('supported navigation selects the correct image editor and persists each slot', async () => {
  await withFixture('profile', async page => {
    const modelImage = await browserOperation(page, { operation: 'uploadImage', args: { draftUrl: DRAFT_URL, slot: 'real_life', files: [imageFiles[0]] } });
    assert.equal(modelImage.ok, true, JSON.stringify(modelImage));
    assert.equal(modelImage.persisted, true);
    const model = await browserOperation(page, { operation: 'inspectDraft', args: { draftUrl: DRAFT_URL } });
    assert.equal(model.stage, 'model');
    assert.equal(model.real_life.current, 1);
    const profileImage = await browserOperation(page, { operation: 'uploadImage', args: { draftUrl: DRAFT_URL, slot: 'print_profile', files: [imageFiles[1]] } });
    assert.equal(profileImage.ok, true, JSON.stringify(profileImage));
    assert.equal(profileImage.persisted, true);
    const profile = await browserOperation(page, { operation: 'inspectDraft', args: { draftUrl: DRAFT_URL } });
    assert.equal(profile.stage, 'profile');
    assert.equal(profile.print_profile.current, 1);
    assert.deepEqual(await page.evaluate(() => window.fixture.navigationEvents), ['model', 'profile']);
    assert.deepEqual(await page.evaluate(() => window.fixture.uploadEvents.map(event => event.slot)), ['real_life', 'print_profile']);
  }, { navigation: true });
});

test('rich model copy is escaped and the inline community post is filled independently', async () => {
  await withFixture('model', async page => {
    await page.evaluate(() => {
      const editor = document.querySelector('#editor');
      editor.addEventListener('paste', event => {
        event.preventDefault();
        editor.innerHTML = event.clipboardData.getData('text/html');
      });
      document.querySelector('main').insertAdjacentHTML('beforeend',
        '<div><span>Community Post</span><label><input type="checkbox"></label><textarea name="postContent"></textarea></div>');
    });
    const result = await browserOperation(page,{operation:'fillModelInfo',args:{
      draftUrl:DRAFT_URL, richText:true, description:'## Reel\n\n- **Width** < 20 mm\n- <img src=x>',
      communityPost:'What would you wind?'
    }});
    assert.equal(result.ok,true,JSON.stringify(result));
    assert.equal(await page.locator('#editor h2').innerText(),'Reel');
    assert.equal(await page.locator('#editor li').count(),2);
    assert.equal(await page.locator('#editor img').count(),0);
    assert.equal(await page.locator('textarea[name=postContent]').inputValue(),'What would you wind?');
    assert.equal(await page.locator('input[type=checkbox]').isChecked(),true);
  });
});

test('production refuses a mismatched license and submits only once when the reviewed form matches', async () => {
  await withFixture('model',async page => {
    await page.evaluate(() => {
      const main = document.querySelector('main');
      const groups = ['Allow adaptations of your work to be shared?', 'Allow commercial uses of your work?',
        'Allow sharing or redistributing of your work or its derivatives?', 'Is this model supported only for printing through Bambu Handy?',
        '* Does this model include a Laser & Cut model?'];
      for (const [i,question] of groups.entries()) {
        main.insertAdjacentHTML('beforeend','<div><span>'+question+'</span><label><input type="radio" name="answer'+i+'" checked>No</label></div>');
      }
      main.insertAdjacentHTML('beforeend','<div><span>Join the Exclusive Model Program</span><label><input type="checkbox"></label></div>'+
        '<div><span>Add Bill of Materials</span><label><input type="checkbox"></label></div>'+
        '<div id="mui-component-select-license">Standard Digital File License</div>'+
        '<button id="profile">Add Print Profile</button>');
      document.querySelector('input[value=Public]').checked = true;
      document.querySelector('#profile').onclick = () => {
        main.innerHTML = '<h1>Print Profile Name</h1><label><input type="checkbox">I&#39;ve read Print Profile Guidelines and be sure my print profile meets the requirement.</label><button>Publish</button>';
        main.querySelector('button').onclick = () => {
          window.publications = (window.publications || 0) + 1;
          main.innerHTML = '<p>Submitted for review</p>';
        };
      };
    });
    const args = {draftUrl:DRAFT_URL,title:'Original title',settings:{visibility:'Public',laser_cut:false,handy_only:false},
      publication:{license:'Other',exclusive:false,profileGuidelinesReviewed:true}};
    const rejected = await browserOperation(page,{operation:'submitRelease',args});
    assert.equal(rejected.submitted,false,JSON.stringify(rejected));
    assert.equal(await page.evaluate(()=>window.publications),undefined);
    args.publication.license = 'Standard Digital File License';
    const result = await browserOperation(page,{operation:'submitRelease',args});
    assert.equal(result.code,'SUBMITTED_FOR_REVIEW',JSON.stringify(result));
    assert.equal(await page.evaluate(()=>window.publications),1);
  });
});

test('redirects to a different draft cannot redirect a write', async () => {
  await withFixture('model',async page => {
    const result = await browserOperation(page,{operation:'fillModelInfo',args:{draftUrl:DRAFT_URL,title:'Wrong draft'}});
    assert.equal(result.code,'DRAFT_TARGET_MISMATCH');
    assert.equal(await page.locator('#title').inputValue(),'Original title');
  }, {redirectDraft:true});
});
