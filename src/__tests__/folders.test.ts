// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { deleteFolder, getBook, getMeta, listBooks, listFolders, putBook, putFolder } from '../storage/db';
import { checkPassword, deleteHiddenFolders, hasPassword, hideAgain, isRevealed, reveal, setPassword } from '../security/hiddenFolders';
import { newManifest } from '../book/inkbook';
import type { Book, Folder } from '../book/types';

function book(title: string, folderId?: string): Book {
  const manifest = newManifest({ title });
  return { id: manifest.id, manifest, storyJson: '{}', source: null, cover: null, assets: [], folderId };
}
const folder = (name: string, extra: Partial<Folder> = {}): Folder => ({ id: crypto.randomUUID(), name, created: new Date().toISOString(), ...extra });

describe('hidden folders password', () => {
  it('stores only a salted hash and checks it', async () => {
    expect(await hasPassword()).toBe(false);
    await setPassword('moonlight');
    expect(await hasPassword()).toBe(true);
    const stored = await getMeta<{ salt: string; hash: string; iterations: number }>('hidden-folders-password');
    expect(JSON.stringify(stored)).not.toContain('moonlight');
    expect(stored!.iterations).toBeGreaterThanOrEqual(100_000);
    expect(await checkPassword('moonlight')).toBe(true);
    expect(await checkPassword('Moonlight')).toBe(false);
    expect(await checkPassword('')).toBe(false);
  });

  it('rejects short passwords', async () => {
    await expect(setPassword('abc')).rejects.toThrow(/at least/);
  });

  it('reveals only with the right password, and hides again', async () => {
    expect(await reveal('wrong')).toBe(false);
    expect(isRevealed()).toBe(false);
    expect(await reveal('moonlight')).toBe(true);
    expect(isRevealed()).toBe(true);
    hideAgain();
    expect(isRevealed()).toBe(false);
  });

  it('hides again when the app goes to the background', async () => {
    await reveal('moonlight');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(isRevealed()).toBe(false);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
});

describe('folders', () => {
  it('deleting a folder moves its books back to the library', async () => {
    const f = folder('Mysteries');
    await putFolder(f);
    const b = book('Case One', f.id);
    await putBook(b);
    await deleteFolder(f.id);
    expect((await listFolders()).some((x) => x.id === f.id)).toBe(false);
    expect((await getBook(b.id))?.folderId).toBeUndefined();
  });

  it('"forgot password" deletes only hidden folders and their books, then clears the password', async () => {
    const hidden = folder('Secret', { hidden: true });
    const shown = folder('Shown', { locked: true });
    await putFolder(hidden);
    await putFolder(shown);
    const secret = book('Secret diary', hidden.id);
    const kept = book('Kept book', shown.id);
    const loose = book('Loose book');
    for (const b of [secret, kept, loose]) await putBook(b);

    expect(await deleteHiddenFolders()).toBe(1);
    const ids = (await listBooks()).map((b) => b.id);
    expect(ids).not.toContain(secret.id);
    expect(ids).toEqual(expect.arrayContaining([kept.id, loose.id]));
    expect((await listFolders()).map((f) => f.name)).toContain('Shown');
    expect((await listFolders()).map((f) => f.name)).not.toContain('Secret');
    expect(await hasPassword()).toBe(false);
  });
});
