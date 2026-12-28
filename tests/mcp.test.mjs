import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('portable and compatibility manifests use an Agent Plugins contained stdio cwd', async () => {
  for (const name of ['mcp.json', '.mcp.json']) {
    const manifest = JSON.parse(await readFile(new URL('../' + name, import.meta.url), 'utf8'));
    const server = manifest.mcpServers.makerworld;
    // The host rejects bare "." even though Node accepts it as a cwd.
    assert.ok(server.cwd.startsWith('./') || server.cwd.startsWith('${PLUGIN_ROOT}') || server.cwd.startsWith('${PLUGIN_DATA}'));
    assert.equal(server.command, 'node');
    assert.deepEqual(server.args, ['./src/server.mjs']);
  }
});

test('native MCP advertises named typed operations and returns structured status', async () => {
  const client = new Client({ name: 'makerworld-protocol-test', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../src/server.mjs', import.meta.url))], stderr: 'pipe' });
  transport.stderr?.resume();
  try {
    await client.connect(transport);
    const catalog = await client.listTools();
    const names = catalog.tools.map(t => t.name);
    assert.equal(names.length, 13);
    assert.ok(names.includes('publishRelease'));
    assert.deepEqual(catalog.tools.find(t => t.name === 'uploadRelease').inputSchema.required, ['handoffPath']);
    assert.ok(names.includes('uploadImage'));
    assert.ok(names.includes('inspectRelease'));
    assert.ok(names.includes('createReleaseHandoff'));
    assert.ok(names.includes('uploadRelease'));
    const missing = await client.callTool({ name: 'inspectRelease', arguments: { handoffPath: fileURLToPath(new URL('./missing-demo_Upload/text/Release handoff.json', import.meta.url)) } });
    assert.equal(missing.structuredContent.code, 'RELEASE_PREPARATION_REQUIRED');
    assert.equal(missing.structuredContent.preparationStarted, false);
    assert.ok(!names.includes('publish'));
    const spec = catalog.tools.find(t => t.name === 'uploadImage');
    assert.equal(spec.inputSchema.properties.slot.enum.length, 5);
    const status = await client.callTool({ name: 'connectionStatus', arguments: { connect: false } });
    assert.equal(status.structuredContent.ok, true);
    assert.equal(status.structuredContent.serverConnected, false);
    assert.equal(status.structuredContent.browserSessionVerified, false);
  } finally { await client.close(); await transport.close(); }
});
