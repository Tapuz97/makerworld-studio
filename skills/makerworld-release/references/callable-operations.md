# Callable MakerWorld operations

Use the native MCP tool schemas as the execution contract. Do not import the backend, parse its Python/JavaScript, reconstruct selectors or execute arbitrary browser code to perform a supported action. These tool names may appear with a host-generated plugin/server prefix.

## Inputs

| Tool | Arguments |
|---|---|
| `connectionStatus` | `{workspaceRoot?: string, connect?: boolean}`; select the active project directory before file operations, use `connect: true` to attempt the adapter connection |
| `validateSubmission` | `{manifestPath: string, ready?: boolean}` |
| `createReleaseHandoff` | `{manifestPath: string, uploadPlanPath: string, designContextPath: string}` |
| `inspectNewListing` | `{}` |
| `inspectRelease` | `{handoffPath: string}` |
| `uploadRelease` | `{handoffPath: string, draftUrl?: string}` |
| `publishRelease` | `{handoffPath: string, authorizePublication: true, draftUrl?: string}` for an explicit production request |
| `inspectDraft` | `{draftUrl: string}` |
| `uploadImage` | `{draftUrl: string, slot: "real_life" | "model_picture" | "print_profile" | "web_cover" | "app_cover", files: string[], idempotencyKey: string}` |
| `fillModelInfo` | `{draftUrl: string, title?: string, category?: string, tags?: string[], description?: string, richText?: boolean, communityPost?: string}` |
| `uploadPrintProfile` | `{draftUrl: string, file: string, idempotencyKey: string}` |
| `fillPrintProfile` | `{draftUrl: string, title?: string, description?: string}` |
| `saveDraft` | `{draftUrl: string}` |

Use absolute local file paths. For a complete new listing, call `uploadRelease({handoffPath})` to create and verify an unpublished draft, including declared STL and OpenSCAD downloads. Supply an exact existing MakerWorld editor URL to resume a specific draft or to call an individual draft operation. Upload only the files and destination authorized by the current task. Cover and gallery/profile slots have different requirements. Validate intended files before uploading. Reuse the same handoff and idempotency key for a retry.

Example model fields:

```json
{
  "draftUrl": "https://makerworld.com/en/my/models/drafts/999/edit",
  "title": "Desk organizer",
  "category": "Organizers",
  "tags": ["desk", "organizer"],
  "description": "Prepared model description text"
}
```

This is a schema example, not authorization to change the named existing draft. Confirm the intended draft from the current request before calling it. The category tool takes a unique visible leaf; keep the full Tools > Organizers path in submission metadata. Set richText for supported Markdown headings, bold and lists. The profile field uses plain text. Successful uploads save and reload the draft to verify persistence.

## Observed outcomes and recovery

Read the returned structured result after every state-changing call. Distinguish connection availability, uploaded-file acceptance, draft persistence and physical evidence. A returned error is an observed failure, not permission to guess more selectors, switch accounts or click publication controls.

If the native adapter is disconnected, complete the official Playwright MCP Chrome extension's one-time setup/pairing and retry connection inspection. Do not export session cookies or reuse a locked Chrome profile from a second browser process. The built-in `@Chrome` browser transport is separate.

If a tool reports an unsupported stage/page, inspect the actual stage and its supported navigation. The implementation handles known transitions; report a concrete unsupported transition when it cannot continue. Preserve the current draft rather than creating another to hide an error. Reuse the same idempotency key for a retry after an uncertain upload.

The production flow requires explicit authority covering this package. Native support includes Original, one complete profile and supported rights fields. It checks readiness, saves and reopens the draft, verifies rights, records the reviewed profile statement, submits once and records the observed outcome. Use the [browser workflow](../../makerworld-publish_wf/references/browser-workflow.md) for catalog BOM, additional files, other classification flows or a missing extension. Never repeat an uncertain submission. Offline fixtures do not establish a live publication.
