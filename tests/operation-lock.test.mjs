import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile, stat } from 'node:fs/promises';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { withOperationLock } from '../src/operation-lock.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'makerworld-lock-test-'));
  t.after(async () => {
    const target = await realpath(root);
    const expectedParent = await realpath(tmpdir());
    assert.equal(dirname(target), expectedParent);
    assert(basename(target).startsWith('makerworld-lock-test-'));
    await rm(target, { recursive: true, force: true });
  });
  return join(root, 'operation.lock');
}

function runWorker(path, hold = false) {
  const moduleUrl = new URL('../src/operation-lock.mjs', import.meta.url).href;
  const source = `import { withOperationLock } from ${JSON.stringify(moduleUrl)};
    try { await withOperationLock(${JSON.stringify(path)}, async () => {
      console.log(JSON.stringify({event:'acquired',pid:process.pid}));
      ${hold ? "process.stdin.resume(); await new Promise(resolve=>process.stdin.once('data',resolve)); process.stdin.pause();" : ''}
    }); console.log(JSON.stringify({event:'released'})); }
    catch(error) {console.log(JSON.stringify({event:'blocked',code:error.code,details:error.details})); process.exitCode=2;}`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '', errors = '';
  const pending = [];
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', chunk => { output += chunk; for (const notify of pending.splice(0)) notify(); });
  child.stderr.on('data', chunk => { errors += chunk; });
  const exit = once(child, 'exit');
  async function waitEvent(event) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const found = output.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)).find(row => row.event === event);
      if (found) return found;
      await new Promise(resolve => { const timer = setTimeout(resolve, 30); pending.push(() => { clearTimeout(timer); resolve(); }); });
    }
    throw new Error(`Worker did not report ${event}: ${output} ${errors}`);
  }
  return { child, exit, waitEvent };
}

test('normal completion and callback failure both release the reservation', async t => {
  const path = await fixture(t);
  assert.equal(await withOperationLock(path, async () => 42), 42);
  await assert.rejects(stat(path), { code: 'ENOENT' });
  const error = new Error('Known operation failure');
  await assert.rejects(withOperationLock(path, async () => { throw error; }), value => value === error);
  await assert.rejects(stat(path), { code: 'ENOENT' });
});

test('different Node processes cannot simultaneously own the same lock', async t => {
  const path = await fixture(t);
  const owner = runWorker(path, true);
  t.after(() => { if (owner.child.exitCode === null) owner.child.kill(); });
  await owner.waitEvent('acquired');
  const contender = runWorker(path);
  const blocked = await contender.waitEvent('blocked');
  assert.equal(blocked.code, 'OPERATION_BUSY');
  assert.equal(blocked.details.ownerAlive, true);
  assert.equal((await contender.exit)[0], 2);
  owner.child.stdin.write('release\n');
  assert.equal((await owner.exit)[0], 0);
  const next = runWorker(path);
  await next.waitEvent('acquired');
  assert.equal((await next.exit)[0], 0);
});

test('crashed process leaves an explicit stale lock; it is never automatically stolen', async t => {
  const path = await fixture(t);
  const owner = runWorker(path, true);
  t.after(() => { if (owner.child.exitCode === null) owner.child.kill(); });
  await owner.waitEvent('acquired');
  owner.child.kill();
  await owner.exit;
  const original = await readFile(path, 'utf8');
  let called = false;
  await assert.rejects(withOperationLock(path, async () => { called = true; }), error => error.code === 'STALE_OPERATION_LOCK' && error.details.ownerAlive === false);
  assert.equal(called, false);
  assert.equal(await readFile(path, 'utf8'), original);
});

test('an unreadable owner record blocks actions without deleting the reservation', async t => {
  const path = await fixture(t);
  await writeFile(path, '{torn');
  await assert.rejects(withOperationLock(path, async () => assert.fail('Must not run')), { code: 'OPERATION_BUSY' });
  assert.equal(await readFile(path, 'utf8'), '{torn');
});

test('ownership changes are detected before cleanup removes someone else’s record', async t => {
  const path = await fixture(t);
  const replacement = JSON.stringify({ pid: process.pid, nonce: 'different-owner' });
  await assert.rejects(withOperationLock(path, async () => { await writeFile(path, replacement); }), { code: 'OPERATION_LOCK_CHANGED' });
  assert.equal(await readFile(path, 'utf8'), replacement);
});
