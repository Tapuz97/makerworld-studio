import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, realpath, stat } from 'node:fs/promises';
import { resolve, relative, isAbsolute, extname, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { imageSize } from 'image-size';
import { z } from 'zod';
import { withOperationLock } from './operation-lock.mjs';
import { createReleaseHandoff, inspectRelease } from './release-package.mjs';

const exec = promisify(execFile);
const draft = z.string().url().refine(value => /^https:\/\/makerworld\.com\/en\/my\/models\/drafts\/\d+\/edit\/?$/.test(value), 'Expected an exact MakerWorld draft editor URL');
const path = z.string().min(1).refine(isAbsolute, 'Use an absolute path');
const key = z.string().min(1).max(120).regex(/^[a-zA-Z0-9_.:-]+$/);
// Browser counters use UTF-16 units; current Zod max() counts code points.
const browserText = limit => z.string().min(1).max(limit).refine(value => value.length <= limit, `Maximum ${limit} browser UTF-16 units`);
export const TOOL_SCHEMAS = {
  connectionStatus: z.object({ connect: z.boolean().optional(), workspaceRoot: path.optional() }).strict(),
  inspectDraft: z.object({ draftUrl: draft }).strict(),
  inspectNewListing: z.object({}).strict(),
  uploadImage: z.object({ draftUrl: draft, slot: z.enum(['real_life', 'model_picture', 'print_profile', 'web_cover', 'app_cover']), files: z.array(path).min(1).max(37), idempotencyKey: key }).strict(),
  fillModelInfo: z.object({ draftUrl: draft, richText: z.boolean().optional(), communityPost: browserText(500).optional(), title: browserText(50).optional(), category: z.string().min(1).max(100).refine(s => !s.includes('>'), 'Supply a unique category leaf, e.g. Organizers').optional(), tags: z.array(browserText(100)).max(50).optional(), description: z.string().max(100000).optional() }).strict(),
  uploadPrintProfile: z.object({ draftUrl: draft, file: path, idempotencyKey: key }).strict(),
  fillPrintProfile: z.object({ draftUrl: draft, title: browserText(60).optional(), description: z.string().max(100000).optional() }).strict(),
  saveDraft: z.object({ draftUrl: draft }).strict(),
  validateSubmission: z.object({ manifestPath: path, ready: z.boolean().optional() }).strict(),
  createReleaseHandoff: z.object({ manifestPath: path, uploadPlanPath: path, designContextPath: path }).strict(),
  inspectRelease: z.object({ handoffPath: path }).strict(),
  publishRelease: z.object({ handoffPath: path, draftUrl: draft.optional(), authorizePublication: z.literal(true) }).strict(),
  uploadRelease: z.object({ handoffPath: path, draftUrl: draft.optional() }).strict(),
};
const sha = data => createHash('sha256').update(data).digest('hex');
export class ToolError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export class MakerWorldTools {
  #adapterFactory; #adapter; #root; #journalPath; #queue = Promise.resolve();
  constructor({ adapterFactory, workspaceRoot = process.env.MAKERWORLD_WORKSPACE_ROOT || process.cwd(), journalPath = join(homedir(), '.codex', 'makerworld', 'upload-receipts.json'), python = process.env.MAKERWORLD_PYTHON || 'python', runValidator } = {}) {
    this.#adapterFactory = adapterFactory;
    this.#root = resolve(workspaceRoot);
    this.#journalPath = journalPath;
    this.python = python;
    this.runValidator = runValidator;
  }
  call(name, input = {}) {
    const browserOperation = ['inspectNewListing','inspectDraft', 'uploadImage', 'fillModelInfo', 'uploadPrintProfile', 'fillPrintProfile', 'saveDraft', 'uploadRelease', 'publishRelease'].includes(name);
    const task = this.#queue.then(async () => {
      try {
        return browserOperation
          ? await withOperationLock(this.#journalPath + '.browser.lock', () => this.#call(name, input))
          : await this.#call(name, input);
      } catch (error) { return { ok: false, code: error.code || 'TOOL_FAILED', message: String(error.message).slice(0, 1000) }; }
    });
    this.#queue = task.catch(() => {});
    return task;
  }
  async #file(filename) {
    const root = await realpath(this.#root);
    const file = await realpath(filename);
    const rel = relative(root, file);
    if (rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')) || rel === '..' || isAbsolute(rel)) throw new ToolError('OUTSIDE_WORKSPACE', 'Copy upload files into the selected project workspace first.');
    if (!(await stat(file)).isFile()) throw new ToolError('INVALID_FILE', 'Expected a regular file.');
    return file;
  }
  async #journal() {
    try { return JSON.parse(await readFile(this.#journalPath, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return {}; throw new ToolError('RECEIPT_STORE_INVALID', 'Inspect the local receipt store before attempting more uploads.'); }
  }
  async #writeJournal(value) {
    await mkdir(dirname(this.#journalPath), { recursive: true });
    // A torn store blocks future writes rather than silently retrying an upload.
    await writeFile(this.#journalPath, JSON.stringify(value, null, 2), { mode: 0o600 });
  }
  async #driver() {
    this.#adapter ??= this.#adapterFactory(this.#root);
    return this.#adapter;
  }
  async #execute(operation, args) {
    const response = await (await this.#driver()).execute({ operation, args });
    return response?.result ?? response;
  }
  async #upload(name, args) {
    let files = name === 'uploadImage' ? args.files : [args.file];
    if (name === 'uploadImage' && ['web_cover', 'app_cover'].includes(args.slot) && files.length !== 1) throw new ToolError('INVALID_ARGUMENTS', 'A cover slot accepts exactly one image.');
    if (name === 'uploadImage' && ['real_life', 'model_picture'].includes(args.slot) && files.length > 16) throw new ToolError('INVALID_ARGUMENTS', 'This image slot accepts at most 16 files.');
    const hashes = [];
    const checked = [];
    for (const candidate of files) {
      const file = await this.#file(candidate);
      const bytes = await readFile(file);
      const extension = extname(file).toLowerCase();
      if (name === 'uploadPrintProfile') {
        if (extension !== '.3mf' || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new ToolError('INVALID_3MF', 'Expected a ZIP-based .3mf. Use validateSubmission for full archive and part checks.');
      } else {
        const cover = ['web_cover', 'app_cover'].includes(args.slot);
        const allowed = cover ? ['.jpg', '.jpeg', '.png', '.gif'] : ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
        if (!allowed.includes(extension) || bytes.length > 30000000 || bytes.length === 0) throw new ToolError('INVALID_IMAGE', 'Unsupported format, empty image or image larger than 30 MB.');
        let size;
        try { size = imageSize(bytes); } catch { throw new ToolError('INVALID_IMAGE', 'Cannot decode image dimensions.'); }
        if (!(cover ? ['jpg', 'png', 'gif'] : ['jpg', 'png', 'gif', 'webp']).includes(size.type)) throw new ToolError('INVALID_IMAGE', 'Decoded image format is unsupported for this slot.');
        const rotated = [5, 6, 7, 8].includes(size.orientation);
        const [width, height] = rotated ? [size.height, size.width] : [size.width, size.height];
        if (cover && (args.slot === 'web_cover' ? width * 3 !== height * 4 : width * 4 !== height * 3)) throw new ToolError('INVALID_COVER_RATIO', 'Prepare the exact displayed 4:3 web or 3:4 app cover before uploading.');
      }
      hashes.push(sha(bytes)); checked.push(file);
    }
    if (new Set(hashes).size !== hashes.length) throw new ToolError('DUPLICATE_INPUT', 'Duplicate file contents in this upload batch.');
    args = { ...args, ...(name === 'uploadImage' ? { files: checked } : { file: checked[0] }) };
    const { idempotencyKey, ...payload } = args;
    const fingerprint = sha(JSON.stringify({ name, payload, hashes }));
    const store = await this.#journal();
    const prior = store[idempotencyKey];
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new ToolError('IDEMPOTENCY_CONFLICT', 'This key was already used for different arguments or file contents.');
      if (prior.status !== 'complete') throw new ToolError('UPLOAD_STATE_UNCERTAIN', 'An earlier attempt may have changed the draft. Inspect it before starting another upload; automatic retry was blocked.');
      return { ...prior.result, replayed: true, receiptOnly: true };
    }
    store[idempotencyKey] = { fingerprint, status: 'started', at: new Date().toISOString() };
    await this.#writeJournal(store);
    try {
      const result = await this.#execute(name, payload);
      store[idempotencyKey].status = result.ok ? 'complete' : 'uncertain';
      store[idempotencyKey].result = result;
      await this.#writeJournal(store);
      return result;
    } catch (error) {
      store[idempotencyKey].status = 'uncertain';
      await this.#writeJournal(store);
      throw error;
    }
  }
  async #publish({handoffPath, draftUrl}) {
    const inspect = () => inspectRelease({handoffPath}, p => this.#file(p));
    const prepared = await inspect();
    if (!prepared.ok) return prepared;
    const {publication, model} = prepared.upload;
    const journalKey = 'production-' + prepared.fingerprint;
    const prior = (await this.#journal())[journalKey];
    if (prior) {
      if (draftUrl && prior.draftUrl !== draftUrl) return {ok:false, code:'RELEASE_DRAFT_CONFLICT'};
      if (prior.result) return {...prior.result, replayed:true};
      return {ok:false, code:'PUBLICATION_UNCERTAIN', draftUrl:prior.draftUrl, inspectionRequired:true};
    }
    if (publication?.parts?.length || prepared.modelSettings.laser_cut || prepared.modelSettings.cyberbrick) {
      return {ok:false, code:'BROWSER_WORKFLOW_REQUIRED', message:'Check the live catalog and linked project fields using the browser workflow.'};
    }
    if (!publication || prepared.classification !== 'Original' || !/^public$/i.test(prepared.modelSettings.visibility)) {
      return {ok:false, code:'PUBLICATION_FIELDS_REQUIRED', message:'Supply verified rights, public visibility, license, program choice and profile review.'};
    }
    const handle = prepared.designContextData.account?.handle;
    if (typeof handle !== 'string' || !/^[a-zA-Z0-9_.-]+$/.test(handle)) {
      return {ok:false, code:'OWNER_HANDLE_REQUIRED', message:'Set the verified MakerWorld handle without @ in the package design context.'};
    }
    const readiness = await this.#call('validateSubmission', {manifestPath:prepared.manifestPath, ready:true});
    if (!readiness.ok) return readiness;
    const beforeTransfer = await inspect();
    if (!beforeTransfer.ok || beforeTransfer.fingerprint !== prepared.fingerprint) return {ok:false, code:'RELEASE_CHANGED_DURING_UPLOAD'};
    const saved = await this.#release({handoffPath, draftUrl});
    if (!saved.ok) return saved;
    const checked = await inspect();
    if (!checked.ok || checked.fingerprint !== prepared.fingerprint) return {ok:false, code:'RELEASE_CHANGED_DURING_UPLOAD', draftUrl:saved.draftUrl};
    const configured = await this.#execute('configureRelease', {
      draftUrl:saved.draftUrl, publication, settings:prepared.modelSettings, title:model.title
    });
    if (!configured.ok || !configured.persisted) return {ok:false, code:'SETTINGS_UNVERIFIED', draftUrl:saved.draftUrl, result:configured};
    const verified = await this.#execute('verifyRelease', {
      draftUrl:saved.draftUrl, upload:prepared.upload, rawFiles:prepared.rawFiles, classification:prepared.classification,
      fresh:true
    });
    if (!verified.ok || !verified.persisted || verified.draftUrl !== saved.draftUrl) {
      return {ok:false, code:'PRODUCTION_VERIFICATION_FAILED', draftUrl:saved.draftUrl, result:verified};
    }
    const current = await inspect();
    if (!current.ok || current.fingerprint !== prepared.fingerprint) return {ok:false, code:'RELEASE_CHANGED_DURING_UPLOAD', draftUrl:saved.draftUrl};
    const store = await this.#journal();
    const key = 'published-draft-' + sha(saved.draftUrl);
    if (store[key]) return {ok:false, code:'PUBLICATION_UNCERTAIN', draftUrl:saved.draftUrl, inspectionRequired:true};
    store[key] = store[journalKey] = {draftUrl:saved.draftUrl, status:'started'};
    await this.#writeJournal(store);
    let response;
    try {
      response = await this.#execute('submitRelease', {draftUrl:saved.draftUrl, publication, title:model.title,
        handle, settings:prepared.modelSettings});
    } catch (error) {
      return {ok:false, code:'PUBLICATION_UNCERTAIN', draftUrl:saved.draftUrl, inspectionRequired:true, message:error.message};
    }
    if (response?.submitted === false && !response.ok) {
      delete store[key];
      delete store[journalKey];
      await this.#writeJournal(store);
      return {...response, draftUrl:saved.draftUrl};
    }
    const confirmed = (response?.code === 'MODEL_PUBLISHED' && /^https:\/\/makerworld\.com\/en\/models\/\d+(?:-[^/?#]+)?(?:[?#].*)?$/.test(response.url))
      || response?.code === 'SUBMITTED_FOR_REVIEW';
    if (!response?.ok || !confirmed) return {ok:false, code:'PUBLICATION_UNCERTAIN', draftUrl:saved.draftUrl, inspectionRequired:true, result:response};
    const result = {...response, mode:'production', draftUrl:saved.draftUrl, published:response.code === 'MODEL_PUBLISHED'};
    store[journalKey].status = 'complete';
    store[journalKey].result = result;
    await this.#writeJournal(store);
    return result;
  }
  async #release(args) {
    const prepared = await inspectRelease(args, p => this.#file(p));
    if (!prepared.ok) return prepared;
    const releaseKey = 'release-source-' + prepared.fingerprint;
    const journal = await this.#journal();
    const savedPath = join(dirname(prepared.handoffPath), 'Draft receipt.json');
    let receipt;
    try { receipt = JSON.parse(await readFile(await this.#file(savedPath), 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (receipt) {
      if (receipt.fingerprint !== prepared.fingerprint || !draft.safeParse(receipt.draftUrl).success ||
          receipt.published !== false || receipt.persisted !== true ||
          (args.draftUrl && receipt.draftUrl !== args.draftUrl)) {
        return {ok:false,code:'RELEASE_DRAFT_CONFLICT',inspectionRequired:true};
      }
      return {ok:true,code:'RELEASE_DRAFT_SAVED',draftUrl:receipt.draftUrl,mode:'draft',published:false,persisted:true,
        receiptOnly:true,replayed:true,designContext:prepared.designContext};
    }
    const existing = journal[releaseKey];
    if (existing && !existing.draftUrl) return {ok:false,code:'DRAFT_CREATION_UNCERTAIN',inspectionRequired:true,message:'Check the new listing before retrying.'};
    if (existing?.draftUrl && args.draftUrl && existing.draftUrl !== args.draftUrl) return {ok:false,code:'RELEASE_DRAFT_CONFLICT',draftUrl:existing.draftUrl};
    if (!args.draftUrl && !existing) {
      if (prepared.classification !== 'Original') return {ok:false,code:'CLASSIFICATION_REQUIRED',message:'A new listing requires an explicit Original classification.'};
      journal[releaseKey] = {status:'started',fingerprint:prepared.fingerprint};
      await this.#writeJournal(journal);
      const created = await this.#execute('createDraft', {
        profile: prepared.upload.profile.file, rawFiles: prepared.rawFiles,
        classification: prepared.classification, title:prepared.upload.model.title
      });
      if (!created.ok || created.persisted !== true || !draft.safeParse(created.draftUrl).success) {
        return {ok:false,code:'DRAFT_CREATION_UNCERTAIN',inspectionRequired:true,result:created,published:false};
      }
      journal[releaseKey] = {status:'active',fingerprint:prepared.fingerprint,draftUrl:created.draftUrl,initialFiles:true};
      await this.#writeJournal(journal);
    }
    args.draftUrl ??= journal[releaseKey].draftUrl;
    const draftKey = 'release-draft-' + sha(args.draftUrl).slice(0, 32);
    const draftStore = await this.#journal();
    if (draftStore[draftKey] && draftStore[draftKey].fingerprint !== prepared.fingerprint) return { ok: false, code: 'RELEASE_DRAFT_CONFLICT', draftUrl: args.draftUrl, message: 'This draft already has receipts for a different handoff. Reconcile the existing draft before replacing its release.', inspectionRequired: true };
    draftStore[draftKey] = { fingerprint: prepared.fingerprint, status: 'active' };
    draftStore[releaseKey] ??= {fingerprint:prepared.fingerprint,draftUrl:args.draftUrl,status:'active'};
    await this.#writeJournal(draftStore);
    const prefix = 'release-' + sha(args.draftUrl + prepared.fingerprint).slice(0, 32);
    const steps = [
      { name: 'model', operation: 'fillModelInfo', args: prepared.upload.model },
      ...prepared.upload.images.filter(a => a.slot !== 'print_profile').map(a => ({ name: a.slot, operation: 'uploadImage', args: a })),
      ...(draftStore[releaseKey].initialFiles ? [] : [{ name: 'profile-file', operation: 'uploadPrintProfile', args: { file: prepared.upload.profile.file } }]),
      { name: 'profile-copy', operation: 'fillPrintProfile', args: { title: prepared.upload.profile.title, description: prepared.upload.profile.description } },
      ...prepared.upload.images.filter(a => a.slot === 'print_profile').map(a => ({ name: a.slot, operation: 'uploadImage', args: a })),
    ];
    for (const step of steps) {
      const current = await inspectRelease(args, p => this.#file(p));
      if (!current.ok || current.fingerprint !== prepared.fingerprint) return { ok: false, code: 'RELEASE_CHANGED_DURING_UPLOAD', step: step.name, draftUrl: args.draftUrl, inspectionRequired: true, result: current, published: false };
      const idempotencyKey = `${prefix}-${step.name}`;
      let result;
      if (['uploadImage', 'uploadPrintProfile'].includes(step.operation)) {
        if (step.name === 'print_profile' && draftStore[releaseKey].initialFiles) {
          result = await this.#upload('uploadImage', { ...step.args, draftUrl:args.draftUrl, idempotencyKey, replaceAutomaticCover:true });
        } else {
          result = await this.#call(step.operation, { ...step.args, draftUrl: args.draftUrl, idempotencyKey });
        }
      } else {
        const store = await this.#journal();
        const prior = store[idempotencyKey];
        if (prior?.status === 'complete') continue;
        if (prior) return { ok: false, code: 'UPLOAD_STATE_UNCERTAIN', step: step.name, draftUrl: args.draftUrl, inspectionRequired: true };
        store[idempotencyKey] = { status: 'started', operation: step.operation };
        await this.#writeJournal(store);
        result = await this.#call(step.operation, { ...step.args, draftUrl: args.draftUrl });
        if (result.ok) result = await this.#call('saveDraft', { draftUrl: args.draftUrl });
        if (result.ok && result.persisted !== true) result = { ok: false, code: 'SAVE_NOT_VERIFIED', message: 'Draft persistence was not verified.' };
        store[idempotencyKey] = { ...store[idempotencyKey], status: result.ok && result.persisted === true ? 'complete' : 'uncertain' };
        await this.#writeJournal(store);
      }
      if (!result.ok) return { ok: false, code: 'RELEASE_UPLOAD_STOPPED', step: step.name, draftUrl: args.draftUrl, result, published: false };
    }
    let saved = await this.#call('saveDraft', { draftUrl: args.draftUrl });
    if (saved.ok && (draftStore[releaseKey].initialFiles || prepared.upload.model.communityPost || prepared.upload.model.richText)) {
      saved = await this.#execute('verifyRelease', { draftUrl:args.draftUrl, upload:prepared.upload, rawFiles:prepared.rawFiles });
    }
    if (saved.ok && saved.persisted !== true) return { ok: false, code: 'SAVE_NOT_VERIFIED', draftUrl: args.draftUrl, published: false };
    if (saved.ok) {
      const completed = await this.#journal();
      completed[draftKey] = { ...completed[draftKey], status: 'complete' };
      completed[releaseKey].status = 'complete';
      await this.#writeJournal(completed);
      await writeFile(savedPath,JSON.stringify({fingerprint:prepared.fingerprint,draftUrl:args.draftUrl,published:false,persisted:true,mode:'draft',savedAt:new Date().toISOString()},null,2),{flag:'wx'});
    }
    return { ...saved, code: saved.ok ? 'RELEASE_DRAFT_SAVED' : saved.code, mode: 'draft', published: false, designContext: prepared.designContext, modelReviewRepeated: false };
  }
  async #call(name, input) {
    try {
      if (!TOOL_SCHEMAS[name]) throw new ToolError('UNKNOWN_TOOL', 'Unknown MakerWorld tool.');
      const args = TOOL_SCHEMAS[name].parse(input);
      // Both accepted spellings address the same draft and must share receipts.
      if (args.draftUrl) args.draftUrl = args.draftUrl.replace(/\/$/, '');
      if (name === 'createReleaseHandoff') return await createReleaseHandoff(args, p => this.#file(p));
      if (name === 'inspectRelease') return await inspectRelease(args, p => this.#file(p));
      if (name === 'publishRelease') return await this.#publish(args);
      if (name === 'uploadRelease') return await this.#release(args);
      if (name === 'connectionStatus') {
        if (args.workspaceRoot !== undefined) {
          const next = await realpath(args.workspaceRoot);
          if (!(await stat(next)).isDirectory()) throw new ToolError('INVALID_WORKSPACE', 'Workspace must be an existing directory.');
          if (next !== this.#root && this.#adapter) {
            if (this.#adapter.status().serverConnected) throw new ToolError('WORKSPACE_LOCKED', 'This connector already has a connected workspace. Restart the tool server to select another.');
            await this.#adapter.close(); this.#adapter = undefined;
          }
          this.#root = next;
        }
        const adapter = await this.#driver();
        if (args.connect) await adapter.connect();
        return { ok: true, code: 'CONNECTION_STATUS', workspaceRoot: this.#root, ...adapter.status() };
      }
      if (name === 'validateSubmission') {
        const manifest = await this.#file(args.manifestPath);
        if (this.runValidator) return await this.runValidator(manifest, args.ready ?? false);
        const validator = fileURLToPath(new URL('../skills/makerworld-release/scripts/validate_submission.py', import.meta.url));
        const commandArgs = [validator, manifest, '--json', ...(args.ready ? ['--ready'] : [])];
        let stdout;
        try { ({ stdout } = await exec(this.python, commandArgs, { timeout: 120000, maxBuffer: 4 * 1024 * 1024, windowsHide: true })); }
        catch (error) {
          if (![1, 2].includes(error.code) || !error.stdout) throw new ToolError('VALIDATOR_UNAVAILABLE', 'Configure MAKERWORLD_PYTHON with Python 3 and Pillow.');
          stdout = error.stdout;
        }
        const report = JSON.parse(stdout);
        return { ok: report.errors === 0 && (!args.ready || report.blockers === 0), code: report.status === 'offline_checks_passed' ? 'OFFLINE_CHECKS_PASSED' : 'SUBMISSION_INCOMPLETE', report };
      }
      if (name === 'uploadImage' || name === 'uploadPrintProfile') return await this.#upload(name, args);
      return await this.#execute(name, args);
    } catch (error) {
      return { ok: false, code: error instanceof z.ZodError ? 'INVALID_ARGUMENTS' : error.code || 'TOOL_FAILED', message: error instanceof z.ZodError ? error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ') : String(error.message).slice(0, 1000) };
    }
  }
  async close() { await this.#queue; if (this.#adapter) await this.#adapter.close(); }
}
