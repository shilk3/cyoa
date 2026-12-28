import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Book, Folder, Progress } from '../book/types';
import { listBooks, deleteBook, getProgress, finishCount, getSave, getPosition, putBook, listGames, listFolders, putFolder, deleteFolder } from '../storage/db';
import type { OnlineGame } from '../book/types';
import { isEpub } from '../book/types';
import { playersFromStoryJson } from '../ink/multiplayer';
import { useObjectUrl } from './hooks';
import { navigate, pickFiles, pickFolder, canPickFolder, rememberLibraryRoute } from './util';
import { childrenOf, descendants, isHiddenIn, lockedIn, parentOf, pathName } from '../book/folderTree';
import { ToolButton } from './icons';
import { DropPanel } from './DropPanel';
import { ThemePicker } from './ThemePicker';
import { Icon, type IconName } from './icons';
import { isUnlocked, lockAvailable, lockIsSetUp, markUnlocked, onLockChange, setUpLock, unlockBook, verifyUser, LockError } from '../security/faceLock';
import { hasPassword, isRevealed, onHiddenChange } from '../security/hiddenFolders';
import { HiddenFoldersSettings, MoveDialog, PasswordDialog } from './FolderDialogs';
import { LibraryButton } from './LibraryButton';
import { LockScreen } from './LockGate';
import { EntryDialog } from './ReadingLog';
import { entryForBook, keepPrivateWhenDeleted, newEntry, today } from '../tracker/log';
import type { LogEntry } from '../book/types';

// Import/export code includes the ink compiler; load it only when needed.
const ops = () => import('../book/ops');
const folderImport = () => import('../book/folderImport');

/**
 * What Import files… offers. iPhone only knows .epub and .zip by name, so .pagefork and .ink
 * files would be greyed out; "application/octet-stream" (any file) keeps them pickable, and
 * because no image or video types are listed, iPhone skips the Photo Library / Take Photo menu
 * and opens Files straight away.
 */
const BOOK_TYPES = '.epub,.pagefork,.inkbook,.ink,.json,.zip,application/epub+zip,application/zip,application/json,text/plain,application/octet-stream';
const OneDriveImport = lazy(() => import('./OneDriveImport').then((m) => ({ default: m.OneDriveImport })));
const ExportDialog = lazy(() => import('./ExportDialog').then((m) => ({ default: m.ExportDialog })));

interface Entry {
  book: Book;
  progress: Progress;
  started: boolean;
  percent: number | null; // e-books only
}

/**
 * The library: folders and books. With `folderId`, the books in that folder. Locked folders need
 * Face ID to open; hidden folders appear only after the hidden-folders password (settings panel).
 */
