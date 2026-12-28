---
name: makerworld-publish_wf
description: Coordinate a MakerWorld release from a project, photos or prepared package. Use for creating an unpublished draft, continuing a named draft or explicitly publishing a model to production with its profile, raw files, rights and community post.
---

# Publish a MakerWorld model

Infer the requested outcome from the current task. Preparation stays local. A request to upload or save a draft creates an unpublished draft. An explicit request to publish this model authorizes production. Honor specific project restrictions, including any required owner review. Never submit a test listing to verify the plugin.

## Resolve the project

1. Find the approved revision, actual print evidence, settings, assembly, source attribution, previous decisions, package and existing draft or public URL. Follow [context selection](../makerworld-release/references/preparation-handoff.md#saved-design-context). Use the existing release snapshot or user-level settings, then [starter defaults](../makerworld-release/references/design-context.json). Use the current project files, measured results and owner decisions first. Inspect current platform requirements for the project. Honor the actual editor counters and controls. Check new uploads and existing listings separately. Keep prototypes local until a release is requested or the project is complete. Check if the target already exists. Update only the requested listing. A public listing edit is different from a new release.
2. Call `connectionStatus({workspaceRoot: absoluteProjectDirectory})`. For an existing handoff use `inspectRelease({handoffPath})`. Reuse verified inputs. When preparation is missing, continue through the relevant skills automatically as part of the authorized task. A changed file requires reconciliation against the approved revision. Preserve user changes and prior receipts.
3. Determine the requested destinations and explicit files or text. Check the user's current selection first, then verified workflow outputs, the active manifest, upload plan, handoff and existing listing. For an edit, count existing verified remote slots that the user intends to retain. Check the target revision and evidence for each artifact. For a partial edit, limit generation to affected or required missing slots.

## Check dependencies before generating anything

Run the read-only [artifact preflight](scripts/check_artifacts.py) from this skill directory with Python 3 and Pillow. Use it before creating a package, even if a previous preparation passed. For a new project the text directory may be absent. For an existing package use its actual text directory.

```text
python scripts/check_artifacts.py "<project>/<ModelName>_Upload/text"
python scripts/check_artifacts.py "<project>/<ModelName>_Upload/text" --selection "<selected files.json>"
```

Exit code 0 means all selected files are available, 1 routes missing or questionable items, and 2 means the input needs correction. Read the JSON for each group and use its workflow field to route unresolved items. The optional selection is a partial upload plan. Use the explicit files and text from the user. For example, `{"images":[{"slot":"web_cover","files":["C:/project/cover.png"]}],"model":{"description":"Approved copy"}}`. Paths are absolute or relative to the text directory. An explicit slot replaces that slot's previous selection. Preserve any usable items within it. For selected text files use `description_file` under `model` or `profile`, or `community.post_file`. Use `--web-only` for an explicitly requested desktop-only release. Use `--no-community` if the user opted out of the separate post. For a partial public edit compare the report with the retained live fields before routing. Keep the report local.

Check **studio, covers and listing independently**. The report is an availability and integrity check. Distinguish verified geometry, slicer results, printed feedback and live platform status. Check the actual print profile against the photo evidence. Preserve original files, approved edits, and prior revisions. A pass requires either prior successful work whose outputs are still available for this revision, or usable user-selected artifacts for the same destinations. Confirm any missing visual, provenance, content and rights checks using existing evidence and the actual artifacts. A past success label or filename alone is insufficient. Accept qualifying original photos and supplied copy without a creative rerun. Resolve missing metadata from existing sources. Reconcile changed hashes or conflicting revisions before replacing a file or handoff.

| Dependency | Verify | If missing or unusable |
|---|---|---|
| Studio | Real-life gallery with distinct views and matching profile evidence. Verify photographs, actual print and source mapping. | Invoke [makerworld-studio](../makerworld-studio/SKILL.md) for the missing views or profile coverage. Reuse suitable photos across both slots. |
| Covers | Desktop 4:3 and requested mobile 3:4 files. Check subject, cropping and legibility. | Invoke [makerworld-covers](../makerworld-covers/SKILL.md) for the missing format only. Preserve the approved companion cover. |
| Listing | Model and profile title and body, category, applicable parts, rights and required platform fields, plus the requested community copy. | Invoke [makerworld-listing](../makerworld-listing/SKILL.md) for gaps only. Preserve exact supplied wording and confirmed choices. |

For every unresolved dependency, read and **execute** its linked skill in this run. Supply the approved inputs, missing destinations and usable outputs to keep. If an input is genuinely unavailable, complete other independent work and identify the precise gap. Refresh the manifest and plan with chosen artifacts, then repeat the preflight. Continue once all applicable dependencies pass. For changed package metadata, reconcile the affected assignments first. Do not regenerate accepted copy when only image mappings changed. If a verified remote slot is retained, document the observed evidence and use the existing-listing browser flow. Never create duplicate uploads to satisfy a local check.

**SCAD is optional.** Skip it for ordinary models. Only when the user requests a customizer or the selected release includes one, reuse the approved source or invoke [makerworld-scad](../makerworld-scad/SKILL.md) to create or repair it. A missing SCAD file, test report or workflow pass never blocks a non-parametric release. Exclude unrelated historical sources. Verify the exact SCAD if actually uploading it.

## Prepare and verify

Use [makerworld-release](../makerworld-release/SKILL.md) to assemble missing package records and the [package contract](../makerworld-release/references/upload-package.md) and [handoff format](../makerworld-release/references/preparation-handoff.md). Reuse one complete sliced 3MF with named plates where appropriate. Match profile photos to actual parts and colors. When selected, keep the customizable source under Raw Model Files. Include a separate community draft unless the user opted out. For a public launch include its short inline text unless the owner opted out. A standalone social post requires its own request.

Populate routine fields from the approved project and saved preferences. Use actual provenance for ownership. Resolve the owner’s actual license and program choice. Check the program choice, agreement authority and resulting rights separately. A preference alone cannot represent acceptance. Read and verify the profile guidelines before recording the review. Resolve any other available facts from the project, earlier decisions and live form. Ask only for a consequential missing choice, a genuinely missing source or a required approval. Complete independent work first.

Run `validateSubmission({manifestPath,ready:false})`. Fix errors. Keep actual readiness gaps visible. Generate the upload plan using the [plan builder](../makerworld-release/scripts/build_upload_plan.py) if missing, copy the context snapshot and set its account.handle to the verified owner handle for production, then call `createReleaseHandoff({manifestPath,uploadPlanPath,designContextPath})` and `inspectRelease({handoffPath})`. Use absolute paths. Revalidate with `ready:true` for production. The readiness check and live verification are both required.

## Transfer

Read [tool contracts](../makerworld-release/references/callable-operations.md) and [browser workflow](references/browser-workflow.md). Use `connectionStatus({workspaceRoot,connect:true})` and a read-only inspection to confirm the authenticated session. Handle a missing native extension through the supported Chrome browser skill if available. Follow its browser and file-upload instructions. Never start a second listing after a possible write.

- **Draft** — call `uploadRelease({handoffPath})` or include the exact `draftUrl` for a requested resume. Verify after reload, including community text and raw files. Record the URL, actual file counts, remaining fields and whether the result was a replay. A local receipt alone establishes historical persistence.
- **Production** — check the complete plan including `publication`, review permissions, current profile guidelines, license, applicable program, BOM and publication scope. Call `publishRelease({handoffPath,authorizePublication:true})` with the optional exact `draftUrl` for the native supported flow. Route catalog parts, documentation, additional profiles, special licensing or linked content through the browser workflow from the start. If an authorized Exclusive flow determines the license, record the resulting choice in the manifest and regenerate the handoff for that same draft before production. The native tool saves or reuses a draft, verifies it again and submits once. For form branches outside that flow, use the supported browser workflow from the verified editor, including the final review. Never issue a second submission after an ambiguous result.
- **Recovery** — reuse the exact fingerprint, draft URL and recorded checkpoints. Inspect any uncertain step before acting. A matching local receipt can be stale. Reopen the editor or check the creator center to establish the current outcome. Preserve the last observed result and stop on an unresolved conflict. Keep production actions separate from any verification-only run.

Report the package path, verified draft or model URL, actual saved/submitted/under-review/public state, evidence gaps and any remaining decision. Verify the published model and account, and test Customize on a published parametric listing. Distinguish a moderation acknowledgement from public availability.
