import { open, readFile, unlink, mkdir } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';

export class OperationLockError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'OperationLockError';
    this.code = code;
    this.details = details;
  }
}

function ownerAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'ESRCH' ? false : null; }
}

async function existingLock(path) {
  let metadata;
  try { metadata = JSON.parse(await readFile(path, 'utf8')); }
  catch { metadata = null; }
  const alive = ownerAlive(metadata?.pid);
  const stale = alive === false;
  return new OperationLockError(
    stale ? 'STALE_OPERATION_LOCK' : 'OPERATION_BUSY',
    stale
      ? 'A previous process stopped while holding the MakerWorld operation lock. Inspect the draft and upload receipts before explicitly recovering this lock; no write was retried.'
      : 'Another MakerWorld operation owns the lock, or its owner cannot be verified. No browser action was started. Retry only after the active operation finishes.',
    { lockPath: path, ownerPid: metadata?.pid ?? null, ownerAlive: alive, createdAt: metadata?.createdAt ?? null, automaticRecovery: false },
  );
}

/** Exclusive across Node/MCP processes. Existing or abandoned locks are never stolen. */
export async function withOperationLock(path, callback) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new TypeError('Operation lock path must be absolute.');
  if (typeof callback !== 'function') throw new TypeError('Operation lock callback must be a function.');
  await mkdir(dirname(path), { recursive: true });
  let handle;
  try { handle = await open(path, 'wx', 0o600); }
  catch (error) { if (error.code === 'EEXIST') throw await existingLock(path); throw error; }
  const metadata = { version: 1, pid: process.pid, nonce: randomUUID(), createdAt: new Date().toISOString() };
  try {
    await handle.writeFile(JSON.stringify(metadata), 'utf8');
    await handle.sync();
  } catch (error) {
    await handle.close();
    // The reservation was ours, but an incomplete record is safer to retain
    // for explicit recovery than to remove without proving current ownership.
    throw new OperationLockError('OPERATION_LOCK_INIT_FAILED', 'Could not initialize the reserved MakerWorld lock. No browser action was started.', { lockPath: path, causeCode: error.code });
  }
  await handle.close();
  let value;
  let failure;
  try { value = await callback(); }
  catch (error) { failure = error; }
  let releaseFailure;
  try {
    const current = JSON.parse(await readFile(path, 'utf8'));
    if (current.nonce !== metadata.nonce || current.pid !== metadata.pid) {
      throw new OperationLockError('OPERATION_LOCK_CHANGED', 'The MakerWorld lock changed while an operation was running. Inspect the draft before retrying.', { lockPath: path });
    }
    await unlink(path);
  } catch (error) {
    releaseFailure = error instanceof OperationLockError ? error : new OperationLockError('OPERATION_LOCK_RELEASE_FAILED', 'The MakerWorld operation ended, but its lock could not be released. Inspect draft state before recovering the lock.', { lockPath: path, causeCode: error.code });
  }
  if (releaseFailure) {
    if (failure) releaseFailure.cause = failure;
    throw releaseFailure;
  }
  if (failure) throw failure;
  return value;
}
