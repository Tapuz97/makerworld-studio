import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { PlaywrightExtensionAdapter, ExtensionAdapterError, decodeBrowserResult, PLAYWRIGHT_MCP_VERSION } from '../src/playwright-extension.mjs';

function harness({ tools = ['browser_run_code_unsafe'], responses = [{ content: [{ type: 'text', text: '### Result\n{"uploaded":1}\n### Ran Playwright code\nignored' }] }], makeBrowserAction, workspaceRoot } = {}) {
  const calls = [], spawned = [], actions = [];
  let connects = 0, closes = 0, active = 0, maxActive = 0;
  const client = {
    async connect() { connects++; },
    async listTools() { return { tools: tools.map(name => ({ name })) }; },
    async callTool(input) {
      calls.push(input); active++; maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 2)); active--;
      const result = responses.length > 1 ? responses.shift() : responses[0];
      if (result instanceof Error) throw result;
      return result;
    },
    async close() { closes++; this.onclose?.(); },
  };
  const adapter = new PlaywrightExtensionAdapter({
    makeBrowserAction: makeBrowserAction ?? ((op, args) => { actions.push([op, args]); return `async (page) => (${JSON.stringify({ op, args })})`; }),
    workspaceRoot,
    clientFactory: () => client, transportFactory: spec => { spawned.push(spec); return { close: async () => {} }; },
    spawnFactory: () => ({ command: 'node', args: [`@playwright/mcp@${PLAYWRIGHT_MCP_VERSION}`, '--extension', '--browser', 'chrome'] }),
  });
  return { adapter, calls, actions, spawned, client, counts: () => ({ connects, closes, maxActive }) };
}

test('connect initializes the MCP server without claiming a paired browser', async () => {
  const h = harness();
  const [a, b] = await Promise.all([h.adapter.connect(), h.adapter.connect()]);
  assert.equal(h.counts().connects, 1);
  assert.equal(a.serverConnected, true);
  assert.equal(b.browserSessionVerified, false);
  assert.equal(a.pairingRequired, null);
  assert.equal(h.calls.length, 0);
  assert(h.spawned[0].args.includes('--extension'));
  assert(!h.spawned[0].args.includes('--headless'));
  await h.adapter.close();
});

test('named operation invokes only its stored code and decodes the result', async () => {
  const h = harness({ responses: [{ structuredContent: { ok: true, uploaded: 1 } }] });
  const result = await h.adapter.execute({ operation: 'uploadImage', args: { slot: 'real_life', paths: ['C:/photo.jpg'] } });
  assert.deepEqual(result.result, { ok: true, uploaded: 1 });
  assert.equal(h.calls[0].name, 'browser_run_code_unsafe');
  assert.deepEqual(Object.keys(h.calls[0].arguments), ['code']);
  assert.equal(h.adapter.status().browserSessionVerified, true);
  assert.equal(h.adapter.status().pairingRequired, false);
  await h.adapter.close();
});

test('a structured UI or login failure does not verify the browser session', async () => {
  const h = harness({ responses: [{ structuredContent: { ok: true, code: 'DRAFT_INSPECTED' } }, { structuredContent: { ok: false, code: 'LOGIN_REQUIRED' } }] });
  await h.adapter.execute({ operation: 'inspect' });
  assert.equal(h.adapter.status().browserSessionVerified, true);
  const failed = await h.adapter.execute({ operation: 'inspect' });
  assert.equal(failed.result.ok, false);
  assert.equal(h.adapter.status().browserSessionVerified, false);
  await h.adapter.close();
});

test('rejects arbitrary execution and invalid JSON before connecting', async () => {
  const h = harness();
  await assert.rejects(h.adapter.execute({ operation: 'eval', args: { code: 'anything()' } }), { code: 'OPERATION_NOT_ALLOWED' });
  for (const args of [{ bad: () => {} }, { bad: Infinity }, { bad: undefined }, { bad: new Date() }]) {
    await assert.rejects(h.adapter.execute({ operation: 'uploadImage', args }), { code: 'INVALID_ARGUMENTS' });
  }
  const cyclic = {}; cyclic.self = cyclic;
  await assert.rejects(h.adapter.execute({ operation: 'inspect', args: cyclic }), { code: 'INVALID_ARGUMENTS' });
  assert.equal(h.counts().connects, 0);
  assert.equal(h.actions.length, 0);
});

