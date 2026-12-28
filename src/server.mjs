import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { MakerWorldTools, TOOL_SCHEMAS } from './tools.mjs';
import { PlaywrightExtensionAdapter } from './playwright-extension.mjs';
import { makeBrowserAction, BROWSER_OPERATIONS } from './browser-actions.mjs';

const tools = new MakerWorldTools({ adapterFactory: workspaceRoot => new PlaywrightExtensionAdapter({ makeBrowserAction, allowedOperations: [...BROWSER_OPERATIONS], workspaceRoot }) });
const server = new McpServer({ name: 'makerworld', version: '0.3.1' }, {
  instructions: 'Use makerworld-publish_wf to coordinate preparation, validation and release. Select the active project with connectionStatus({workspaceRoot}) before file operations. Use inspectRelease and uploadRelease for drafts. Use publishRelease only for an explicit production request for this model. Recover missing preparation through bundled skills for authorized work. Reconcile changed inputs and uncertain writes before retrying. Chrome pairing is separate from login verification. Use structured tools, never caller-supplied browser code.'
});
const descriptions = {
  inspectNewListing: 'Inspect the initial MakerWorld listing form without uploading or saving.',
  createReleaseHandoff: 'Preparation only: fingerprint a prepared manifest, explicit upload plan, saved design context and referenced files into text/Release handoff.json. Does not review geometry, connect Chrome or upload.',
  inspectRelease: 'Check prepared release paths and hashes and return its upload plan and saved design context without reviewing models. Missing or changed outputs identify the preparation needed.',
  uploadRelease: 'Create a new unpublished MakerWorld draft from a prepared release, including raw STL and SCAD files. An optional draftUrl resumes a specific draft. Saves and verifies persistence. Reuses the recorded URL and checkpoints on retry. Use makerworld-publish_wf for missing preparation.',
  publishRelease: 'Explicit production submission only. Requires a verified release, owner decisions, reviewed profile guidelines and authorizePublication:true. Saves or reuses the draft, verifies it again and checks the submission outcome. Never repeat uncertain submissions.',
  connectionStatus: 'Select the active project directory and inspect or connect the existing-Chrome extension backend. Does not claim login is verified until an actual browser action succeeds.',
  inspectDraft: 'Read the MakerWorld draft editor stage and actual image counts.',
  uploadImage: 'Upload image files from the selected project to a named MakerWorld draft slot and verify the count or cover change. Reuse an idempotency key for the identical request; do not automatically repeat uncertain writes.',
  fillModelInfo: 'Fill supported model title, a unique category leaf, initially empty tags, description, optional Markdown formatting and inline community post. Does not save, publish or select rights.',
  uploadPrintProfile: 'Replace the 3MF in the Print Profile Information step of an existing draft. Does not create a new listing or publish.',
  fillPrintProfile: 'Fill the print-profile title and plain-text description of an existing draft. Does not save or publish.',
  saveDraft: 'Save an existing unpublished draft and check title and description persistence after reload. Does not publish or accept agreements.',
  validateSubmission: 'Run the bundled local manifest/file/evidence validator without parsing its Python implementation. ready:true applies the stricter readiness check.',
};
for (const [name, schema] of Object.entries(TOOL_SCHEMAS)) {
  server.registerTool(name, {
    description: descriptions[name], inputSchema: schema,
    annotations: { readOnlyHint: ['inspectDraft', 'validateSubmission', 'inspectRelease'].includes(name), destructiveHint: name === "publishRelease", idempotentHint: ['inspectDraft', 'inspectRelease', 'validateSubmission', 'connectionStatus', 'uploadImage', 'uploadPrintProfile', 'saveDraft'].includes(name), openWorldHint: !['validateSubmission', 'inspectRelease', 'createReleaseHandoff'].includes(name) },
  }, async args => {
    const result = await tools.call(name, args);
    return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: !result.ok };
  });
}
let stopping = false;
const stop = async () => { if (stopping) return; stopping = true; await tools.close(); await server.close(); };
process.once('SIGINT', () => { void stop(); });
process.once('SIGTERM', () => { void stop(); });
process.stdin.once('end', () => { void stop(); });
await server.connect(new StdioServerTransport());
