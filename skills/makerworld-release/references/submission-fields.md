# MakerWorld submission fields

Observed in the model uploader. The newer creator-center editor uses separate Files, Model Information, Profiles & Materials and Publish Model steps. Check which flow is currently active. This is a dated field snapshot; the upload workflow can verify live counters and conditional fields without repeating account/style calibration or unchanged-model reviews. Reference entry: https://makerworld.com/en/my/models/publish. Image rules are in [platform requirements](platform-requirements.md).

## Input inventory

Collect these from the current project before asking the user for anything already in the files:

- Approved revision and physical print feedback; measured geometry and slicer checks separately.
- Complete 3MF, printer/nozzle/process/material/colors, part quantities, object overrides, plate layout, assembly and optional test files.
- Upstream author/model URLs and license where adapted. Original source STLs with empty metadata do not establish authorship. A remix needs actual attribution and a permitted license.
- Owner's visibility, Bambu Handy restriction and Exclusive Program decision. For an ordinary/manual-license upload, collect license/redistribution/commercial/adaptation choices. For an authorized Exclusive flow, record the resulting site-selected license and rights rather than repeatedly asking for an independent license decision. Do not treat ordinary form defaults as permission.
- Original complete print photos from distinct views, photo-to-revision and color mapping; final artwork sources and chosen export sizes. Ask for missing physical views instead of fabricating them.
- Publication scope: local preparation, uploaded private dry run, or actual publishing. Preparing files alone does not authorize publishing.

## Upload and model information

| Field / section | Observed requirement or behavior | Expected output |
|---|---|---|
| Print profile / 3MF upload | Choosing a profile requires uploading a 3MF before Next | Exact tested filename, revision and archive/part verification |
| CyberBrick | Yes/No in initial flow | Explicit applicability |
| Original / Remix / Share | Original and Remix selectable; Share disabled in this flow | Classification and sources; pending when authorship unknown |
| Raw Model Files | Optional separate upload; native files and common 3D formats, ZIP and 3MF accepted | STL/native filename list, quantities, intended download/open-source state |
| Laser & Cut model | Required Yes/No, Yes links a model | Explicit applicability/link |
| Web/App cover | Required 4:3, JPG/GIF/PNG, <=30 MB | Named file and real-photo source |
| App cover | Optional independent 3:4 cover, prioritized in app | Named portrait file if requested |
| Model video | Optional; max 30 seconds, MP4/MOV recommended | File/duration or not included |
| Real life photos | Required >=3 photos covering 3 views, max16 | Ordered source-photo evidence mapping, using originals or qualified text-free object-only studio edits; retain preparation completeness/revision checks |
| Model Pictures | Optional max16, PNG/JPG/WebP/GIF <=30 MB each, 4:3 recommended | Supplementary images/renders clearly identified |
| Model Name | Required; visible 50-character counter | Final title with character count |
| Category | Required hierarchical selector | Full category path and selected leaf; Tools > Organizers observed |
| Tags | Optional. A newer editor enforced 10 tags. Check the current counter and per-tag limit before submitting. | Relevant tag list, not keyword stuffing |
| License | Required | Owner-selected ordinary license, or actual resulting license from authorized Exclusive flow |
| License rights | Adaptations; commercial use; sharing/redistributing; Handy-only printing | Explicit selected/derived answers; ordinary defaults do not establish a decision |
| Visibility | Public/Private required | Publication target and dry-run state distinguished |
| Description | Required rich-text editor | Native Markdown source file; verify rendered headings/lists when entering it. Markdown paste can appear literally |
| Community Post | Conditional on Public; enabling opens an inline textbox with 500-character counter | Separate <=500-character inline launch text, save the intended inline post in the draft for a public launch when requested |
| Documentation | Optional Assembly Guide and Other files | Exact files or not included; accepted types/size not verified |
| Exclusive Model Program | Optional checkbox with agreement | Explicit owner decision; do not enroll during dry run |
| Bill of Materials | Optional checkbox | Purchased hardware list/links when relevant; printed-parts inventory separately |

License selector default observed: Standard Digital File License, adaptations/commercial/redistribution/Handy-only all No. This is a UI observation, not a recommendation or evidence of the owner's preference. Provenance and applicable upstream terms must be resolved before submission.

## Print Profile Information

| Field / section | Observed requirement or behavior | Expected output |
|---|---|---|
| Bambu Studio File | Required 3MF; Replace File available | Tested complete filename and revision |
| Print Profile Name | Required; 60-character counter; default generated from settings | Short meaningful profile title with count |
| Print Profile Pictures | >=1 actual printed-model photo required; max37 shown in this flow | Complete current set and matching colors; select cover deliberately |
| Print Profile Description | Rich-text editor, optional in observed form | Orientation, supports, object overrides, material, assembly/fit notes relevant to profile |
| Printer Compatibility Check | Automatic checkbox suggestions after upload; source printer checked/disabled | Review enabled targets; distinguish platform compatibility from physical testing |
| Print Plates | Auto-generated plate previews | Reconcile number of plates, objects and quantities |
| Guidelines acknowledgment | Checkbox before Publish | Read current guidelines; owner authorization as applicable, never tick during dry run |
| Previous / Save to draft / Publish | Save without publishing supported | Saved private draft URL and observed persistence, or explicit last verified step |

Print-profile policy link: https://wiki.bambulab.com/en/makerworld/tutorials/print-profile-upload. Automatic suggestions are not certification for another printer, material or nozzle. A cover automatically carried into profile pictures is not sufficient evidence just because the UI counts it.

The linked guidelines recommend putting variants on separate named plates in a single profile. Splitting required components of one model across profiles is prohibited; a variant can be a separate profile, but named plates are preferred. Avoid publishing both a combined collection and redundant split profiles. This recommendation supersedes a convenience-based assumption that one profile per case is always preferable.

For an owner-authorized program choice, verify current terms and the resulting license. Official [Exclusive Model guidance](https://wiki.bambulab.com/en/makerworld/tutorials/exclusive-model-guideline), identifies Standard Digital File and MakerWorld Exclusive licenses for Exclusive uploads; do not state that only one named license is mandatory or that program acceptance is guaranteed.

## Expected deliverables and handoff

For every upload-preparation request, follow the [upload package contract](upload-package.md). Use `<WorkingDirProject>/<ModelName>_Upload/` with the exact subdirectories `Images`, `stl3mf` and `text`: all applicable image sizes, neutral-background photo re-renders, gallery/profile/community images and clearly named originals in `Images/`; all STLs and complete sliced 3MFs in `stl3mf/`; exact `model_titleDescription.txt` and `community_post.txt`, profile title/description, every other text-entry field, documentation, `Submission sheet.md`, `Submission manifest.json`, image inventory/provenance and verification results in `text/`. Manifest paths resolve from `text/`: images use `../Images/`, print files use `../stl3mf/`, and neighboring text files use bare filenames. Map files to actual upload destinations and keep pending inputs visible. Use the canonical TXT handoff files rather than requiring the user to reconstruct or rename Markdown drafts.

The bundled makerworld-publish_wf workflow performs authorized website operations. Record date, account, saved draft URL, uploaded files, accepted steps and untested steps in its receipt. Saving an unpublished draft is the default; publication requires an explicit user request. A saved draft is an external artifact and must be disclosed. Keep the reusable design context and file-bound preparation results in the [handoff](preparation-handoff.md); uploading does not restart release preparation.
