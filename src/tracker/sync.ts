/**
 * Keeps the reading log in step with OneDrive: on start-up, a few seconds after each change, and
 * when asked. Each sync reads the file in OneDrive, merges it with this device's log (newest copy
 * of each entry wins), stores the result here and writes it back, along with a spreadsheet copy.
 */
import { listLog } from '../storage/db';
import { cleanEntry, mergeLogs, onLocalLogChange, privacyOf, privateBooks, storeSynced, toCsv } from './log';
import { isConnected, OneDriveError, readFile, writeFile } from './onedrive';
import type { LogEntry } from '../book/types';

export const LOG_FILE = 'reading-log.json';
export const CSV_FILE = 'reading-log.csv';

export type SyncState =
  | { kind: 'off' }
  | { kind: 'syncing' }
  | { kind: 'ok'; at: string }
  | { kind: 'signin'; message: string } // needs a tap to sign in again
  | { kind: 'error'; message: string };

const EVENT = 'pagefork:syncstate';
let state: SyncState = { kind: 'off' };
let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

export function syncState(): SyncState {
  return isConnected() ? state : { kind: 'off' };
}

export function onSyncState(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

function set(s: SyncState) {
  state = s;
  window.dispatchEvent(new Event(EVENT));
}

/** Reads the OneDrive copy: `{ app, version, entries }`. Anything malformed is ignored. */
export function parseRemote(text: string | null): LogEntry[] {
  if (!text) return [];
  try {
    const json = JSON.parse(text);
    const list: unknown[] = Array.isArray(json) ? json : Array.isArray(json?.entries) ? json.entries : [];
    return list.map(cleanEntry).filter((e): e is LogEntry => !!e);
  } catch {
    return [];
  }
}

async function syncOnce(): Promise<void> {
  set({ kind: 'syncing' });
  try {
    const remoteText = await readFile(LOG_FILE);
    const remote = parseRemote(remoteText);
    const local = await listLog();
    const merged = mergeLogs(local, remote);

    // Bring in anything newer from OneDrive.
    const localById = new Map(local.map((e) => [e.id, e]));
    const incoming = merged.filter((e) => localById.get(e.id)?.updated !== e.updated);
    if (incoming.length) await storeSynced(incoming);

    // Write back everything except entries for locked books and books in locked or hidden folders
    // (including such books that have since been deleted).
    const priv = await privateBooks();
    const outgoing = merged.filter((e) => !privacyOf(e, priv)).sort((a, b) => a.created.localeCompare(b.created));
    const text = JSON.stringify({ app: 'Pagefork', version: 1, entries: outgoing }, null, 1);
    if (text !== remoteText) {
      await writeFile(LOG_FILE, text, 'application/json');
      await writeFile(CSV_FILE, toCsv(outgoing), 'text/csv');
    }
    set({ kind: 'ok', at: new Date().toISOString() });
  } catch (e) {
    if (e instanceof OneDriveError && e.needsSignIn) set({ kind: 'signin', message: e.message });
    else set({ kind: 'error', message: navigator.onLine === false ? 'Offline: will sync when you are back online.' : (e as Error).message });
  }
}

/** Syncs now (or right after the sync already running). */
export async function syncNow(): Promise<void> {
  if (!isConnected()) return set({ kind: 'off' });
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await syncOnce();
    } while (again && state.kind === 'ok');
  })().finally(() => {
    running = null;
  });
  return running;
}

let started = false;

/** Call once at start-up: syncs now, after local changes, and when the app comes back to the front. */
export function startSync(): void {
  if (started) return;
  started = true;
  onLocalLogChange(() => {
    if (!isConnected() || state.kind === 'signin') return;
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), 3000);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isConnected() && state.kind !== 'signin') void syncNow();
  });
  window.addEventListener('online', () => {
    if (isConnected()) void syncNow();
  });
  if (isConnected()) void syncNow();
}
