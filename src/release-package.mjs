import { createHash } from 'node:crypto';
import { readFile, writeFile, realpath, stat } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute, sep, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { imageSize } from 'image-size';

const text = limit => z.string().min(1).refine(s => s.length <= limit);
const rel = z.string().min(1).refine(s => !isAbsolute(s) && !/^[a-z]:|^[/\\]/i.test(s), 'Use a package-relative path');
export const uploadPlanSchema = z.object({
  model: z.object({ title: text(50), category: text(100).refine(s => !s.includes('>')), tags: z.array(text(100)).max(50), description: text(100000),
    richText: z.boolean().optional(), communityPost: text(500).optional() }).strict(),
  publication: z.object({
    license: text(160), exclusive: z.boolean(), exclusiveAgreementApproved: z.literal(true).optional(), profileGuidelinesReviewed: z.literal(true),
    parts: z.array(z.object({name: text(120), quantity: z.number().int().positive()}).strict()).max(100).optional(),
  }).strict().optional(),
  profile: z.object({ title: text(60), description: text(100000), file: rel }).strict(),
  images: z.array(z.object({ slot: z.enum(['real_life', 'model_picture', 'print_profile', 'web_cover', 'app_cover']), files: z.array(rel).min(1).max(37) }).strict()).max(5),
}).strict().superRefine((plan, ctx) => {
  const slots = plan.images.map(a => a.slot);
  if (new Set(slots).size !== slots.length) ctx.addIssue({ code: 'custom', message: 'Combine each image slot in one batch.' });
  for (const image of plan.images) if (image.files.length > (image.slot.endsWith('cover') ? 1 : image.slot === 'print_profile' ? 37 : 16)) ctx.addIssue({ code: 'custom', message: 'Image slot exceeds supported capacity.' });
});
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = (code, message) => Object.assign(new Error(message), { code });
const contextSchema = z.object({ id: z.string().min(1), version: z.union([z.string().min(1), z.number().int().positive()]) }).passthrough();
export const preparationSkill = fileURLToPath(new URL('../skills/makerworld-release/SKILL.md', import.meta.url));
function preparationRequired(reason) {
  return { ok: false, code: 'RELEASE_PREPARATION_REQUIRED', reason, skillPath: preparationSkill,
    preparationStarted: false, nextStep: 'Prepare missing outputs using the bundled skills. Reconcile changed files with the approved revision before rebuilding.' };
}
async function contained(root, filename) {
  const actualRoot = await realpath(root), actual = await realpath(filename);
  const r = relative(actualRoot, actual);
  if (r === '..' || r.startsWith('..' + sep) || isAbsolute(r)) throw fail('OUTSIDE_PACKAGE', 'Release paths must remain inside the package.');
  if (!(await stat(actual)).isFile()) throw fail('INVALID_RELEASE_FILE', 'Expected a regular release file.');
  return actual;
}
async function json(filename) { return JSON.parse((await readFile(filename, 'utf8')).replace(/^\uFEFF/, '')); }
function checkPublicationMapping(upload, manifest) {
  if (upload.model.communityPost !== undefined && upload.model.communityPost !== manifest.community?.inline_text) {
    throw fail('HANDOFF_MAPPING_MISMATCH', 'The inline post must match the manifest.');
  }
  if (upload.publication && (upload.publication.license !== manifest.model.license ||
      upload.publication.exclusive !== manifest.model.exclusive_program ||
      (manifest.community?.inline_text || undefined) !== upload.model.communityPost)) {
    throw fail('HANDOFF_MAPPING_MISMATCH', 'The publication choices and launch post must match the manifest.');
  }
  if (manifest.publication && JSON.stringify(upload.publication) !== JSON.stringify(uploadPlanSchema.shape.publication.parse(manifest.publication))) {
    throw fail('HANDOFF_MAPPING_MISMATCH', 'The production plan differs from the approved settings.');
  }
}
export async function createReleaseHandoff({ manifestPath, uploadPlanPath, designContextPath }, checkFile) {
  const manifest = await checkFile(manifestPath), base = dirname(manifest), root = dirname(base);
  if (dirname(base).endsWith('_Upload') === false || relative(root, base) !== 'text') throw fail('INVALID_PACKAGE_LAYOUT', 'Use <ModelName>_Upload/text/Submission manifest.json.');
  const planFile = await contained(root, await checkFile(uploadPlanPath));
  const contextFile = await contained(root, await checkFile(designContextPath));
  const upload = uploadPlanSchema.parse(await json(planFile));
  const context = contextSchema.parse(await json(contextFile));
  const manifestData = await json(manifest);
  if (!manifestData.model || !Array.isArray(manifestData.print_profiles)) throw fail('INVALID_MANIFEST', 'Missing prepared model/profile metadata.');
  checkPublicationMapping(upload, manifestData);
  const paths = new Set([manifest, planFile, contextFile]);
  for (const p of [upload.profile.file, ...upload.images.flatMap(a => a.files)]) paths.add(await contained(root, resolve(base, p)));
  // Reconcile prepared copy/mapping, without inspecting geometry or browsing account models.
  if (manifestData.model.name !== upload.model.title || manifestData.print_profiles.length !== 1 || manifestData.print_profiles[0].name !== upload.profile.title || resolve(base, manifestData.print_profiles[0].file) !== resolve(base, upload.profile.file)) throw fail('HANDOFF_MAPPING_MISMATCH', 'The upload plan must match the prepared manifest and its single complete profile.');
  for (const p of [manifestData.model.description_file, manifestData.print_profiles[0].description_file]) paths.add(await contained(root, resolve(base, p)));
  const supporting = [
    'community_post.txt', 'Submission sheet.md',
    manifestData.community?.post_file,
    manifestData.image_inventory_file, manifestData.print_verification_file, manifestData.evidence_audit_file,
    ...(manifestData.source_photos || []).map(a => a.path),
    ...(manifestData.assets || []).map(a => a.path),
    ...manifestData.print_profiles.flatMap(p => (p.parts || []).map(a => a.stl)),
    ...(manifestData.raw_models || []).map(a => a.path),
  ].filter(Boolean);
  for (const p of supporting) paths.add(await contained(root, resolve(base, rel.parse(p))));
  const files = [];
  for (const p of paths) files.push({ path: relative(base, p).split(sep).join('/'), sha256: hash(await readFile(p)) });
  const handoff = { schema_version: 1, manifest: relative(base, manifest).split(sep).join('/'), upload_plan: relative(base, planFile).split(sep).join('/'), design_context: { id: context.id, version: context.version, snapshot: relative(base, contextFile).split(sep).join('/') }, files, upload };
  const handoffPath = join(base, 'Release handoff.json');
  try { await contained(root, handoffPath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await writeFile(handoffPath, JSON.stringify(handoff, null, 2) + '\n');
  return { ok: true, code: 'RELEASE_HANDOFF_CREATED', handoffPath, mode: 'draft', files: files.length, designContext: handoff.design_context, uploaded: false };
}
export async function inspectRelease({ handoffPath }, checkFile) {
  try {
    const file = await checkFile(handoffPath), base = dirname(file), root = dirname(base);
    if (relative(root, base) !== 'text' || !root.endsWith('_Upload')) throw fail('INVALID_PACKAGE_LAYOUT', 'Expected <ModelName>_Upload/text/Release handoff.json.');
    const bytes = await readFile(file), handoff = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    if (handoff.schema_version !== 1 || !Array.isArray(handoff.files)) throw fail('INVALID_HANDOFF', 'Unsupported or incomplete release handoff.');
    const upload = uploadPlanSchema.parse(handoff.upload);
    const indexed = new Map();
    for (const entry of handoff.files) {
      const p = await contained(root, resolve(base, rel.parse(entry.path)));
      if (indexed.has(p)) throw fail('INVALID_HANDOFF', 'Duplicate release file entry.');
      if (!/^[a-f0-9]{64}$/.test(entry.sha256) || hash(await readFile(p)) !== entry.sha256) throw fail('RELEASE_CHANGED', `Changed prepared file: ${entry.path}`);
      indexed.set(p, entry.sha256);
    }
    const required = [handoff.manifest, handoff.upload_plan, handoff.design_context?.snapshot, upload.profile.file, ...upload.images.flatMap(a => a.files)];
    for (const p of required) if (!indexed.has(await contained(root, resolve(base, rel.parse(p))))) throw fail('INVALID_HANDOFF', 'Every upload input, manifest and context must be fingerprinted.');
    const plan = await json(resolve(base, handoff.upload_plan));
    if (JSON.stringify(uploadPlanSchema.parse(plan)) !== JSON.stringify(upload)) throw fail('RELEASE_CHANGED', 'Upload plan differs from the handoff.');
    const context = contextSchema.parse(await json(resolve(base, handoff.design_context.snapshot)));
    if (context.id !== handoff.design_context.id || context.version !== handoff.design_context.version) throw fail('RELEASE_CHANGED', 'Saved design context differs from the handoff.');
    const manifestData = await json(resolve(base, handoff.manifest));
    if (manifestData.model?.name !== upload.model.title || manifestData.print_profiles?.length !== 1 || manifestData.print_profiles[0].name !== upload.profile.title || resolve(base, manifestData.print_profiles[0].file) !== resolve(base, upload.profile.file)) throw fail('HANDOFF_MAPPING_MISMATCH', 'Prepared manifest and upload plan differ.');
    checkPublicationMapping(upload, manifestData);
    const supporting = ['community_post.txt', 'Submission sheet.md', manifestData.model.description_file, manifestData.print_profiles[0].description_file,
      manifestData.community?.post_file, manifestData.image_inventory_file, manifestData.print_verification_file, manifestData.evidence_audit_file,
      ...(manifestData.source_photos || []).map(a => a.path), ...(manifestData.assets || []).map(a => a.path),
      ...manifestData.print_profiles.flatMap(p => (p.parts || []).map(a => a.stl))].filter(Boolean);
    for (const p of supporting) if (!indexed.has(await contained(root, resolve(base, rel.parse(p))))) throw fail('INVALID_HANDOFF', 'Prepared metadata, source assets and raw models must be fingerprinted.');
    // Older handoffs bind the SCAD digest via the hashed manifest.
    const rawFiles = new Set();
    for (const item of [...manifestData.print_profiles[0].parts.filter(p => p.stl).map(p => ({path:p.stl})), ...(manifestData.raw_models || [])]) {
      const input = await contained(root, resolve(base, rel.parse(item.path)));
      if (!['.stl', '.scad'].includes(extname(input).toLowerCase())) throw fail('INVALID_RAW_MODEL', 'Expected a declared STL or SCAD source.');
      if (!indexed.has(input) && !item.sha256) throw fail('INVALID_HANDOFF', 'Raw models must be fingerprinted.');
      if (item.sha256 && hash(await readFile(input)) !== item.sha256) throw fail('RELEASE_CHANGED', 'Changed raw model: ' + item.path);
      rawFiles.add(input);
    }
    const profileBytes = await readFile(resolve(base, upload.profile.file));
    if (extname(upload.profile.file).toLowerCase() !== '.3mf' || profileBytes[0] !== 0x50 || profileBytes[1] !== 0x4b) throw fail('INVALID_3MF', 'Prepared profile must be a ZIP-based .3mf.');
    for (const group of upload.images) {
      const seen = new Set();
      for (const name of group.files) {
        const bytes = await readFile(resolve(base, name)), cover = group.slot.endsWith('cover');
        if (!['.jpg', '.jpeg', '.png', '.gif', ...(!cover ? ['.webp'] : [])].includes(extname(name).toLowerCase()) || bytes.length === 0 || bytes.length > 30000000) throw fail('INVALID_IMAGE', 'Unsupported or oversized prepared image.');
        const size = imageSize(bytes);
        if (!['jpg', 'png', 'gif', ...(!cover ? ['webp'] : [])].includes(size.type)) throw fail('INVALID_IMAGE', 'Unsupported decoded image type.');
        const [width, height] = [5, 6, 7, 8].includes(size.orientation) ? [size.height, size.width] : [size.width, size.height];
        if (cover && (group.slot === 'web_cover' ? width * 3 !== height * 4 : width * 4 !== height * 3)) throw fail('INVALID_COVER_RATIO', 'Prepared cover has the wrong displayed aspect ratio.');
        const digest = hash(bytes);
        if (seen.has(digest)) throw fail('DUPLICATE_FILES', 'Duplicate image contents within one upload slot.');
        seen.add(digest);
      }
    }
    return { ok: true, code: 'RELEASE_PREPARED', mode: 'draft', handoffPath: file, fingerprint: hash(bytes), designContext: handoff.design_context, designContextData: context, files: indexed.size,
      manifestPath: resolve(base, handoff.manifest), modelSettings: manifestData.model,
      rawFiles: [...rawFiles], classification: manifestData.model.classification,
      upload: { ...upload, profile: { ...upload.profile, file: resolve(base, upload.profile.file) }, images: upload.images.map(a => ({ ...a, files: a.files.map(p => resolve(base, p)) })) },
      publicationReadiness: 'Use the existing preparation report; draft transfer does not establish publication readiness.', modelReviewRepeated: false };
  } catch (error) {
    if (['OUTSIDE_WORKSPACE', 'OUTSIDE_PACKAGE'].includes(error.code)) throw error;
    return preparationRequired(String(error.message).slice(0, 600));
  }
}
