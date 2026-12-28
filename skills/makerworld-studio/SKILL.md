---
name: makerworld-studio
description: Clean up and re-render user photographs of actual 3D prints in a neutral professional studio. Use for MakerWorld real-life galleries, print-profile evidence or standalone product photo cleanup with faithful geometry, texture and color.
---

# MakerWorld studio photographs

Work from the user's actual print photos. For publisher repairs, reuse qualifying selected photos and generate only missing views. Keep previously accepted evidence. For a standalone edit, deliver the requested views locally. For a release, use the publisher's selected revision and package, and return the reviewed images and their source records. Leave upload actions to `makerworld-publish_wf`.

## Choose the photographs

1. Read the saved [design context](../makerworld-release/references/design-context.json) and [image requirements](../makerworld-release/references/platform-requirements.md). Reuse the account style. For a release, use current official guidance and the uploader limits checked by the publisher. Verify them when working independently on a release.
2. Inspect the original photos and identify the print, actual viewing angle, visible parts, assembly state and colors. Match them against the selected model and profile. Record the user's print confirmation separately from what the photograph shows.
3. For a new listing, select three distinct original angles showing the entire finished model or set, subject to current rules. Use details as extras. For each print profile, select a full view and enough additional photos to show every supplied component and the profile's filament colors. A qualifying view can serve both slots.
4. Reuse eligible edits when their source, revision and visual checks still match. If material is missing, finish the supported views and identify the exact missing coverage. Alternate crops, synthetic viewpoints, CAD previews and cover artwork cannot supply an additional real view.

## Edit each original

Use the built-in ImageGen tool. Inspect each local source with `view_image` if unseen. Call `image_gen__imagegen` once per view with `referenced_image_paths` containing the absolute path of that single original and `transparent_background: false`. For a conversation-only source, use the smallest applicable `num_last_images_to_include` instead and identify the exact photo to edit. If the source is unavailable, request it. Follow the tool's output instructions, including `generatedImage(result)` where supported. Copy the selected generated file into the project from the tool's saved output. Use ImageGen for any further visual changes.

Adapt this prompt to the actual print and its visible details.

> Edit this photograph of the finished print. Keep the camera angle, perspective, proportions, silhouette, openings, component count, position and assembly exactly as photographed. Preserve the actual filament colors, surface finish, visible layer lines, seams, fasteners and physical lettering. Remove the surrounding desk, hands and unrelated clutter. Place only the photographed print on a seamless neutral studio surface with soft diffused light, a subtle tonal gradient and natural contact shadows. Frame the whole print with breathing room. Keep fine texture sharp and the material recognizable. Add no typography, graphics, branding, props, borders or image labels.

## Review and deliver

- Compare the source and edit at full size. Check openings, edges, joints, orientation, component count, lettering, layer texture and each color region. Check the entire frame for clipping and overlays. Retry drift from the original with a specific correction. If fidelity still fails, use a qualifying original or flag the gap.
- Confirm current policy for edited evidence. If uncertain, use qualifying originals. Preserve provenance in records and filenames.
- Preserve originals byte-for-byte. Use separate names such as `front_original.jpg` and `front_studio.png` with actual file extensions. For a package, copy originals and edits to `<ModelName>_Upload/Images/`. Prefer 4:3 when the entire print fits. Preserve source framing where needed. Check actual dimensions, decoded format and size against the destination.
- Follow the [manifest format](../makerworld-release/references/manifest-format.md). In `text/Submission manifest.json`, link each `source_photos` entry by ID, original SHA-256, angle and `../Images/<filename>`. Reuse existing IDs for identical sources. Record separate `assets` IDs for `real_life` and `print_profile` assignments, even for one shared image. Link the latter to the matching profile.
- Classify edits as `studio_edit` and original files as `original_photo`. Record `source_photo_id`, angle, revision and actual completeness, component and color checks. For a verified studio edit set `generated: true`, `geometry_edited: false`, `geometry_preserved_verified: true`, `added_text: false` and `objects_only: true`. Check all-parts coverage across the linked profile set.
- When a manifest exists, run `python "<skills>/makerworld-release/scripts/validate_submission.py" "<package>/text/Submission manifest.json" --json` with Python 3 and Pillow. Resolve placeholders to actual paths. Fix image errors, report remaining gaps and leave full readiness checks to the publisher.
