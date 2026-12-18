import { useEffect, useState, type ReactNode } from 'react';
import { getBook, listFolders } from '../storage/db';
import { lockedIn } from '../book/folderTree';
import { isUnlocked, onLockChange, unlockBook, setUpLock, markUnlocked, LockError } from '../security/faceLock';
import { Icon } from './icons';
import { navigate } from './util';

/**
 * Shows its children only when the book (and the folders it's in) aren't locked, or have been
 * unlocked with Face ID since the app was last in the background.
 */
export function LockGate({ bookId, children }: { bookId: string; children: ReactNode }) {
  const [keys, setKeys] = useState<string[] | null>(null); // ids that must be unlocked
  const [, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const b = await getBook(bookId);
      // The book, plus every locked folder it sits in (folders can be inside folders).
      const need = [...lockedIn(await listFolders(), b?.folderId), ...(b?.locked ? [bookId] : [])];
      if (!cancelled) setKeys(need);
    })();
    return () => {
      cancelled = true;
    };
  }, [bookId]);
  useEffect(() => onLockChange(() => setTick((t) => t + 1)), []);

  if (keys === null) return <div className="loading">Loading…</div>;
  if (keys.every(isUnlocked)) return <>{children}</>;
  return <LockScreen keys={keys} what="book" />;
}

/** One Face ID check unlocks everything in `keys` (e.g. a book and the locked folder it's in). */
export function LockScreen({ keys, what }: { keys: string[]; what: 'book' | 'folder' }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const unlock = async () => {
    setBusy(true);
    setError(null);
    try {
      await unlockBook(keys[0]);
      keys.slice(1).forEach(markUnlocked);
    } catch (e) {
      setError(e instanceof LockError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // For when the passkey was deleted. Setting up again needs Face ID or the passcode itself,
  // so it doesn't let anyone else in. (No confirm() first: Safari needs the tap for Face ID.)
  const reset = async () => {
    setError(null);
    try {
      await setUpLock();
      keys.forEach(markUnlocked);
    } catch (e) {
      setError(e instanceof LockError ? e.message : String(e));
    }
  };

  return (
    <div className="lock-screen">
      <header className="toolbar">
        <button className="btn ghost tool" onClick={() => navigate('#/')} aria-label="Back to library" title="Library">
          <Icon name="back" />
          <span className="tool-label">Library</span>
        </button>
      </header>
      <div className="lock-body">
        <span className="lock-badge"><Icon name="lock" /></span>
        <h2>This {what} is locked</h2>
        <p className="muted">Use Face ID to open it.</p>
        <button className="btn primary big" onClick={unlock} disabled={busy}>
          {busy ? 'Waiting for Face ID…' : 'Unlock with Face ID'}
        </button>
        {error && (
          <>
            <p className="error-box">{error}</p>
            <p className="muted small">If Face ID keeps failing, for example after deleting the Pagefork passkey from Passwords:</p>
            <button className="btn small" onClick={reset}>Set up Face ID again</button>
          </>
        )}
      </div>
    </div>
  );
}
