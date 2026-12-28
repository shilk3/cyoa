/**
 * Hidden folders: folders left out of the library until the hidden-folders password is entered.
 *
 * Like the Face ID lock this is privacy, not encryption: the books are stored as before. There is
 * deliberately no way to show hidden folders without the password. If it is forgotten, the only
 * way out is to delete the hidden folders and their books (deleteHiddenFolders), which also
 * clears the password so a new one can be set.
 *
 * The password is stored as a salted PBKDF2 hash in the same database as the books, so the two
 * can't get out of step (clearing other site storage can't remove the password but keep the folders).
 */
import { deleteFolderAndBooks, deleteMeta, getMeta, listBooks, listFolders, putMeta } from '../storage/db';
import { isHiddenIn } from '../book/folderTree';
import { forgetEntriesFor } from '../tracker/log';

const KEY = 'hidden-folders-password';
const EVENT = 'inkbook:hiddenchange';
const ITERATIONS = 210_000;

interface StoredPassword {
  salt: string;
  hash: string;
  iterations: number;
}

let revealed = false;

const b64 = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256);
  return b64(bits);
}

/** Compares without stopping at the first difference, so timing reveals nothing. */
function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const MIN_PASSWORD_LENGTH = 4;

export async function hasPassword(): Promise<boolean> {
  return !!(await getMeta<StoredPassword>(KEY));
}

export async function setPassword(password: string): Promise<void> {
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await putMeta(KEY, { salt: b64(salt), hash: await derive(password, salt, ITERATIONS), iterations: ITERATIONS } satisfies StoredPassword);
}

export async function checkPassword(password: string): Promise<boolean> {
  const stored = await getMeta<StoredPassword>(KEY);
  if (!stored) return false;
  return sameString(await derive(password, unb64(stored.salt), stored.iterations), stored.hash);
}

export function isRevealed(): boolean {
  return revealed;
}

/** Shows hidden folders if the password is right. Returns whether it was. */
export async function reveal(password: string): Promise<boolean> {
  if (!(await checkPassword(password))) return false;
  revealed = true;
  window.dispatchEvent(new Event(EVENT));
  return true;
}

export function hideAgain(): void {
  if (!revealed) return;
  revealed = false;
  window.dispatchEvent(new Event(EVENT));
}

/** Forgotten password: delete every hidden folder and the books in it, then clear the password. */
export async function deleteHiddenFolders(): Promise<number> {
  const folders = await listFolders();
  const hidden = folders.filter((f) => f.hidden);
  // Their reading-log entries go too: otherwise whoever sets the next password would see them.
  const books = (await listBooks()).filter((b) => isHiddenIn(folders, b.folderId)).map((b) => b.id);
  await forgetEntriesFor(books);
  // Deleting a hidden folder also deletes the folders inside it, so some may already be gone.
  for (const f of hidden) await deleteFolderAndBooks(f.id);
  await deleteMeta(KEY);
  revealed = false;
  window.dispatchEvent(new Event(EVENT));
  return hidden.length;
}

export function onHiddenChange(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

// Hide them again whenever the app is switched away from or the phone is locked.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hideAgain();
  });
}
