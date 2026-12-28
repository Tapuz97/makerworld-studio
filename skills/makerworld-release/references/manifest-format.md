# Submission manifest v1

Use one UTF-8 JSON manifest per listing and one `print_profiles` entry per actual uploaded 3MF. Prefer named plates within a single profile for related variants, following the current MakerWorld guidance. Use the exact `Images/`, `stl3mf/` and `text/` subdirectories under `<WorkingDirProject>/<ModelName>_Upload/`, following the [upload package contract](upload-package.md). Store the manifest at `text/Submission manifest.json`. Resolve package paths against that manifest directory: `../Images/<filename>` for images, `../stl3mf/<filename>` for STLs/3MFs, and bare filenames for text files. External absolute paths are reserved for historical/source provenance. Set `model.description_file` to `model_titleDescription.txt` and `community.post_file` to `community_post.txt`. The combined title/description TXT has labelled sections: supply only the description body when filling the description field. Keep its title and community text synchronized with the manifest.

## Structure

| Field | Format and meaning |
|---|---|
| `schema_version` | Integer `1`. |
| `model` | Object. Text fields are `name`, `category` (complete selected path), `description_file`, `classification`, `license` and `visibility`. `tags` and `source_urls` are lists of strings. `exclusive_program`, `handy_only`, `laser_cut` and `cyberbrick` are booleans. Use a null pending value for an unresolved field. Record owner decisions and conditional form details in `decisions` and the submission sheet. |
| `revision` | Object with a stable string `id` and `physical_test_status`. Use `pending` or `untested` until evidence exists. When verified, describe the actual test and any limitations. |
| `print_profiles` | List of objects with `name`, `file` (3MF), `description_file` (optional), `parts`, `printer`, positive numeric `nozzle_mm` and `layer_height_mm`, `material`, `filament_colors` (list of names) and `photo_asset_ids` (list of IDs). Parts have `name`, positive integer `quantity` and `stl` (path or null when omitted). |
| `raw_models` | Optional list of additional model downloads. For a MakerWorld customizer, record the OpenSCAD source as an object with `path` relative to the manifest, `sha256`, `revision` and `role`. Keep the printed profile revision and the calculator revision distinct when their outputs differ. The uploader uses declared part STLs and OpenSCAD files for Raw Model Files. |
| Profile revision fields | Each profile inherits `revision.id` unless it sets `revision_id`. For a combined profile, optional `plates` entries can specify a plate `name` and `revision_id`; photos may name that plate revision or the combined profile revision. Record `file_revision_id` for the checked 3MF when available. An explicitly unknown or different file revision blocks the profile. If the combined 3MF is pending, use `file: null` and record existing candidates separately. Colors and evidence follow the actual print profile. |
| Profile verification | Record `file_sha256` from the exact 3MF whose part geometry was checked and set `file_revision_verified` to true after that review. Set `colors_verified` to true after comparing the assigned materials and colors with the finished-print evidence. The optional ordered `filament_color_hex` list gives expected project-palette values such as `["#32383C", "#FFFFFF"]`. Leave unresolved values null or false in drafts. |
| Plate layout | For each declared `plates` entry supply `objects`, the number of model instances on that plate, in plate-number order. The validator compares these counts and the number of plates with Bambu metadata. If the file has no readable plate records or the manifest supplies no plate plan, record a manual check with `plate_layout_verified: true`. A manual check cannot override mismatched counts. |
| `source_photos` | List of original physical photographs. Each has a unique `id`, `path`, SHA-256 hex digest `sha256` and a descriptive `angle` such as `front overhead, open`. Reuse that source ID for derivatives. Keep the original file untouched. |
| `assets` | List of upload assignments. Each has a unique `id`, `path`, `slot`, `kind`, `source_photo_id`, `angle`, `revision`, `complete_model_verified`, `color_match_verified` and `all_parts_verified`. A field without a value can be null. Flags reflect an actual visual comparison. |
| `community` | Object with `inline_text` (actual text including line breaks, or null) and `post_file` (separate draft path, or null). The 500-character counter applies to `inline_text`. |
| `publication` | Optional production settings copied into the upload plan. Match the license and Exclusive choice to the model. Record reviewed guidelines, separately approved Exclusive agreement and applicable hardware. See [listing workflow](../../makerworld-listing/SKILL.md). |
| `decisions` | List of `{field, status, detail}` objects. Use `confirmed`, `not_applicable` or `pending`. Write a concrete explanation, including who or what can supply a missing value. |

