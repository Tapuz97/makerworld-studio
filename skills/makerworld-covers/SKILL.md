---
name: makerworld-covers
description: Create coordinated desktop and mobile MakerWorld thumbnails from user print photos with themed backgrounds and minimal model titles. Use for web and app covers, hero artwork and requested community graphics.
---

# MakerWorld covers

Create two independently composed covers for the same product by default. For a partial request or publisher repair, create only the missing format and preserve the existing selection. For standalone requests, return the requested artwork locally. For a release, take the model title, verified benefit, revision and source photographs from the publisher. Leave upload actions to `makerworld-publish_wf`.

## Set the art direction

1. Read the saved [design context](../makerworld-release/references/design-context.json) and [image requirements](../makerworld-release/references/platform-requirements.md). Use the established account style and the publisher's current slot requirements. Check current official guidance when preparing a release independently.
2. Inspect the user's photos. Select a clear complete view of the finished print that shows what it does. A faithful studio edit can serve as the reference if its original is traceable. Match the approved revision, material, proportions, assembly and color regions. Keep the complete model or set visible.
3. Pick one visual idea tied to the model's purpose. Use a polished, theme-specific background with contrasting tones, subtle depth, controlled lighting and space around the subject. A spool can use restrained sweeping curves and a colored rim light to suggest winding. Keep the print dominant and the scene uncluttered.
4. Use a short, readable product title. Add a few words about a verified benefit only when it helps explain the model. For a customizable spool, **Spool / Reel** with **Custom size** communicates the feature across uses. Avoid unsupported claims, busy graphics, extra badges, watermarks and all image-type labels. Preserve physical lettering.

## Compose each version

| Destination | Preferred export | Composition |
| --- | --- | --- |
| `web_cover` | 1600 × 1200, 4:3 | Place the model prominently with a short headline in adjacent negative space. |
| `app_cover` | 1200 × 1600, 3:4 | Recompose vertically with the headline above or below the model and generous edge clearance. |

These pixel sizes are working defaults. Verify the current ratios, file formats and size limits. Produce both versions by default even when the independent app cover is optional. For requested community artwork, check the composer independently and use a separate composition suited to the post.

Use built-in ImageGen. Inspect unseen local references with `view_image`. Call `image_gen__imagegen` separately for each layout with absolute `referenced_image_paths` and `transparent_background: false`. For conversation-only sources use the smallest applicable `num_last_images_to_include` instead. Identify the actual print as the product reference and any approved cover as style guidance only. Use the same palette, title and lighting across layouts. Compose the portrait version from the reference with its own framing. Avoid stretching or cropping the landscape result.

Adapt this prompt for each slot.

> Create a [ratio and orientation] product cover using the supplied print photo as the physical reference. Show the complete [model] prominently, preserving every visible part, proportion, opening, material and color. Use [theme and palette] with directional light, subtle depth and a clean backdrop. Place the exact headline “[title]” in [position] with strong contrast and generous margins. [Optional verified benefit.] Keep the entire print clear of text. Use only the specified copy and existing physical lettering. Add no logos, labels, watermarks or unrelated objects.

## Check and deliver

- Follow the ImageGen output instructions, including `generatedImage(result)` where supported. Copy selected files from the tool's saved output into the project. Use ImageGen for visual corrections. Verify the actual aspect ratio, format, pixel dimensions and byte count of each finished file.
- Inspect each requested cover at full size and in thumbnail previews. Confirm the subject is recognizable, the title is spelled correctly and legible, and no edges or parts are cut off. Compare the product directly against the original photograph. Regenerate any failed layout using a targeted correction.
- Preserve originals. Save distinct exports such as `cover_web_4x3.png` and `cover_app_3x4.png` in `<ModelName>_Upload/Images/` for a release. Follow the [manifest format](../makerworld-release/references/manifest-format.md). Record each assignment with a unique ID, `../Images/<filename>`, slot, `kind: artwork`, source photo ID, angle, revision and actual visual checks. Reuse original source records and SHA-256 hashes. Record the source-to-cover mapping in the image inventory. Keep cover artwork out of the real-life and print-profile evidence slots.
- When a manifest exists, run `python "<skills>/makerworld-release/scripts/validate_submission.py" "<package>/text/Submission manifest.json" --json` with Python 3 and Pillow, substituting actual paths. Fix image errors and report missing inputs. Return both files and their destination mapping to the publisher.
