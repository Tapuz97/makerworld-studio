import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { readFileSync, statSync } from 'node:fs';

export const PLAYWRIGHT_MCP_VERSION = '0.0.88';
const EXECUTION_TOOLS = ['browser_run_code', 'browser_run_code_unsafe'];
const DEFAULT_OPERATIONS = ['inspect', 'uploadImage', 'uploadProfile', 'fillModel', 'fillPrintProfile', 'saveDraft'];

export class ExtensionAdapterError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ExtensionAdapterError';
    this.code = code;
    this.details = details;
  }
}

function safeMessage(error) {
  let text = String(error?.message ?? error ?? 'Unknown connector error');
  const token = process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN;
  if (token) text = text.split(token).join('[redacted]');
  return text.replace(/((?:token|secret|api[_-]?key|password)\s*[=:]\s*)[^\s&"']+/gi, '$1[redacted]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+\/-]+/gi, '$1[redacted]').slice(0, 2000);
}

function connectorError(error, fallback = 'CONNECTOR_ERROR') {
  if (error instanceof ExtensionAdapterError) return error;
  const message = safeMessage(error);
  if (/extension.*(?:not installed|not connected|connect|pair)|pairing|approve.*connection|connection.*(?:extension|approval)/i.test(message)) {
    return new ExtensionAdapterError('CHROME_PAIRING_REQUIRED', message, { retry: 'Pair the Playwright Extension with this session, then explicitly retry. No browser fallback was started.' });
  }
  return new ExtensionAdapterError(fallback, message, { retry: 'Inspect current draft state before retrying a write; the operation may have partially completed.' });
}

function assertJson(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || seen.has(value)) throw new ExtensionAdapterError('INVALID_ARGUMENTS', 'Arguments must contain finite, acyclic JSON values only.');
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new ExtensionAdapterError('INVALID_ARGUMENTS', 'Arguments must use plain JSON objects.');
  }
  seen.add(value);
  for (const item of Array.isArray(value) ? value : Object.values(value)) assertJson(item, seen);
  seen.delete(value);
}

/** Decode only the result portion, never treat returned code or prose as executable instructions. */
export function decodeBrowserResult(response) {
  if (!response || typeof response !== 'object') throw new ExtensionAdapterError('INVALID_BROWSER_RESULT', 'The browser returned no structured tool response.');
  const blocks = Array.isArray(response.content) ? response.content : [];
  const text = blocks.filter(block => block.type === 'text').map(block => block.text ?? '').join('\n');
  if (response.isError) throw connectorError(new Error(text || 'Browser execution failed.'), 'BROWSER_ACTION_FAILED');
  if (response.structuredContent !== undefined) return response.structuredContent;
  const resultSection = text.match(/(?:^|\n)### Result\s*\n([\s\S]*?)(?=\n### |$)/)?.[1];
  for (let candidate of [resultSection, text]) {
    if (typeof candidate !== 'string') continue;
    candidate = candidate.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/, '$1').trim();
    try { return JSON.parse(candidate); } catch { /* Try the next documented response shape. */ }
  }
  throw new ExtensionAdapterError('UNSTRUCTURED_BROWSER_RESULT', 'Browser execution did not return JSON. Inspect the current page before retrying; no automatic write retry was attempted.');
}

function spawnSpecification() {
  const require = createRequire(import.meta.url);
  let packageFile;
  try { packageFile = require.resolve('@playwright/mcp/package.json'); }
  catch { throw new ExtensionAdapterError('DEPENDENCY_MISSING', `Install the plugin's pinned @playwright/mcp ${PLAYWRIGHT_MCP_VERSION} dependency.`); }
  const pkg = JSON.parse(readFileSync(packageFile, 'utf8'));
  if (pkg.version !== PLAYWRIGHT_MCP_VERSION) throw new ExtensionAdapterError('DEPENDENCY_VERSION_MISMATCH', `Expected @playwright/mcp ${PLAYWRIGHT_MCP_VERSION}; found ${pkg.version}.`);
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['playwright-mcp'];
  if (!bin) throw new ExtensionAdapterError('DEPENDENCY_INVALID', 'The pinned Playwright MCP package has no CLI entry.');
  const env = {};
  for (const key of ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'COMSPEC', 'ComSpec', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'PROGRAMFILES', 'WINDIR', 'PLAYWRIGHT_MCP_EXTENSION_TOKEN']) {
    if (typeof process.env[key] === 'string') env[key] = process.env[key];
  }
  return {
    command: process.execPath,
    args: [join(dirname(packageFile), bin), '--extension', '--browser', 'chrome', '--session-name', 'MakerWorld', '--session-color', 'green', '--background', '--ignore-roots'],
    env,
    stderr: 'pipe',
  };
}

/** Fixed stored actions over Microsoft's existing-session extension; never launches a clean browser. */
export class PlaywrightExtensionAdapter {
  #makeBrowserAction;
  #allowedOperations;
  #clientFactory;
  #transportFactory;
  #spawnFactory;
  #workspaceRoot;
  #client;
  #transport;
  #connecting;
  #queue = Promise.resolve();
  #tool = null;
  #connected = false;
  #verified = false;
  #pairingRequired = null;
  #lastError = null;
  #closed = false;