export function Library({ folderId }: { folderId?: string }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [moving, setMoving] = useState<Book | null>(null);
  const [movingFolder, setMovingFolder] = useState<Folder | null>(null);
  const [importing, setImporting] = useState<string | null>(null); // progress line while importing
  const [notice, setNotice] = useState<string | null>(null); // what the last import did
  // Back from Microsoft's sign-in to import from OneDrive: carry straight on.
  const [fromOneDrive, setFromOneDrive] = useState(() => {
    try {
      return sessionStorage.getItem('pagefork:after-signin') === 'onedrive-import';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.removeItem('pagefork:after-signin');
    } catch {
      /* private browsing */
    }
  }, []);
  const [passwordFor, setPasswordFor] = useState<Folder | null>(null); // folder waiting to be hidden once a password is set
  const [, setHiddenTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<Book | null>(null);
  const [logging, setLogging] = useState<{ entry: LogEntry; isNew: boolean } | null>(null);
  const [games, setGames] = useState<OnlineGame[]>([]);
  const [dragging, setDragging] = useState(false);
  const [showTheme, setShowTheme] = useState(false);
  const [canLock, setCanLock] = useState(false);
  const [, setLockTick] = useState(0);
  useEffect(() => {
    void lockAvailable().then(setCanLock);
    const offLock = onLockChange(() => setLockTick((t) => t + 1));
    const offHidden = onHiddenChange(() => setHiddenTick((t) => t + 1));
    return () => {
      offLock();
      offHidden();
    };
  }, []);
  useEffect(() => rememberLibraryRoute(window.location.hash), [folderId]);

  /** Runs `fn` after Face ID when the book is locked and not yet open in this session. */
  const guarded = (b: Book, fn: () => void | Promise<void>) => async () => {
    setError(null);
    try {
      if (b.locked && !isUnlocked(b.id)) await unlockBook(b.id);
      await fn();
    } catch (e) {
      setError(e instanceof LockError ? e.message : (e as Error).message);
    }
  };

  const toggleLock = (b: Book) => async () => {
    setError(null);
    try {
      if (b.locked) {
        await verifyUser();
      } else if (!lockIsSetUp()) {
        await setUpLock();
      }
      await putBook({ ...b, locked: !b.locked });
      await refresh();
    } catch (e) {
      setError(e instanceof LockError ? e.message : (e as Error).message);
    }
  };
  const refresh = useCallback(async () => {
    setGames(await listGames());
    setFolders(await listFolders());
    const books = await listBooks();
    setEntries(
      await Promise.all(
        books.map(async (book) => {
          if (isEpub(book)) {
            const pos = await getPosition(book.id);
            return { book, progress: { bookId: book.id, endings: [] }, started: !!pos, percent: pos?.percent ?? null };
          }
          return { book, progress: await getProgress(book.id), started: !!(await getSave(book.id, 'auto')), percent: null };
        }),
      ),
    );
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const doImport = async (files: File[]) => {
    setError(null);
    setNotice(null);
    for (const f of files) {
      try {
        // A .zip is either one Pagefork book or a zipped folder of books (Files → Compress).
        if (/\.zip$/i.test(f.name)) {
          const items = await (await folderImport()).itemsFromZip(f);
          if (items) {
            await importTree(items);
            continue;
          }
        }
        const b = await (await ops()).importFile(f);
        if (folderId) await putBook({ ...b, folderId });
      } catch (e) {
        setError(`${f.name}: ${(e as Error).message}`);
      }
    }
    await refresh();
  };

  /** Imports a picked or unzipped folder, subfolders and all, into the folder being viewed. */
  const importTree = async (items: import('../book/folderImport').ImportItem[]) => {
    const fi = await folderImport();
    setImporting('Importing…');
    try {
      const summary = await fi.importItems(items, folderId, (done, total) => setImporting(`Importing ${done} of ${total} books…`));
      setNotice(fi.describeSummary(summary));
    } finally {
      setImporting(null);
      await refresh();
    }
  };

  const onImportFolder = async () => {
    const files = await pickFolder();
    if (!files.length) return;
    setError(null);
    setNotice(null);
    try {
      await importTree((await folderImport()).itemsFromFolderPick(files));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const onNew = async () => {
    const b = await (await ops()).createNewBook();
    if (folderId) await putBook({ ...b, folderId });
    navigate(`#/write/${encodeURIComponent(b.id)}`);
  };

  const newFolder = async (name?: string): Promise<Folder | null> => {
    const n = (name ?? prompt('Folder name') ?? '').trim();
    if (!n) return null;
    const f: Folder = { id: crypto.randomUUID(), name: n.slice(0, 60), created: new Date().toISOString(), ...(folderId ? { parentId: folderId } : {}) };
    await putFolder(f);
    await refresh();
    return f;
  };

  const moveBook = async (b: Book, target: string | null) => {
    let id = target;
    if (target?.startsWith('new:')) id = (await newFolder(target.slice(4)))?.id ?? null;
    await putBook({ ...b, folderId: id ?? undefined });
    setMoving(null);
    await refresh();
  };

  const moveFolder = async (f: Folder, target: string | null) => {
    let id = target;
    if (target?.startsWith('new:')) id = (await newFolder(target.slice(4)))?.id ?? null;
    if (id === f.id || (id && descendants(folders ?? [], f.id).has(id))) return; // can't go inside itself
    await putFolder({ ...f, parentId: id ?? undefined });
    setMovingFolder(null);
    await refresh();
  };

  /** Runs `fn` after Face ID when the folder (or one it's in) is locked and not yet open in this session. */
  const folderGuarded = (f: Folder, fn: () => void | Promise<void>) => async () => {
    setError(null);
    try {
      const need = lockedIn(folders ?? [], f.id).filter((k) => !isUnlocked(k));
      if (need.length) {
        await unlockBook(need[0]);
        need.slice(1).forEach(markUnlocked);
      }
      await fn();
    } catch (e) {
      setError(e instanceof LockError ? e.message : (e as Error).message);
    }
  };

  const toggleFolderLock = (f: Folder) => async () => {
    setError(null);
    try {
      if (f.locked) await verifyUser();
      else if (!lockIsSetUp()) await setUpLock();
      await putFolder({ ...f, locked: !f.locked });
      await refresh();
    } catch (e) {
      setError(e instanceof LockError ? e.message : (e as Error).message);
    }
  };

  const toggleHidden = async (f: Folder) => {
    if (f.hidden) {
      await putFolder({ ...f, hidden: false });
      await refresh();
      return;
    }
    if (!(await hasPassword())) {
      setPasswordFor(f); // set a password first, then hide
      return;
    }
    await putFolder({ ...f, hidden: true });
    if (folderId === f.id) navigate(upRoute);
    await refresh();
  };

  const renameFolder = async (f: Folder) => {
    const name = prompt('Folder name', f.name)?.trim();
    if (!name) return;
    await putFolder({ ...f, name: name.slice(0, 60) });
    await refresh();
  };

  const removeFolder = async (f: Folder) => {
    const count = (entries ?? []).filter((e) => e.book.folderId === f.id).length;
    const subs = childrenOf(folders ?? [], f.id).length;
    const up = parentOf(folders ?? [], f);
    const where = up ? `“${(folders ?? []).find((x) => x.id === up)?.name}”` : 'the library';
    const what = [count && `${count} book${count === 1 ? '' : 's'}`, subs && `${subs} folder${subs === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
    const msg = what
      ? `Delete the folder “${f.name}”? Its ${what} will move to ${where}${f.hidden ? ', where anyone can see them' : ''}.`
      : `Delete the empty folder “${f.name}”?`;
    if (!confirm(msg)) return;
    await deleteFolder(f.id);
    if (folderId === f.id) navigate(upRoute);
    await refresh();
  };

  const allFolders = folders ?? [];
  const folder = folderId ? allFolders.find((f) => f.id === folderId) : undefined;
  const parentFolder = folder ? allFolders.find((f) => f.id === parentOf(allFolders, folder)) : undefined;
  const upRoute = parentFolder ? `#/folder/${encodeURIComponent(parentFolder.id)}` : '#/';
  // Folders shown here: the ones directly inside this folder (or top-level ones in the library).
  const visibleFolders = childrenOf(allFolders, folder?.id).filter((f) => !f.hidden || isRevealed());
  // Folders a book or folder can be moved into: everything not hidden away right now.
  const movableTo = allFolders.filter((f) => isRevealed() || !isHiddenIn(allFolders, f.id));
  const folderIds = new Set(allFolders.map((f) => f.id));
  const shown = (entries ?? []).filter((e) =>
    folderId ? e.book.folderId === folderId : !e.book.folderId || !folderIds.has(e.book.folderId),
  );
  const countIn = (id: string) => ({
    books: (entries ?? []).filter((e) => e.book.folderId === id).length,
    folders: childrenOf(allFolders, id).filter((f) => !f.hidden || isRevealed()).length,
  });

  // A folder page: missing, hidden (until the password is entered) and locked folders all stop here,
  // including when it's a folder inside a hidden or locked one.
  if (folderId && folders !== null) {
    if (!folder || (isHiddenIn(allFolders, folder.id) && !isRevealed())) {
      return (
        <div className="empty-state">
          <p>That folder isn't here.</p>
          <button className="btn" onClick={() => navigate('#/')}>Back to library</button>
        </div>
      );
    }
    const locks = lockedIn(allFolders, folder.id);
    if (!locks.every(isUnlocked)) return <LockScreen keys={locks.filter((k) => !isUnlocked(k))} what="folder" />;
  }

  const onDelete = async (b: Book) => {
    if (!confirm(`Delete “${b.manifest.title}” and your reading progress? This can't be undone. (It stays in your reading log.)`)) return;
    await keepPrivateWhenDeleted([b.id]); // the log entry stays, still private if the book was
    await deleteBook(b.id);
    await refresh();
  };

  return (
    <div
      className={`library ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void doImport(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="top-bar">
        <header className="toolbar">
          {folder ? (
            <>
              <LibraryButton to={upRoute} label={parentFolder ? parentFolder.name : undefined} />
              <h1 className="toolbar-title" title={pathName(allFolders, folder.id)}>{folder.name}</h1>
            </>
          ) : (
            <h1 className="brand">Pagefork</h1>
          )}
          <div className="toolbar-actions">
            <CardMenu label="Import" align="right" trigger={<><Icon name="import" /><span className="tool-label">Import</span></>} triggerClass="btn tool">
              <MenuItem icon="import" onClick={async () => doImport(await pickFiles(BOOK_TYPES, true))} label="Import files">
                <span className="menu-two-line">
                  Import files…
                  <small>Books, or a zipped folder of books</small>
                </span>
              </MenuItem>
              {canPickFolder() && (
                <MenuItem icon="folder" onClick={() => void onImportFolder()} label="Import a folder">
                  <span className="menu-two-line">
                    Import a folder…
                    <small>Keeps its subfolders</small>
                  </span>
                </MenuItem>
              )}
              <MenuItem icon="cloud" onClick={() => setFromOneDrive(true)} label="Import from OneDrive">
                <span className="menu-two-line">
                  From OneDrive…
                  <small>A folder with its subfolders, or single books</small>
                </span>
              </MenuItem>
            </CardMenu>
            {!folder && <ToolButton icon="log" label="Reading log" onClick={() => navigate('#/log')} />}
            <ToolButton icon="settings" label="Settings" active={showTheme} onClick={() => setShowTheme(!showTheme)} />
            <CardMenu label="New" align="right" trigger={<><Icon name="plus" /><span className="tool-label">New</span></>} triggerClass="btn tool primary">
              <MenuItem icon="edit" onClick={onNew}>New book</MenuItem>
              <MenuItem icon="folder" onClick={() => void newFolder()}>{folder ? 'New folder inside' : 'New folder'}</MenuItem>
            </CardMenu>
          </div>
        </header>
        {showTheme && (
          <DropPanel onClose={() => setShowTheme(false)}>
            <ThemePicker />
            <HiddenFoldersSettings
              onChanged={() => {
                // Showing or re-hiding folders is the end of the job, so get the menu out of the way.
                setShowTheme(false);
                void refresh();
              }}
            />
          </DropPanel>
        )}
      </div>

      <main className="shelf-wrap">
        {error && <p className="error-box">{error}</p>}
        {importing && <p className="info-box" role="status">{importing}</p>}
        {notice && !importing && (
          <p className="info-box" role="status">
            {notice} <button className="link small" onClick={() => setNotice(null)}>OK</button>
          </p>
        )}
        {!folder && <OnlineGames games={games} />}
        {visibleFolders.length > 0 && (
          <ul className="shelf folder-shelf">
            {visibleFolders.map((f) => (
              <FolderCard
                key={f.id}
                folder={f}
                count={countIn(f.id)}
                canLock={canLock}
                onOpen={folderGuarded(f, () => navigate(`#/folder/${encodeURIComponent(f.id)}`))}
                onRename={folderGuarded(f, () => renameFolder(f))}
                onToggleLock={toggleFolderLock(f)}
                onToggleHidden={folderGuarded(f, () => toggleHidden(f))}
                onMove={folderGuarded(f, () => setMovingFolder(f))}
                onDelete={folderGuarded(f, () => removeFolder(f))}
              />
            ))}
          </ul>
        )}
        {entries === null ? (
          <p className="loading">Loading…</p>
        ) : folder && shown.length === 0 ? (
          visibleFolders.length === 0 && (
            <div className="empty-state">
              <h2>This folder is empty</h2>
              <p>Move books here with “Move to folder…” in a book's ⋯ menu, or import or write one here.</p>
            </div>
          )
        ) : entries.length === 0 ? (
          <div className="empty-state">
            <h2>Your library is empty</h2>
            <p>Import an e-book (<code>.epub</code>), a Pagefork book (<code>.pagefork</code>) or ink story (<code>.ink</code>), or drop one here. Or start writing your own.</p>
            <button className="btn primary" onClick={onNew}>Write a new book</button>
          </div>
        ) : (
          <ul className="shelf">
            {shown.map((e) => (
              <BookCard
                key={e.book.id}
                entry={e}
                canLock={canLock}
                guarded={(fn) => guarded(e.book, fn)}
                onToggleLock={toggleLock(e.book)}
                onExport={() => setExporting(e.book)}
                onMove={() => setMoving(e.book)}
                onLog={async () => {
                  // An omnibus e-book has an entry per book inside it: show them in the log.
                  if (e.book.parts?.length) return navigate('#/log');
                  const found = await entryForBook(e.book.id);
                  setLogging(
                    found
                      ? { entry: found, isNew: false }
                      : { entry: newEntry({ title: e.book.manifest.title, author: e.book.manifest.author || undefined, bookId: e.book.id, status: 'read', finished: today() }), isNew: true },
                  );
                }}
                onDelete={() => onDelete(e.book)}
              />
            ))}
          </ul>
        )}
      </main>
      {fromOneDrive && (
        <Suspense fallback={null}>
          <OneDriveImport onImport={importTree} onClose={() => setFromOneDrive(false)} />
        </Suspense>
      )}
      {logging && <EntryDialog entry={logging.entry} isNew={logging.isNew} onClose={() => setLogging(null)} />}
      {exporting && (
        <Suspense fallback={null}>
          <ExportDialog book={exporting} onClose={() => setExporting(null)} />
        </Suspense>
      )}
      {moving && (
        <MoveDialog
          title={`Move “${moving.manifest.title}”`}
          current={moving.folderId && folderIds.has(moving.folderId) ? moving.folderId : undefined}
          folders={movableTo}
          onMove={(id) => void moveBook(moving, id)}
          onClose={() => setMoving(null)}
        />
      )}
      {movingFolder && (
        <MoveDialog
          title={`Move folder “${movingFolder.name}”`}
          current={parentOf(allFolders, movingFolder)}
          folders={movableTo.filter((f) => f.id !== movingFolder.id && !descendants(allFolders, movingFolder.id).has(f.id))}
          onMove={(id) => void moveFolder(movingFolder, id)}
          onClose={() => setMovingFolder(null)}
        />
      )}
      {passwordFor && (
        <PasswordDialog
          mode="set"
          onClose={() => setPasswordFor(null)}
          onDone={async () => {
            const f = passwordFor;
            setPasswordFor(null);
            await putFolder({ ...f, hidden: true });
            await refresh();
          }}
        />
      )}
    </div>
  );
}

function FolderCard({
  folder,
  count,
  canLock,
  onOpen,
  onRename,
  onToggleLock,
  onToggleHidden,
  onMove,
  onDelete,
}: {
  folder: Folder;
  count: { books: number; folders: number };
  canLock: boolean;
  onOpen: () => void;
  onRename: () => void;
  onToggleLock: () => void;
  onToggleHidden: () => void;
  onMove: () => void;
  onDelete: () => void;
}) {
  const locked = folder.locked && !isUnlocked(folder.id);
  const countText = [
    `${count.books} book${count.books === 1 ? '' : 's'}`,
    count.folders > 0 && `${count.folders} folder${count.folders === 1 ? '' : 's'}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const name = locked ? 'Locked folder' : folder.name;
  return (
    <li className="card folder-card">
      <button className="cover folder-cover" onClick={onOpen} aria-label={locked ? 'Open locked folder with Face ID' : `Open folder ${folder.name}`}>
        <Icon name={locked ? 'lock' : 'folder'} />
        {!locked && <span className="folder-count">{countText}</span>}
      </button>
      <div className="card-body">
        <h3>{name}</h3>
        <p className="muted small">{[folder.locked && 'Locked', folder.hidden && 'Hidden'].filter(Boolean).join(' · ') || 'Folder'}</p>
        <div className="card-actions">
          <button className="btn small primary" onClick={onOpen}>Open</button>
          <CardMenu label={`More actions for folder ${name}`}>
            {!locked && <MenuItem icon="edit" onClick={onRename}>Rename</MenuItem>}
            <MenuItem icon="folder" onClick={onMove} label={`Move folder ${name}`}>Move to folder…</MenuItem>
            {canLock && (
              <MenuItem icon={folder.locked ? 'unlock' : 'lock'} onClick={onToggleLock} label={folder.locked ? `Remove Face ID lock from folder ${name}` : `Lock folder ${name} with Face ID`}>
                {folder.locked ? 'Remove lock' : 'Lock with Face ID'}
              </MenuItem>
            )}
            <MenuItem icon={folder.hidden ? 'show' : 'hide'} onClick={onToggleHidden} label={folder.hidden ? `Stop hiding folder ${name}` : `Hide folder ${name}`}>
              {folder.hidden ? 'Stop hiding' : 'Hide'}
            </MenuItem>
            <MenuItem icon="trash" danger onClick={onDelete} label={`Delete folder ${name}`}>Delete folder</MenuItem>
          </CardMenu>
        </div>
      </div>
    </li>
  );
}

interface CardProps {
  entry: Entry;
  canLock: boolean;
  guarded: (fn: () => void | Promise<void>) => () => Promise<void>;
  onToggleLock: () => void;
  onExport: () => void;
  onMove: () => void;
  onLog: () => void;
  onDelete: () => void;
}

function BookCard({ entry, canLock, guarded, onToggleLock, onExport, onMove, onLog, onDelete }: CardProps) {
  const { book, progress, started, percent } = entry;
  const readable = isEpub(book) || !!book.storyJson;
  const cover = useObjectUrl(book.cover);
  const id = encodeURIComponent(book.id);
  const m = book.manifest;
  const read = guarded(() => navigate(`#/read/${id}`));
  const players = isEpub(book) ? 1 : playersFromStoryJson(book.storyJson);

  // Locked and not opened since the app was last in the background: show nothing about the book.
  if (book.locked && !isUnlocked(book.id)) {
    return (
      <li className="card">
        <button className="cover" onClick={read} aria-label="Open locked book with Face ID">
          <span className="cover-locked">
            <Icon name="lock" />
            <span>Locked</span>
          </span>
        </button>
        <div className="card-body">
          <h3>Locked book</h3>
          <p className="muted small">Open with Face ID</p>
          <div className="card-actions">
            <button className="btn small primary" onClick={read} disabled={!readable}>Open</button>
            <CardMenu label="More actions for locked book">
              <MenuItem icon="trash" danger onClick={guarded(onDelete)} label="Delete locked book">Delete</MenuItem>
            </CardMenu>
          </div>
        </div>
      </li>
    );
  }

  return (
    <li className="card">
      <button className="cover" onClick={read} aria-label={`Read ${m.title}`}>
        {cover ? (
          <img src={cover} alt="" />
        ) : (
          <span className="cover-generated" style={{ ['--hue' as string]: hueFor(book.id) }}>
            <span className="cover-title">{m.title}</span>
            {m.author && <span className="cover-author">{m.author}</span>}
          </span>
        )}
      </button>
      <div className="card-body">
        <h3>{m.title}</h3>
        {m.author && <p className="muted small">{m.author}</p>}
        <p className="muted small">
          {isEpub(book)
            ? started
              ? percent !== null
                ? `${Math.round(percent * 100)}% read`
                : 'In progress'
              : 'E-book · not started'
            : !book.storyJson
              ? 'Draft: has errors'
              : started || (progress.seen?.length ?? 0) > 0 // also counts pass-and-play and online games
                ? progress.total
                  ? `${Math.min(100, Math.round(((progress.seen?.length ?? 0) / progress.total) * 100))}% read`
                  : 'In progress'
                : 'Not started'}
          {progress.endings.length > 0 && ` · ${progress.endings.length} ending${progress.endings.length === 1 ? '' : 's'} found`}
          {finishCount(progress) > 1 && ` · read ${finishCount(progress)} times`}
        </p>
        {players > 1 && <p className="players-badge small">{players} players · or play solo</p>}
        <div className="card-actions">
          <button className="btn small primary" onClick={read} disabled={!readable}>
            {started ? 'Continue' : 'Read'}
          </button>
          <CardMenu label={`More actions for ${m.title}`}>
            {players > 1 && readable && (
              <MenuItem icon="users" onClick={guarded(() => navigate(`#/party/${id}`))}>Play together on this device</MenuItem>
            )}
            {players > 1 && readable && (
              <MenuItem icon="users" onClick={guarded(() => navigate(`#/online/${id}`))}>Play online with friends</MenuItem>
            )}
            {book.source != null && <MenuItem icon="edit" onClick={() => navigate(`#/write/${id}`)}>Edit</MenuItem>}
            <MenuItem icon="export" onClick={onExport}>Export</MenuItem>
            <MenuItem icon="folder" onClick={onMove} label={`Move ${m.title} to a folder`}>Move to folder…</MenuItem>
            <MenuItem icon="log" onClick={onLog} label={`Reading log for ${m.title}`}>Reading log…</MenuItem>
            {canLock && (
              <MenuItem
                icon={book.locked ? 'unlock' : 'lock'}
                onClick={onToggleLock}
                label={book.locked ? `Remove Face ID lock from ${m.title}` : `Lock ${m.title} with Face ID`}
              >
                {book.locked ? 'Remove lock' : 'Lock with Face ID'}
              </MenuItem>
            )}
            <MenuItem icon="trash" danger onClick={onDelete} label={`Delete ${m.title}`}>Delete</MenuItem>
          </CardMenu>
        </div>
      </div>
    </li>
  );
}

const STATUS: Record<string, string> = { lobby: 'Waiting to start', playing: 'In progress', ended: 'Finished' };

/** Online games on this device, plus a way to join one with a code. */
function OnlineGames({ games }: { games: OnlineGame[] }) {
  return (
    <section className="online-games">
      <div className="online-head">
        <h2>Online games</h2>
        <button className="btn small" onClick={() => navigate('#/join')}>Join a game</button>
      </div>
      {games.length > 0 && (
        <ul>
          {games.map((g) => (
            <li key={g.code}>
              <button className="game-row" onClick={() => navigate(`#/game/${g.code}`)}>
                <strong>{g.title}</strong>
                <span className="muted small">
                  {g.code} · {STATUS[g.state?.game.status ?? 'lobby']}
                  {g.state ? ` · ${g.state.game.players.map((p) => p.name).join(', ')}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** "⋯" button that opens a small menu of less-used actions. Tapping an item or outside closes it. */
function CardMenu({
  label,
  children,
  trigger,
  triggerClass = 'btn small card-more',
  align = 'left',
}: {
  label: string;
  children: ReactNode;
  trigger?: ReactNode;
  triggerClass?: string;
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const [flip, setFlip] = useState(false);
  const [shift, setShift] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);
  // Once open, nudge the menu sideways so no part of it is off the screen.
  useLayoutEffect(() => {
    if (!open || !menuRef.current) return setShift(0);
    const r = menuRef.current.getBoundingClientRect();
    const gap = 8;
    const left = r.left - shift;
    const right = r.right - shift;
    let dx = 0;
    if (right > window.innerWidth - gap) dx = window.innerWidth - gap - right;
    if (left + dx < gap) dx = gap - left;
    if (dx !== shift) setShift(dx);
  }, [open, flip, shift]);
  return (
    <div className="card-menu">
      <button
        className={triggerClass}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          // Open leftwards when a left-aligned menu would run off the right edge (e.g. right-hand column on phones).
          const r = e.currentTarget.getBoundingClientRect();
          setFlip(r.left + 220 > window.innerWidth);
          setOpen(!open);
        }}
      >
        {trigger ?? <Icon name="more" />}
      </button>
      {open && (
        <>
          <div className="menu-backdrop" onClick={() => setOpen(false)} />
          <div
            ref={menuRef}
            className={`menu ${align === 'right' || flip ? 'menu-right' : ''}`}
            style={shift ? { transform: `translateX(${shift}px)` } : undefined}
            role="menu"
            onClick={() => setOpen(false)}
          >
            {children}
          </div>
        </>
      )}
    </div>
  );
}

function MenuItem({ icon, onClick, label, danger, children }: { icon: IconName; onClick: () => void; label?: string; danger?: boolean; children: ReactNode }) {
  return (
    <button role="menuitem" className={`menu-item ${danger ? 'danger' : ''}`} onClick={onClick} aria-label={label}>
      <Icon name={icon} />
      {children}
    </button>
  );
}

function hueFor(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