Use `[]` for an empty list. Store the live upload steps, private draft link, publication authorization, conditional rights details and unconfirmed platform choices in the submission sheet. Additional manifest keys may record them, but the validator only evaluates the fields described here.

## Photo and file assignments

- Slots are `web_cover`, `app_cover`, `real_life`, `model_picture`, `print_profile` and `community`. Use a separate assignment with its own ID when the same file goes into two slots.
- Kinds are `original_photo`, `studio_edit`, `cad_preview` and `artwork`. A real-photo cover, including one with a designed background, includes its source ID. For the creator’s releases, assign qualified source-backed `studio_edit` images to the gallery and profile evidence slots. Keep originals as separate source files. Use `original_photo` for an actual original when explicitly selected. A design render can go in `model_picture`.
- For evidence `studio_edit` assignments, set `geometry_edited: false`, `geometry_preserved_verified: true`, `added_text: false` and `objects_only: true` after comparing the edit with its source. Keep `color_match_verified: true` and other completeness/component flags tied to what is actually visible. `generated: true` may describe the editing process and is not a rejection by itself. No added typography, arrows, badges, collages or branding; physical tag lettering stays. Preserve the source photograph's actual angle. Original photographs remain separately hash-bound. Use these edits only when allowed by current platform policy.
- For the required gallery, record three complete views with distinct original photographs and angles. Crops or alternate exports of one photograph share its source. Supplementary close-ups may set `complete_model_verified` to false. If publishing a permitted adjustment, preserve the original and identify the adjusted file separately.
- For each profile, link only the `print_profile` assignments for its revision. A reviewer confirms that the complete set of evidence shows the model, all profile components and matching filament colors. Set `all_parts_verified` on an assignment after checking that coverage across the linked set. Include a full view alongside any details.
- The 3MF check reads the ZIP and root model XML, checks build-item references, and reports root resource and build-item counts. For Bambu projects it also reads plate model-instance counts and the configured filament palette. The digest ties the reviewed revision to the exact file. Inspect geometry, object-to-filament assignments and visible colors in the actual project and photos; palette values alone cannot establish these.

## Run the checks

```text
python scripts/validate_submission.py "path/to/Submission manifest.json"
python scripts/validate_submission.py "path/to/Submission manifest.json" --ready --json
```

Use Python 3 with Pillow for image verification. Metadata and print-file checks can run without Pillow; image checks remain pending until a decoder is available. The script reads local files only. In JSON output, `errors` counts invalid supplied data, `blockers` counts pending input and `facts` records measured image sizes, decoded formats, photo counts and 3MF counts. The report names the affected field for each issue.

| Exit | Meaning |
|---|---|
| 0 | Draft validation has no invalid supplied data. With `--ready`, every offline check passes. |
| 1 | `--ready` found outstanding input or verification. |
| 2 | Malformed data, damaged files, missing referenced files, an exceeded form limit or another validation error. |

Text counters use UTF-16 code units, including whitespace, matching browser form counters. Image dimensions honor EXIF orientation. The independent portrait cover uses 3:4; the desktop cover uses 4:3. See [the observed field inventory](submission-fields.md) for limits and [image guidance](platform-requirements.md) for chosen export dimensions. The helper reports files in the decimal/binary 30 MB boundary band for a live uploader check. Photo/angle/revision review belongs to preparation and is saved with the current revision; a passing offline result alone does not establish that review. Routine uploading reuses the recorded review for unchanged files and checks the current form without restarting geometry, photo or account/style review.