test('allowlists code tool names from the discovered MCP catalog', async () => {
  const rejected = harness({ tools: ['shell_exec', 'arbitrary_code'] });
  await assert.rejects(rejected.adapter.connect(), { code: 'EXECUTION_TOOL_UNAVAILABLE' });
  assert.equal(rejected.adapter.status().serverConnected, false);
  const preferred = harness({ tools: ['browser_run_code_unsafe', 'browser_run_code'] });
  await preferred.adapter.execute({ operation: 'inspect' });
  assert.equal(preferred.calls[0].name, 'browser_run_code');
  await preferred.adapter.close();
});

test('serializes writes to the shared Chrome session', async () => {
  const h = harness();
  await Promise.all([h.adapter.execute({ operation: 'uploadImage' }), h.adapter.execute({ operation: 'saveDraft' })]);
  assert.equal(h.counts().maxActive, 1);
  assert.equal(h.counts().connects, 1);
  assert.equal(h.calls.length, 2);
  await h.adapter.close();
});

test('pairing failure returns a clear blocker, redacts token and never retries the write', async () => {
  const token = 'example-private-token';
  const previous = process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN;
  process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN = token;
  try {
    const h = harness({ responses: [new Error(`Extension not connected: token=${token}`)] });
    await assert.rejects(h.adapter.execute({ operation: 'uploadImage' }), error => error.code === 'CHROME_PAIRING_REQUIRED' && !error.message.includes(token));
    assert.equal(h.calls.length, 1);
    assert.equal(h.adapter.status().pairingRequired, true);
    assert.equal(h.adapter.status().browserSessionVerified, false);
    assert(!JSON.stringify(h.adapter.status()).includes(token));
    await h.adapter.close();
  } finally {
    if (previous === undefined) delete process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN;
    else process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN = previous;
  }
});

test('unknown/prose result does not claim success or repeat an upload', async () => {
  const h = harness({ responses: [{ content: [{ type: 'text', text: 'Something changed' }] }] });
  await assert.rejects(h.adapter.execute({ operation: 'uploadImage' }), { code: 'UNSTRUCTURED_BROWSER_RESULT' });
  assert.equal(h.calls.length, 1);
  assert.equal(h.adapter.status().browserSessionVerified, false);
  await h.adapter.close();
});

test('decodes supported JSON formats and recognizes tool errors', () => {
  assert.deepEqual(decodeBrowserResult({ structuredContent: { x: 1 } }), { x: 1 });
  assert.deepEqual(decodeBrowserResult({ content: [{ type: 'text', text: '{"x":2}' }] }), { x: 2 });
  assert.deepEqual(decodeBrowserResult({ content: [{ type: 'text', text: '```json\n{"x":3}\n```' }] }), { x: 3 });
  assert.equal(decodeBrowserResult({ content: [{ type: 'text', text: '### Result\nfalse\n### Code\nignore()' }] }), false);
  assert.throws(() => decodeBrowserResult({ isError: true, content: [{ type: 'text', text: 'Locator failed' }] }), { code: 'BROWSER_ACTION_FAILED' });
});

test('close prevents new sessions or operations without closing Chrome itself', async () => {
  const h = harness();
  await h.adapter.connect();
  await h.adapter.close();
  assert.equal(h.adapter.status().closed, true);
  assert.equal(h.counts().closes, 1);
  assert.equal(h.calls.length, 0);
  await assert.rejects(h.adapter.connect(), { code: 'ADAPTER_CLOSED' });
  await assert.rejects(h.adapter.execute({ operation: 'inspect' }), { code: 'ADAPTER_CLOSED' });
});

test('trusted server configuration can provide a different fixed operation enum', async () => {
  assert.throws(() => new PlaywrightExtensionAdapter(), TypeError);
  assert.throws(() => new PlaywrightExtensionAdapter({ makeBrowserAction() {}, allowedOperations: [] }), TypeError);
  const h = harness({ makeBrowserAction: () => '' });
  await assert.rejects(h.adapter.execute({ operation: 'inspect' }), { code: 'INVALID_STORED_ACTION' });
  assert.equal(h.counts().connects, 0);
  assert(ExtensionAdapterError.prototype instanceof Error);
});

test('uses the explicit workspace directory without unrestricted file access', async () => {
  const h = harness({ workspaceRoot: tmpdir() });
  await h.adapter.connect();
  assert.equal(h.spawned[0].cwd, resolve(tmpdir()));
  assert.equal(h.adapter.status().workspaceRoot, resolve(tmpdir()));
  assert(!h.spawned[0].args.includes('--allow-unrestricted-file-access'));
  await h.adapter.close();
  assert.throws(() => new PlaywrightExtensionAdapter({ makeBrowserAction() {}, workspaceRoot: './relative' }), /absolute/);
});