  constructor({ makeBrowserAction, allowedOperations = DEFAULT_OPERATIONS, workspaceRoot = process.cwd(), clientFactory, transportFactory, spawnFactory = spawnSpecification } = {}) {
    if (typeof makeBrowserAction !== 'function') throw new TypeError('A trusted bundled makeBrowserAction function is required.');
    if (!Array.isArray(allowedOperations) || !allowedOperations.length || allowedOperations.some(op => typeof op !== 'string' || !op)) throw new TypeError('allowedOperations must be a fixed nonempty string array.');
    if (typeof workspaceRoot !== 'string' || !isAbsolute(workspaceRoot)) throw new TypeError('workspaceRoot must be an absolute directory.');
    try { if (!statSync(workspaceRoot).isDirectory()) throw new Error('Not a directory'); }
    catch { throw new ExtensionAdapterError('WORKSPACE_UNAVAILABLE', 'The selected workspace root is not an accessible directory.'); }
    this.#makeBrowserAction = makeBrowserAction;
    this.#allowedOperations = new Set(allowedOperations);
    this.#clientFactory = clientFactory;
    this.#transportFactory = transportFactory;
    this.#spawnFactory = spawnFactory;
    this.#workspaceRoot = resolve(workspaceRoot);
  }

  status() {
    return { backend: 'playwright-extension', playwrightMcpVersion: PLAYWRIGHT_MCP_VERSION, workspaceRoot: this.#workspaceRoot, serverConnected: this.#connected, browserSessionVerified: this.#verified, pairingRequired: this.#pairingRequired, executionTool: this.#tool, closed: this.#closed, lastError: this.#lastError };
  }

  async connect() {
    if (this.#closed) throw new ExtensionAdapterError('ADAPTER_CLOSED', 'This adapter was closed. Create a new adapter to reconnect.');
    if (this.#connected) return this.status();
    if (this.#connecting) return this.#connecting;
    this.#connecting = this.#connectOnce();
    try { return await this.#connecting; } finally { this.#connecting = null; }
  }

  async #connectOnce() {
    try {
      let clientFactory = this.#clientFactory;
      let transportFactory = this.#transportFactory;
      if (!clientFactory || !transportFactory) {
        const [{ Client }, { StdioClientTransport }] = await Promise.all([
          import('@modelcontextprotocol/sdk/client/index.js'), import('@modelcontextprotocol/sdk/client/stdio.js'),
        ]);
        clientFactory ??= () => new Client({ name: 'makerworld-browser-connector', version: '0.1.0' }, { capabilities: {} });
        transportFactory ??= spec => new StdioClientTransport(spec);
      }
      this.#client = await clientFactory();
      this.#transport = await transportFactory({ ...await this.#spawnFactory(), cwd: this.#workspaceRoot });
      this.#client.onclose = () => { this.#connected = false; this.#verified = false; };
      await this.#client.connect(this.#transport);
      // Drain diagnostics without forwarding extension credentials into tool output.
      this.#transport.stderr?.resume?.();
      const names = new Set();
      let cursor;
      let pages = 0;
      do {
        const response = await this.#client.listTools(cursor ? { cursor } : {});
        for (const tool of response.tools ?? []) names.add(tool.name);
        cursor = response.nextCursor;
        if (++pages > 20) throw new ExtensionAdapterError('INVALID_TOOL_CATALOG', 'The connector tool catalog exceeded its page limit.');
      } while (cursor);
      this.#tool = EXECUTION_TOOLS.find(name => names.has(name)) ?? null;
      if (!this.#tool) throw new ExtensionAdapterError('EXECUTION_TOOL_UNAVAILABLE', 'The pinned browser connector does not expose a known stored-code execution tool.');
      this.#connected = true;
      this.#lastError = null;
      return this.status();
    } catch (error) {
      const failure = connectorError(error, 'CONNECTOR_START_FAILED');
      this.#lastError = { code: failure.code, message: safeMessage(failure) };
      await this.#dispose();
      throw failure;
    }
  }

  execute(request) {
    const task = this.#queue.then(() => this.#executeOnce(request));
    this.#queue = task.catch(() => {});
    return task;
  }

  async #executeOnce({ operation, args = {} } = {}) {
    if (!this.#allowedOperations.has(operation)) throw new ExtensionAdapterError('OPERATION_NOT_ALLOWED', 'Only named, bundled MakerWorld operations can execute.');
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new ExtensionAdapterError('INVALID_ARGUMENTS', 'Operation arguments must be a JSON object.');
    assertJson(args);
    if (JSON.stringify(args).length > 1024 * 1024) throw new ExtensionAdapterError('INVALID_ARGUMENTS', 'Arguments exceed the 1 MiB limit.');
    const code = this.#makeBrowserAction(operation, args);
    if (typeof code !== 'string' || !code.trim()) throw new ExtensionAdapterError('INVALID_STORED_ACTION', 'The bundled operation did not produce a browser action.');
    await this.connect();
    try {
      const response = await this.#client.callTool({ name: this.#tool, arguments: { code } }, undefined, { timeout: 120000 });
      const result = decodeBrowserResult(response);
      this.#verified = result?.ok === true;
      this.#pairingRequired = false;
      this.#lastError = null;
      return { ok: true, operation, backend: 'playwright-extension', result };
    } catch (error) {
      const failure = connectorError(error, 'BROWSER_ACTION_FAILED');
      this.#lastError = { code: failure.code, message: safeMessage(failure) };
      if (failure.code === 'CHROME_PAIRING_REQUIRED') this.#pairingRequired = true;
      this.#verified = false;
      throw failure;
    }
  }

  async #dispose() {
    try { await this.#client?.close?.(); } catch { /* Preserve the original error. */ }
    try { await this.#transport?.close?.(); } catch { /* Preserve the original error. */ }
    this.#client = undefined;
    this.#transport = undefined;
    this.#connected = false;
    this.#verified = false;
    this.#tool = null;
  }

  async close() {
    this.#closed = true;
    await this.#queue;
    if (this.#connecting) { try { await this.#connecting; } catch { /* Cleanup below. */ } }
    await this.#dispose();
    return this.status();
  }
}
