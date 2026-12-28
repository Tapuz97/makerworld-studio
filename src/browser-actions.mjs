// This function is deliberately self-contained: the extension backend serializes
// this trusted implementation, never JavaScript supplied by a tool caller.
export async function browserOperation(page, request) {
  const { operation, args } = request;
  const fail = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });
  const read = async () => {
    const main = await page.getByRole('main').innerText({ timeout: 10000 });
    const stage = main.includes('Print Profile Name') ? 'profile' : main.includes('Model Name') ? 'model' : 'unknown';
    const count = label => {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = main.match(new RegExp(escaped + '\\s*\\(\\s*(\\d+)\\s*/\\s*(\\d+)', 'i'));
      return m ? { current: +m[1], maximum: +m[2] } : null;
    };
    return { stage, real_life: count('Real life photos'), model_picture: count('Model Pictures'), print_profile: count('Print Profile Pictures') };
  };
  const until = async (check, timeout = 60000) => {
    const deadline = Date.now() + timeout;
    do {
      const result = await check();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 300));
    } while (Date.now() < deadline);
    throw new Error('VERIFICATION_TIMEOUT');
  };
  const modelTitle = async () => {
    const inputs = page.getByRole('textbox');
    const matches = await inputs.evaluateAll(elements => elements.map((el, index) => {
      if (el.tagName !== 'INPUT') return -1;
      let parent = el.parentElement;
      for (let depth = 0; parent && depth < 6; depth++, parent = parent.parentElement) {
        const text = parent.innerText || '';
        const count = parent.querySelectorAll('input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"])').length;
        if (/Model Name/.test(text) && !/Print Profile Name/.test(text) && count === 1) return index;
      }
      return -1;
    }));
    const candidates = matches.filter(i => i >= 0);
    if (candidates.length !== 1) throw new Error('UI_CHANGED: Model Name field cannot be identified uniquely by its visible label context.');
    return inputs.nth(candidates[0]);
  };
  const ensureStage = async (stage, state) => {
    if (state.stage === stage) return state;
    const button = page.getByRole('button', { name: stage === 'model' ? 'Previous' : 'Add Print Profile', exact: true });
    if (await button.count() !== 1 || !(await button.isEnabled())) return null;
    await button.click();
    return await until(async () => { const s = await read(); return s.stage === stage ? s : null; });
  };
  const normalized = s => s.replace(/\s+/g, ' ').trim();
  const markdown = text => {
    const blocks = [];
    const plain = [];
    let list;
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^(?:(#{1,3}) |([-*]) |(\d+)\. )?(.*)$/);
      const [, heading, bullet, number, content] = match;
      const kind = bullet ? 'ul' : number ? 'ol' : undefined;
      if (list && list !== kind) blocks.push('</' + list + '>');
      if (kind && kind !== list) blocks.push('<' + kind + '>');
      list = kind;
      if (!content.trim()) continue;
      const tag = kind ? 'li' : heading ? 'h' + heading.length : 'p';
      const escaped = content.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      const html = escaped.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      blocks.push('<' + tag + '>' + html + '</' + tag + '>');
      plain.push(content.replace(/\*\*(.+?)\*\*/g, '$1'));
    }
    if (list) blocks.push('</' + list + '>');
    return {html:blocks.join(''), plain:plain.join('\n')};
  };
  const communityField = () => page.getByRole('main').locator('textarea[name="postContent"]');
  const toggle = async (label, enabled, change) => {
    const input = page.getByText(label,{exact:true}).locator('xpath=ancestor::div[.//input[@type="checkbox"]][1]').locator('input[type=checkbox]');
    if (await input.count() !== 1) throw new Error('UI_CHANGED: Missing unique ' + label + ' control.');
    if (change && await input.isChecked() !== enabled) await input.locator('..').click();
    if (await input.isChecked() !== enabled) throw new Error('SAVE_NOT_VERIFIED: ' + label + ' differs.');
  };
  const answer = async (question, value, change) => {
    const group = page.getByText(question,{exact:true}).locator('xpath=ancestor::div[.//input[@type="radio"]][1]');
    const field = group.getByRole('radio',{name:value,exact:true});
    if (await field.count() !== 1) throw new Error('UI_CHANGED: Missing unique answer for ' + question);
    if (change && !await field.isChecked()) await group.getByText(value,{exact:true}).click();
    if (!await field.isChecked()) throw new Error('SAVE_NOT_VERIFIED: ' + question + ' differs.');
  };
  const rights = async (publication, settings, change) => {
    const main = page.getByRole('main');
    if (settings.laser_cut || settings.cyberbrick) throw new Error('UI_CHANGED: Use the linked-project workflow for Laser & Cut or CyberBrick.');
    if (publication.parts?.length) throw new Error('UI_CHANGED: Resolve the required Maker’s Supply catalog entries before submission.');
    // Program enrollment requires a decision about the actual agreement.
    await toggle('Join the Exclusive Model Program', publication.exclusive, change && (!publication.exclusive || publication.exclusiveAgreementApproved === true));
    const license = main.locator('#mui-component-select-license');
    if (await license.count() !== 1) throw new Error('UI_CHANGED: License control unavailable.');
    if (publication.license === 'Standard Digital File License' && !publication.exclusive) {
      for (const question of ['Allow adaptations of your work to be shared?', 'Allow commercial uses of your work?', 'Allow sharing or redistributing of your work or its derivatives?']) {
        await answer(question,'No',change);
      }
    }
    if (normalized(await license.innerText()) !== publication.license) throw new Error('SAVE_NOT_VERIFIED: Check license and permissions.');
    await answer('Is this model supported only for printing through Bambu Handy?',settings.handy_only ? 'Yes' : 'No',change);
    await answer('* Does this model include a Laser & Cut model?', 'No',change);
    const visibility = main.getByRole('radio',{name:settings.visibility,exact:true});
    if (change && !await visibility.isChecked()) await visibility.locator('..').click();
    if (!await visibility.isChecked()) throw new Error('SAVE_NOT_VERIFIED: Visibility differs.');
    await toggle('Add Bill of Materials',false,false);
  };
  const persist = async expectedStage => {
    const editors = page.getByRole('textbox', { name: 'Editor editing area: main. Press Alt+0 for help.', exact: true });
    const description = await editors.innerText();
    const titleInput = expectedStage === 'profile'
      ? page.getByRole('textbox', { name: 'Describe the main difference compared to the existing print profiles', exact: true })
      : await modelTitle();
    const beforeTitle = await titleInput.evaluate(el => el.value);
    const save = page.getByRole('button', { name: 'Save to draft', exact: true });
    let busySeen = false;
    await save.click();
    await until(async () => {
      const text = await page.getByRole('main').innerText();
      const busy = !(await save.isEnabled()) || /uploading\.\.\./i.test(text) || await page.getByRole('progressbar').count() > 0;
      if (busy) busySeen = true;
      return busySeen && !busy;
    }, 30000);
    await page.reload();
    const after = await ensureStage(expectedStage, await read());
    if (!after) throw new Error('SAVE_NOT_VERIFIED: Cannot inspect the saved editor step.');
    const afterTitle = expectedStage === 'profile'
      ? page.getByRole('textbox', { name: 'Describe the main difference compared to the existing print profiles', exact: true })
      : await modelTitle();
    const title = await afterTitle.evaluate(el => el.value);
    const body = await page.getByRole('textbox', { name: 'Editor editing area: main. Press Alt+0 for help.', exact: true }).innerText();
    if (title !== beforeTitle || body !== description) throw new Error('SAVE_NOT_VERIFIED: Saved text did not persist after reload.');
    return after;
  };
  try {
    if (operation === 'inspectNewListing' || operation === 'createDraft') {
      const url = 'https://makerworld.com/en/my/models/publish';
      if (page.url() !== url) await page.goto(url);
      const main = page.getByRole('main');
      await main.waitFor({state:'visible',timeout:15000});
      const form = await main.innerText();
      if (operation === 'createDraft') {
        if (!form.includes('Do you have a Bambu Studio file') || page.url() !== url) return fail('UI_CHANGED','Expected the new listing form.');
        await main.getByText('Yes (earn extra points reward)',{exact:true}).click();
        const choose = async (pattern, files) => {
          const area = pattern ? main.getByRole('button',{name:pattern}) : main.getByRole('button',{name:'Browse',exact:true});
          const pending = page.waitForEvent('filechooser',{timeout:10000});
          await area.getByText('Browse',{exact:true}).click();
          const picker = await pending;
          if (files.length > 1 && !picker.isMultiple()) throw new Error('UI_CHANGED: expected a multi-file picker.');
          await picker.setFiles(files);
          const names = files.map(f => f.split(/[\\/]/).pop());
          await until(async () => {
            const text = await main.innerText();
            const rawNames = await main.locator('input[type=text]').evaluateAll(els => els.map(el=>el.value));
            const accepted = pattern ? text.includes(names[0]) : names.every(n => rawNames.includes(n.replace(/\.[^.]+$/,'')));
            return accepted && !/uploading\.\.\.|\d+%\s*(?:Cancel|$)/i.test(text) && !await main.getByRole('progressbar').count()
              && await main.getByRole('button',{name:'Next Step',exact:true}).isEnabled()
              && (!files.some(f => f.endsWith('.scad')) || text.includes('Passed'));
          },120000);
        };
        await choose(/^Drag your 3mf file here/i,[args.profile]);
        if (args.rawFiles.length) await choose(null,args.rawFiles);
        const next = main.getByRole('button',{name:'Next Step',exact:true});
        await next.click();
        const draftUrl = await until(async () => /^https:\/\/makerworld\.com\/en\/my\/models\/drafts\/\d+\/edit\/?$/.test(page.url()) && page.url(),30000);
        await until(async () => (await read()).stage === 'model');
        if (args.classification !== 'Original') return fail('CLASSIFICATION_REQUIRED','Confirm the prepared model classification.',{draftUrl});
        await main.getByRole('radio',{name:'Original',exact:true}).check();
        const title = await modelTitle();
        await title.fill(args.title);
        await persist('model');
        const stored = await main.locator('input[type=text]').evaluateAll(els=>els.map(el=>el.value));
        if (!args.rawFiles.every(f=>stored.includes(f.split(/[\\/]/).pop().replace(/\.[^.]+$/,''))) ||
          !await main.getByRole('radio',{name:'Original',exact:true}).isChecked()) return fail('SAVE_NOT_VERIFIED','Draft raw files or classification did not persist.',{draftUrl});
        return {ok:true,code:'DRAFT_CREATED',draftUrl,persisted:true,published:false};
      }
      const controls = await main.locator('input,button,[role=radio],[role=button]').evaluateAll(els => els.map(el => ({
        type: el.type || el.getAttribute('role'), name: el.innerText || el.getAttribute('aria-label') || el.placeholder,
        accept: el.accept || undefined, disabled: el.disabled || undefined
      })));
      return {ok:true,code:'NEW_LISTING_INSPECTED',url:page.url(),form:form.slice(0,2500),controls};
    }
    const target = new URL(args.draftUrl);
    if (target.origin !== 'https://makerworld.com' || !/^\/en\/my\/models\/drafts\/\d+\/edit\/?$/.test(target.pathname) || target.search || target.hash) {
      return fail('INVALID_DRAFT_URL', 'Use a MakerWorld draft editor URL.');
    }
    const editUrl = target.href.replace(/\/$/, '');
    const profileUrl = editUrl.replace(/\/edit$/, '/createPrintProfile');
    const matchesTarget = () => [editUrl, profileUrl].includes(page.url().replace(/\/$/, ''));
    if (!matchesTarget()) await page.goto(editUrl);
    if (!matchesTarget()) return fail('DRAFT_TARGET_MISMATCH', 'Check the signed-in account and exact draft URL.');
    let initial = await read();
    if (initial.stage === 'unknown') return fail('UI_CHANGED', 'Expected the MakerWorld model or profile editor.');
    if (operation === 'inspectDraft') return { ok: true, code: 'DRAFT_INSPECTED', draftUrl: target.href, ...initial };
    if (operation === 'uploadImage') {
      const cover = ['web_cover', 'app_cover'].includes(args.slot);
      const needed = args.slot === 'print_profile' ? 'profile' : 'model';
      initial = await ensureStage(needed, initial);
      if (!initial) return fail('WRONG_STAGE', `Image slot ${args.slot} requires the ${needed} editor and its navigation control was unavailable.`);
      if (cover) {
        const buttonName = args.slot === 'web_cover' ? '4:3 Cover' : '3:4 Cover is prioritized in App';
        const upload = page.getByRole('button', { name: buttonName, exact: true });
        if (await upload.count() !== 1) return fail('COVER_ALREADY_SET', 'Replacing an existing cover needs an explicit removal/replacement action; no duplicate was uploaded.');
        const wait = page.waitForEvent('filechooser', { timeout: 10000 });
        await upload.click();
        await (await wait).setFiles(args.files);
        const dialog = page.getByRole('dialog', { name: args.slot === 'web_cover' ? 'Web/App cover 4:3' : 'App cover 3:4', exact: true });
        await dialog.waitFor({ state: 'visible', timeout: 15000 });
        // Covers arrive in their exact required aspect ratio. The cropper's
        // default full-image selection is deterministic for that ratio.
        await dialog.getByRole('button', { name: 'Submit', exact: true }).click();
        await dialog.waitFor({ state: 'hidden', timeout: 30000 });
        await until(async () => await upload.count() === 0 && await page.getByRole('button',{name:'Save to draft',exact:true}).isEnabled());
        await persist(needed);
        if (await page.getByRole('button', { name: buttonName, exact: true }).count() !== 0 || await page.getByRole('img', { name: 'cover', exact: true }).count() < 1) return fail('SAVE_NOT_VERIFIED', 'Cover did not persist after saving and reloading.');
        return { ok: true, code: 'IMAGE_UPLOADED', slot: args.slot, uploaded: 1, saved: true, persisted: true };
      }
      const before = initial[args.slot];
      if (!before) return fail('UI_CHANGED', 'The expected image count was not found.');
      if (before.current + args.files.length > before.maximum) return fail('SLOT_FULL', 'The upload would exceed the current slot limit.');
      const buttons = page.getByRole('button', { name: 'Add Photo', exact: true });
      const expectedButtons = initial.stage === 'model' ? 2 : 1;
      if (await buttons.count() !== expectedButtons) return fail('UI_CHANGED', 'The photo upload controls no longer match the verified form.');
      const button = buttons.nth(args.slot === 'model_picture' ? 1 : 0);
      const wait = page.waitForEvent('filechooser', { timeout: 10000 });
      await button.click();
      await (await wait).setFiles(args.files);
      const after = await until(async () => {
        const s = await read();
        const c = s[args.slot];
        const save = page.getByRole('button', { name: 'Save to draft', exact: true });
        return c && c.current === before.current + args.files.length && await save.isEnabled() ? c : null;
      });
      const persisted = await persist(needed);
      if (persisted[args.slot]?.current !== after.current) return fail('SAVE_NOT_VERIFIED', 'Uploaded image count did not persist after saving and reloading.');
      // MakerWorld automatically carries the landscape cover into a new profile.
      // Remove that one generated entry only after the evidence batch persisted.
      if (args.replaceAutomaticCover && args.slot === 'print_profile' && before.current === 1) {
        const thumb = page.getByRole('img',{name:'upload image',exact:true}).first();
        const landscape = await thumb.evaluate(img=>img.naturalWidth > img.naturalHeight);
        if (!landscape) return fail('UI_CHANGED','Check the automatic profile cover before removing it.');
        const remove = thumb.locator('xpath=ancestor::div[@draggable="true"][1]/following-sibling::div[1]/svg');
        await remove.click({timeout:5000});
        const dialog = page.getByRole('dialog',{name:'Delete Image',exact:true});
        await dialog.getByRole('button',{name:'Delete',exact:true}).click();
        await until(async () => (await read()).print_profile?.current === args.files.length);
        const final = await persist('profile');
        if (final.print_profile?.current !== args.files.length) return fail('SAVE_NOT_VERIFIED','Profile evidence count differs.');
        after.current = final.print_profile.current;
      }
      return { ok: true, code: 'IMAGE_UPLOADED', slot: args.slot, before: before.current, after: after.current, uploaded: args.files.length, saved: true, persisted: true };
    }
    if (operation === 'configureRelease') {
      initial = await ensureStage('model', initial);
      if (!initial) return fail('WRONG_STAGE','Model editor unavailable.');
      if (await (await modelTitle()).inputValue() !== args.title) return fail('SAVE_NOT_VERIFIED','Draft title differs.');
      await rights(args.publication, args.settings, true);
      await persist('model');
      await rights(args.publication, args.settings, false);
      return {ok:true, code:'SETTINGS_SAVED', persisted:true};
    }
    if (operation === 'fillModelInfo') {
      initial = await ensureStage('model', initial);
      if (!initial) return fail('WRONG_STAGE', 'Model Information navigation control is unavailable.');
      const changed = [];
      if (args.title !== undefined) {
        const title = await modelTitle();
        await title.fill(args.title);
        if (await title.evaluate(el => el.value) !== args.title) throw new Error('VERIFICATION_FAILED');
        changed.push('title');
      }
      if (args.category !== undefined) {
        // The schema intentionally takes a leaf, not an invented hierarchy.
        const category = page.getByRole('combobox', { name: 'Quick search by entering category keywords', exact: true });
        await category.fill(args.category);
        const option = page.getByRole('option', { name: args.category, exact: true });
        await option.first().waitFor({state:'visible',timeout:10000});
        if (await option.count() !== 1) return fail('CATEGORY_NOT_UNIQUE', 'Choose a unique visible category leaf.');
        await option.click();
        changed.push('category');
      }
      if (args.tags !== undefined) {
        const tags = page.getByRole('combobox', { name: 'Press "Enter" to separate tags. Choose similar tags from the dropdown to boost discoverability', exact: true });
        const main = await page.getByRole('main').innerText();
        const existing = main.match(/Tags\s*\(\s*(\d+)\s*\/\s*50/);
        if (!existing) return fail('UI_CHANGED', 'Tag counter changed.');
        if (+existing[1] > 0) return fail('TAGS_ALREADY_SET', 'Tags are already present. No automatic append/replacement was attempted.');
        for (const [index, tag] of args.tags.entries()) {
          await tags.fill(tag);
          await tags.press('Enter');
          await until(async () => (await page.getByRole('main').innerText()).includes('Tags (' + (index+1) + ' / 50)'),5000);
        }
        const text = await page.getByRole('main').innerText();
        const after = text.match(/Tags\s*\(\s*(\d+)\s*\/\s*50/);
        if (!after || +after[1] !== args.tags.length) throw new Error('VERIFICATION_FAILED');
        changed.push('tags');
      }
      if (args.description !== undefined) {
        const editor = page.getByRole('textbox', { name: 'Editor editing area: main. Press Alt+0 for help.', exact: true });
        if (args.richText) {
          const formatted = markdown(args.description);
          await editor.click();
          await editor.press('ControlOrMeta+a');
          await editor.evaluate((element, data) => {
            const clipboardData = new DataTransfer();
            clipboardData.setData('text/html', data.html);
            clipboardData.setData('text/plain', data.plain);
            element.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
          },formatted);
          await until(async () => normalized(await editor.innerText()) === normalized(formatted.plain), 5000);
          if (/<(h\d|strong|ul|ol)>/.test(formatted.html) && !await editor.locator('h1,h2,h3,strong,b,ul,ol').count()) {
            throw new Error('SAVE_NOT_VERIFIED: Rich formatting did not reach the editor.');
          }
        } else {
          await editor.fill(args.description);
          if ((await editor.innerText()).replace(/\r/g, '') !== args.description.replace(/\r/g, '')) throw new Error('VERIFICATION_FAILED');
        }
        changed.push('description');
      }
      if (args.communityPost !== undefined) {
        await toggle('Community Post',true,true);
        const post = communityField();
        await post.fill(args.communityPost);
        if (await post.inputValue() !== args.communityPost) throw new Error('VERIFICATION_FAILED');
        changed.push('communityPost');
      }
      return { ok: true, code: 'MODEL_FIELDS_FILLED', changed, saved: false };
    }
    if (operation === 'fillPrintProfile') {
      initial = await ensureStage('profile', initial);
      if (!initial) return fail('WRONG_STAGE', 'Print Profile Information navigation control is unavailable.');
      if (args.initialProfileFile) {
        const filename = args.initialProfileFile.split(/[\\/]/).pop();
        if (!(await page.getByRole('main').innerText()).includes(filename)) return fail('SAVE_NOT_VERIFIED','The initial profile filename did not persist.');
      }
      const changed = [];
      if (args.title !== undefined) {
        const title = page.getByRole('textbox', { name: 'Describe the main difference compared to the existing print profiles', exact: true });
        await title.fill(args.title);
        if (await title.evaluate(el => el.value) !== args.title) throw new Error('VERIFICATION_FAILED');
        changed.push('title');
      }
      if (args.description !== undefined) {
        const editor = page.getByRole('textbox', { name: 'Editor editing area: main. Press Alt+0 for help.', exact: true });
        await editor.fill(args.description);
        if ((await editor.innerText()).replace(/\r/g, '') !== args.description.replace(/\r/g, '')) throw new Error('VERIFICATION_FAILED');
        changed.push('description');
      }
      return { ok: true, code: 'PROFILE_FIELDS_FILLED', changed, saved: false };
    }
    if (operation === 'verifyRelease') {
      const main = page.getByRole('main');
      const expected = args.upload;
      if (args.fresh) { await page.reload(); initial = await read(); }
      const editor = page.getByRole('textbox', { name: 'Editor editing area: main. Press Alt+0 for help.', exact: true });
      const profileTitle = page.getByRole('textbox',{name:'Describe the main difference compared to the existing print profiles',exact:true});
      const model = await ensureStage('model', initial);
      if (!model || await (await modelTitle()).inputValue() !== expected.model.title ||
        normalized(await editor.innerText()) !== normalized(expected.model.richText ? markdown(expected.model.description).plain : expected.model.description)) return fail('SAVE_NOT_VERIFIED','Saved listing text differs.');
      if (expected.model.richText && /^(?:#{1,3} |[-*] |\d+\. )|\*\*/m.test(expected.model.description)
          && !await editor.locator('h1,h2,h3,strong,b,ul,ol').count()) return fail('SAVE_NOT_VERIFIED','Rich text formatting is missing.');
      if (expected.model.communityPost) {
        await toggle('Community Post',true,false);
        if (await communityField().inputValue() !== expected.model.communityPost) return fail('SAVE_NOT_VERIFIED','Community post differs.');
      }
      if (args.fresh && !expected.model.communityPost && await communityField().count()) return fail('SAVE_NOT_VERIFIED','Unexpected community post.');
      if (args.classification && !await main.getByRole('radio',{name:args.classification,exact:true}).isChecked()) return fail('SAVE_NOT_VERIFIED','Classification differs.');
      const downloads = main.getByRole('checkbox',{name:'Open Source',exact:true});
      if (args.fresh && (await downloads.count() !== args.rawFiles.length ||
          !await downloads.evaluateAll(els => els.every(el => el.checked)))) return fail('SAVE_NOT_VERIFIED','Check raw-model availability.');
      const modelText = await main.innerText();
      const values = await main.locator('input[type=text]').evaluateAll(els=>els.map(e=>e.value));
      if (!values.includes(expected.model.category) || !expected.model.tags.every(tag=>modelText.toLowerCase().includes(tag.toLowerCase()))) return fail('SAVE_NOT_VERIFIED','Category or tags differ.');
      if (!args.rawFiles.every(f=>values.includes(f.split(/[\\/]/).pop().replace(/\.[^.]+$/,''))) ||
          (args.rawFiles.some(f=>f.endsWith('.scad')) && !modelText.includes('Passed'))) return fail('SAVE_NOT_VERIFIED','Saved raw files or SCAD validation are missing.');
      const covers = expected.images.filter(g=>g.slot.endsWith('cover')).length;
      if (await page.getByRole('img',{name:'cover',exact:true}).count() < covers) return fail('SAVE_NOT_VERIFIED','Cover count differs.');
      if (args.fresh && (await page.getByRole('img',{name:'cover',exact:true}).count() !== covers ||
          (!expected.images.some(g=>g.slot==='model_picture') && model.model_picture?.current !== 0))) {
        return fail('SAVE_NOT_VERIFIED','Unexpected images on the draft.');
      }
      const profile = await ensureStage('profile',model);
      if (!profile || await profileTitle.inputValue() !== expected.profile.title ||
          normalized(await editor.innerText()) !== normalized(expected.profile.description) ||
          !(await main.innerText()).includes(expected.profile.file.split(/[\\/]/).pop())) return fail('SAVE_NOT_VERIFIED','Saved profile differs.');
      for (const group of expected.images.filter(g=>!g.slot.endsWith('cover'))) {
        const actual = group.slot === 'print_profile' ? profile : model;
        if (actual[group.slot]?.current !== group.files.length) return fail('SAVE_NOT_VERIFIED','Unexpected image count in '+group.slot);
      }
      return {ok:true,code:'RELEASE_VERIFIED',persisted:true,draftUrl:target.href,published:false};
    }
    if (operation === 'submitRelease') {
      const main = page.getByRole('main');
      try {
        const model = await ensureStage('model', initial);
        if (!model || await (await modelTitle()).inputValue() !== args.title) throw new Error('Unexpected model.');
        await rights(args.publication, args.settings, false);
        if (!await ensureStage('profile', model)) throw new Error('Profile unavailable.');
        const review = main.getByRole('checkbox',{name:/^I've read Print Profile Guidelines and be sure my print profile meets the requirement\.?$/});
        if (await review.count() !== 1 || args.publication.profileGuidelinesReviewed !== true) throw new Error('Check the print profile review.');
        if (!await review.isChecked()) await review.locator('..').click();
        if (!await review.isChecked()) throw new Error('Profile review has not been recorded.');
        const submit = main.getByRole('button',{name:'Publish',exact:true});
        if (await submit.count() !== 1 || !await submit.isEnabled() || await page.getByRole('dialog').count()) throw new Error('Check the final Publish control.');
      } catch (error) {
        return fail('PUBLICATION_PRECHECK_FAILED',error.message,{submitted:false});
      }
      await main.getByRole('button',{name:'Publish', exact:true}).click();
      return await until(async () => {
        const url = page.url();
        if (/^https:\/\/makerworld\.com\/en\/models\/\d+(?:-|[?#]|$)/.test(url)) {
          const owner = page.locator('a[href="/en/@' + args.handle + '"]');
          if (args.handle && await owner.count() && await page.getByText(args.title,{exact:true}).count()) {
            return {ok:true,code:'MODEL_PUBLISHED',url};
          }
        }
        const confirmation = page.getByText(/^(?:Your model (?:has been|was) )?submitted for review[.!]?$/i);
        if (await confirmation.count() === 1 && await confirmation.isVisible()) return {ok:true,code:'SUBMITTED_FOR_REVIEW',url};
        return null;
      },30000);
    }
    if (operation === 'uploadPrintProfile') {
      initial = await ensureStage('profile', initial);
      if (!initial) return fail('WRONG_STAGE', 'Print Profile Information navigation control is unavailable.');
      const outer = page.getByRole('button', { name: 'Replace File', exact: true });
      const buttons = await outer.count();
      if (buttons < 1 || buttons > 2) return fail('UI_CHANGED', 'Replace File control changed.');
      const wait = page.waitForEvent('filechooser', { timeout: 10000 });
      await outer.last().click();
      await (await wait).setFiles([args.file]);
      const name = args.file.split(/[\\/]/).pop();
      await until(async () => {
        const text = await page.getByRole('main').innerText();
        return text.includes(name) && await page.getByRole('button', { name: 'Save to draft', exact: true }).isEnabled();
      }, 120000);
      await persist('profile');
      if (!(await page.getByRole('main').innerText()).includes(name)) return fail('SAVE_NOT_VERIFIED', '3MF filename did not persist after save/reload.');
      return { ok: true, code: 'PROFILE_UPLOADED', filename: name, saved: true, persisted: true };
    }
    if (operation === 'saveDraft') {
      const after = await persist(initial.stage);
      return { ok: true, code: 'DRAFT_SAVED', draftUrl: target.href, persisted: true, published: false, ...after };
    }
    return fail('UNSUPPORTED_OPERATION', 'Operation is not in the bundled allowlist.');
  } catch (error) {
    const message = String(error?.message || error);
    return fail(message.startsWith('UI_CHANGED') ? 'UI_CHANGED' : message.startsWith('SAVE_NOT_VERIFIED') ? 'SAVE_NOT_VERIFIED' : message.includes('VERIFICATION_TIMEOUT') ? 'VERIFICATION_TIMEOUT' : 'UI_ACTION_FAILED', message.slice(0, 600), { inspectionRequired: true });
  }
}

export const BROWSER_OPERATIONS = Object.freeze(['createDraft','verifyRelease','configureRelease','submitRelease','inspectNewListing','inspectDraft', 'uploadImage', 'fillModelInfo', 'uploadPrintProfile', 'fillPrintProfile', 'saveDraft']);
export function makeBrowserAction(operation, args) {
  if (!BROWSER_OPERATIONS.includes(operation)) throw new Error('Unsupported browser operation');
  return `async (page) => { const run = ${browserOperation.toString()}; return await run(page, ${JSON.stringify({ operation, args })}); }`;
}
