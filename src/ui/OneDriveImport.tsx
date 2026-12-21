import { useCallback, useEffect, useState } from 'react';
import { BOOK_FILE, type ImportItem } from '../book/folderImport';
import { canReadFiles, clientId, downloadItem, listFolder, OneDriveError, setClientId, signIn, type DriveItem } from '../tracker/onedrive';
import { Modal } from './FolderDialogs';
import { Icon } from './icons';

const FOLDER_LIMIT = 2000; // stop a mistaken import of a huge folder

function size(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Browse your OneDrive and import a folder (with its subfolders) or single books. iPhone's own
 * folder picker greys out OneDrive, so this goes through Microsoft Graph instead.
 */
export function OneDriveImport({ onImport, onClose }: { onImport: (items: ImportItem[]) => Promise<void>; onClose: () => void }) {
  const [path, setPath] = useState<{ id?: string; name: string }[]>([{ name: 'OneDrive' }]);
  const [items, setItems] = useState<DriveItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(!canReadFiles());
  const [busy, setBusy] = useState<string | null>(null);
  const [appId, setAppId] = useState(clientId());
  const here = path[path.length - 1];

  const load = useCallback(async () => {
    setItems(null);
    setError(null);
    try {
      setItems(await listFolder(here.id));
    } catch (e) {
      if (e instanceof OneDriveError && e.needsSignIn) setNeedsSignIn(true);
      else setError((e as Error).message);
    }
  }, [here.id]);

  useEffect(() => {
    if (!needsSignIn) void load();
  }, [load, needsSignIn]);

  const connect = async () => {
    setError(null);
    try {
      if (appId.trim() !== clientId()) setClientId(appId);
      await signIn({ readFiles: true, after: 'onedrive-import' });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  /** Every book file in a folder and its subfolders. */
  const collect = async (folder: { id?: string; name: string }, dirs: string[], out: { item: DriveItem; dirs: string[] }[]) => {
    for (const it of await listFolder(folder.id)) {
      if (out.length >= FOLDER_LIMIT) throw new Error(`That folder has more than ${FOLDER_LIMIT} books. Import a smaller folder inside it.`);
      if (it.isFolder) {
        if (!it.name.startsWith('.')) await collect(it, [...dirs, it.name], out);
      } else if (BOOK_FILE.test(it.name)) out.push({ item: it, dirs });
      setBusy(`Looking for books… ${out.length} found`);
    }
  };

  const download = async (found: { item: DriveItem; dirs: string[] }[]) => {
    const result: ImportItem[] = [];
    for (const [i, f] of found.entries()) {
      setBusy(`Downloading ${i + 1} of ${found.length}…`);
      result.push({ dirs: f.dirs, file: new File([await downloadItem(f.item)], f.item.name) });
    }
    return result;
  };

  const run = async (work: () => Promise<{ item: DriveItem; dirs: string[] }[]>) => {
    setError(null);
    try {
      setBusy('Looking for books…');
      const found = await work();
      if (!found.length) {
        setError('There are no books (.epub, .pagefork, .ink) in that folder or its subfolders.');
        return;
      }
      const ready = await download(found);
      onClose();
      await onImport(ready);
    } catch (e) {
      if (e instanceof OneDriveError && e.needsSignIn) setNeedsSignIn(true);
      else setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const importFolder = () =>
    run(async () => {
      const out: { item: DriveItem; dirs: string[] }[] = [];
      await collect(here, [here.name], out);
      return out;
    });

  if (needsSignIn) {
    return (
      <Modal title="Import from OneDrive" onClose={onClose}>
        <p className="small">
          Pagefork needs your permission to read files in your OneDrive. It only reads what you choose to import, and never changes or deletes anything outside its own folder.
        </p>
        {!import.meta.env.VITE_ONEDRIVE_CLIENT_ID && (
          <label className="field">
            <span>App ID (from your Microsoft app registration)</span>
            <input value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          </label>
        )}
        {error && <p className="error-box">{error}</p>}
        <div className="row">
          <button className="btn primary" onClick={() => void connect()} disabled={!appId.trim()}>
            Sign in to OneDrive
          </button>
          <button className="btn" onClick={onClose}>Cancel</button>
        </div>
        <p className="muted small">You'll go to Microsoft to sign in, then come straight back here.</p>
      </Modal>
    );
  }

  const books = (items ?? []).filter((i) => !i.isFolder && BOOK_FILE.test(i.name));
  const folders = (items ?? []).filter((i) => i.isFolder && !i.name.startsWith('.'));
  return (
    <Modal title="Import from OneDrive" onClose={onClose}>
      <nav className="drive-path" aria-label="Folder">
        {path.map((p, i) => (
          <span key={p.id ?? 'root'}>
            {i > 0 && ' › '}
            {i < path.length - 1 ? (
              <button className="link" onClick={() => setPath(path.slice(0, i + 1))} disabled={!!busy}>
                {p.name}
              </button>
            ) : (
              <strong>{p.name}</strong>
            )}
          </span>
        ))}
      </nav>
      {error && <p className="error-box">{error}</p>}
      {busy ? (
        <p className="info-box" role="status">{busy}</p>
      ) : (
        path.length > 1 && (
          <button className="btn primary drive-import" onClick={() => void importFolder()}>
            Import “{here.name}” and its subfolders
          </button>
        )
      )}
      {items === null && !error ? (
        <p className="loading">Loading…</p>
      ) : (
        <ul className="export-list drive-list">
          {folders.map((f) => (
            <li key={f.id}>
              <button className="export-item drive-item" disabled={!!busy} onClick={() => setPath([...path, { id: f.id, name: f.name }])}>
                <Icon name="folder" />
                <span className="export-label">{f.name}</span>
                <span className="muted small">{f.childCount ?? ''}</span>
              </button>
            </li>
          ))}
          {books.map((b) => (
            <li key={b.id}>
              <button className="export-item drive-item" disabled={!!busy} onClick={() => void run(async () => [{ item: b, dirs: [] }])} aria-label={`Import ${b.name}`}>
                <Icon name="read" />
                <span className="export-label">{b.name}</span>
                <span className="muted small">{size(b.size)}</span>
              </button>
            </li>
          ))}
          {items && !folders.length && !books.length && <li className="muted small">No folders or books here.</li>}
        </ul>
      )}
      {path.length === 1 && !busy && <p className="muted small">Open the folder you want, then import it. Tap a book to import just that one.</p>}
    </Modal>
  );
}
