---
name: makerworld-listing
description: Write or revise MakerWorld model and print-profile copy, titles, categories, tags, attribution, license fields, bills of materials and community posts in the creator's voice. Use for copy reviews and the listing portion of a local release.
---

# MakerWorld listing

Prepare the requested copy and field decisions. When invoked for missing fields, fill only those gaps and preserve the selected copy and decisions. Return standalone copy directly for a text-only request. For a release, use the active package provided by the release workflow. Leave upload, publication and artwork to their respective workflows.

## Establish the facts

- Read the saved [workshop style guide](../makerworld-release/references/style-guide.md) and active design context. Refresh account examples only for a requested style review, missing context or a demonstrated mismatch. Use the current project, approved revision, print report, evidence audit and the creator's feedback.
- Use the [field inventory](../makerworld-release/references/submission-fields.md) for form choices and observed limits. Check current counters during authorized form review. Distinguish physical tests, CAD measurements, slicer estimates and possible uses.
- Preserve the creator's edits and decisions outside the requested change. Check related fields for contradictions when the model, plate layout or part count changes.

## Write for a maker at the bench

Open with a short, playful line rooted in the actual problem. Follow with what the print does and how to use it. Prefer an everyday first-person voice, short emoji headings, bold controls and dimensions, and compact lists for steps. Close with an invitation to share a Make or colour combination. A brief Boost invitation is optional.

For a parametric design, compare relevant listings when establishing positioning. Name the general-purpose object and signal customization in the title. Introduce **Customize** early. Give the inputs, units, measurement method, generated parts and any bed-size constraint. Explain the fixed profile as a working example and distinguish printed sizes from calculated results.

A spool listing might open with “Three loose coils. Two sizes. One spool that does the maths for me. 🧵” Then explain how length, width and thickness determine the reel. Keep cable sleeves as the maker's example and mention other materials within the design's limits.

Write the profile title and description around the exact 3MF. Explain which plate to print, quantities, dimensions, printer, nozzle, filament, layer height, walls, infill, supports, orientation, overrides and relevant assembly details. State any matching parts or variant choices.

Write the community post separately. Lead with a first-person experience and one practical benefit. Invite readers to share their result. Keep the inline version within 500 UTF-16 units, including spaces and line breaks. A standalone post can be longer when requested.

## Complete the fields

- Choose a clear model title, full category path, unique leaf and relevant tags. Check the observed limits of 50 UTF-16 units for the model title, 60 for the profile title and 10 tags of up to 100 units each in the newer editor. A supplementary emoji can occupy two units.
- Record Original, Remix or Share from actual provenance. For adaptations, verify the source author, model URL, license and permission, then credit the source in the description and submission sheet. Flag unresolved attribution.
- Record visibility, CyberBrick, Laser & Cut, Handy-only, raw-file availability, documentation and video choices. Keep intended visibility separate from draft status.
- Record the owner’s actual program preference as intent. For an authorized Exclusive flow, record the actual selected license and resulting adaptation, commercial-use and redistribution rights. For ordinary licensing, use explicit owner choices. Mark unresolved values pending. Form defaults carry no owner decision.
- Separate printed quantities from the purchased bill of materials. For each purchased item, give its quantity, specification and verified link when available. Identify optional hardware and consumables. If the build uses printed parts alone, mark the purchased BOM inapplicable.

## Package and verify

For a release follow the [package contract](../makerworld-release/references/upload-package.md) and [manifest format](../makerworld-release/references/manifest-format.md). Write UTF-8 files under the active package's `text/` folder.

- Use `model_titleDescription.txt` and `print_profile_titleDescription.txt` with the prescribed title and description delimiters. Use `community_post.txt` for the post body alone.
- Synchronize copy, tags, BOM, rights and pending decisions with `Submission sheet.md` and `Submission manifest.json`. Preserve existing image, raw-model and profile mappings. Keep `community.inline_text` consistent with the intended inline post.
- Update the model and profile fields in `Upload plan.json` using the [handoff contract](../makerworld-release/references/preparation-handoff.md). Supply only the description bodies. For supported Markdown paragraphs, headings, bold and lists set `model.richText` to true. For plain-text fields use readable headings and bullets without Markdown delimiters. When an inline launch post is requested, set `model.communityPost` to the exact approved text within 500 UTF-16 units.
- For a production plan, use the optional `publication` object with `license` set to the exact visible label, `exclusive` set to the owner's boolean choice and `profileGuidelinesReviewed` set to true only after actual review. Include `parts` only when needed, as an array of objects with `name` and positive integer `quantity`. Match the plan's license and Exclusive choice to `model.license` and `model.exclusive_program` in the manifest. Set `exclusiveAgreementApproved: true` only if the owner approved the actual agreement. For catalog items verify the actual SKU and use the publisher’s browser workflow. Keep unresolved choices pending. Preparing these fields grants no publication authority.
- Compare text and counts against the verified inventory. For full packages run the [submission validator](../makerworld-release/scripts/validate_submission.py) or `validateSubmission` with the absolute manifest path. Run the readiness check before claiming readiness. Report pending decisions separately from errors.
- Return changed files and unresolved inputs to the release workflow. Copy changes invalidate the previous handoff. Preserve existing draft receipts and let the release workflow refresh the hashes for the revised package.
