# One-time setup and release handoff

See [recorded demo calibration](demo-calibration.md) for the one-time checks and their limits.

## Saved design context

Use `design-context.json` and `style-guide.md` as starter defaults. Look for a user-level `.codex/makerworld/design-context.json` under the active user's home directory. Prefer a verified project snapshot for the current release and explicit user instructions over saved defaults. Reuse the creator's style across models. Refresh only for a requested change, missing or damaged context, or an observed mismatch. Store preferences in that user file only when requested. Keep account and program choices separate from authorization for an individual upload. Copy the context into the package and set `account.handle` to the verified MakerWorld handle without the @ prefix before production. Record the creator’s own preferences in that local copy and reuse it for unchanged releases. Keep the package and account settings outside the public plugin source.

For initial setup or an intentional context change, use representative demo files in an isolated local fixture/package. Confirm the preparation-to-upload handoff carries the title, descriptions, image destinations, profile file, context ID/version and file hashes. The plugin's `npm.cmd test` includes isolated demo/fixture coverage; record the actual checks and results rather than assuming a passing run. Demo files are not printable releases and must never enter a real listing. Existing account observations remain dated; passing an offline demo does not establish authenticated Chrome or live MakerWorld behavior.

## Per-release preparation

Preparation establishes content and evidence for the current approved revision once. Reuse project verification reports for unchanged files, preserving their hash/revision bindings. Changed geometry, photographs or profile files require relevant preparation updates; routine uploading does not repeat the engineering review.

Keep the usual package and evidence deliverables. Add these neighboring files in `text/`:

- `Design context.json`: copied snapshot of the saved design context, with its `id` and `version`.
- `Upload plan.json`: exact supported structured upload values and file destinations, already prepared for direct use by maintained tools.
- `Release handoff.json`: generated hash-bound handoff consumed by the upload plugin.

Example `Upload plan.json` shape:

```json
{
  "model": {
    "title": "Demo storage case",
    "category": "Organizers",
    "tags": ["storage"],
    "description": "Exact description body."
  },
  "profile": {
    "title": "Complete parts | 0.20 mm",
    "description": "Exact prepared print-profile description.",
    "file": "../stl3mf/Demo complete.3mf"
  },
  "images": [
    {"slot": "web_cover", "files": ["../Images/Demo web cover.png"]},
    {"slot": "real_life", "files": ["../Images/Original photo 01.jpg"]},
    {"slot": "print_profile", "files": ["../Images/Original photo 01.jpg"]}
  ]
}
```

This is a schema example, not a complete gallery or evidence claim. Use actual required photos, covers and profile files. Supported slots are `web_cover`, `app_cover`, `real_life`, `model_picture` and `print_profile`. The category is the unique selected leaf; retain its full hierarchy in the submission manifest/sheet. Use model.richText for Markdown headings, bold and lists. Keep the profile body plain text. Set model.communityPost to the intended inline text. See the listing skill for production fields.

Run `python scripts/build_upload_plan.py "<absolute manifest path>"` in the makerworld-release directory to preview the upload plan. Add `--write` to create it without overwriting a previous plan. It checks canonical titles, reads copy, groups manifest images, selects the category leaf and carries the inline post and optional publication object. Review the result and copy the bundled design context into the package.

Call maintained tools directly:

```javascript
createReleaseHandoff({
  manifestPath: "C:/project/Model_Upload/text/Submission manifest.json",
  uploadPlanPath: "C:/project/Model_Upload/text/Upload plan.json",
  designContextPath: "C:/project/Model_Upload/text/Design context.json"
})
inspectRelease({handoffPath: "C:/project/Model_Upload/text/Release handoff.json"})
```

Use the tool's exposed schema if it evolves. Do not parse backend implementation during routine preparation. The handoff format is:

```json
{
  "schema_version": 1,
  "design_context": {"id": "engineer101-makerworld-design", "version": 1, "snapshot": "Design context.json"},
  "manifest": "Submission manifest.json",
  "upload_plan": "Upload plan.json",
  "files": [{"path": "../Images/Demo web cover.png", "sha256": "<actual SHA-256>"}],
  "upload": {"model": {}, "profile": {}, "images": []}
}
```

`files` contains actual hashes for referenced upload files, the manifest, saved context, upload plan, both canonical description files, `community_post.txt` and `Submission sheet.md`. Creation and inspection also require/hash the manifest's declared `community.post_file`, `image_inventory_file`, `print_verification_file`, `evidence_audit_file`, `source_photos[].path`, `assets[].path` and `print_profiles[].parts[].stl`. This binds declared supporting reports, source evidence and raw downloads without rescanning every directory or reopening geometry. Extra undeclared documents are not automatically fingerprinted. Every path resolves from `text/`. Generated handoff hashes exclude the handoff itself; avoid self-referential inventories. Hashing a raw model or report does not mean the upload tool can upload it. Carry publication-readiness gaps in the manifest and reports; a passing transfer preflight proves file integrity and mapping, not physical fit, rights acceptance or photographic policy compliance.

## Transfer and authorization

This preparer performs no website uploads, draft saves, agreement acceptance or publication. A later authorized **MakerWorld Studio** invocation consumes the package, checks its paths/hashes and saves an unpublished draft by default. It uses the prepared context and results without reopening unchanged models or rechecking the creator's account style.

For a new listing, the authorized uploader calls `uploadRelease({handoffPath})` to create, save and verify an unpublished draft. For a specifically identified existing draft, it can supply the exact editor URL as `draftUrl`. Retry the same handoff against its recorded draft. The uploader transfers one complete profile, prepared fields and images, declared part STLs and OpenSCAD sources. The OpenSCAD file belongs under Raw Model Files for Customize. Record any unverified attachments or online customizer behavior separately. The [publishing workflow](../../makerworld-publish_wf/SKILL.md) handles additional fields and explicitly authorized production.

If preparation is missing, finish it within the authorized task and resume. Reconcile changed artifacts before replacing a handoff. Preserve receipts and resolve any prior write before retrying.
