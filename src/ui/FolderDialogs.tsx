import { useEffect, useState } from 'react';
import type { Book, Folder } from '../book/types';
import {
  checkPassword,
  deleteHiddenFolders,
  hasPassword,
  hideAgain,
  isRevealed,
  MIN_PASSWORD_LENGTH,
  onHiddenChange,
  reveal,
  setPassword,
} from '../security/hiddenFolders';

/**
 * Phones offer to save anything typed into a real password field, and that prompt keeps coming
 * back. This field is a plain text box drawn with dots instead (where the browser can do that), so
 * there's no password for the phone to offer to save. Browsers that can't draw the dots get a
 * normal password field.
 */
const CAN_MASK = typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc');

function SecretInput({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <input
      type={CAN_MASK ? 'text' : 'password'}
      className={CAN_MASK ? 'secret-input' : undefined}
      autoComplete="off"
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      data-1p-ignore=""
      data-lpignore="true"
      data-bwignore=""
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * Hidden-folders password. `set`: choose one (when hiding the first folder). `change`: needs the
 * current one. `enter`: shows hidden folders; offers "Forgot password?", whose only way out is
 * deleting the hidden folders and their books.
 */
export function PasswordDialog({ mode, onDone, onClose }: { mode: 'set' | 'enter' | 'change'; onDone: () => void; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [confirmText, setConfirmText] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'enter') {
        if (!(await reveal(pw))) {
          setError("That isn't the password.");
          return;
        }
      } else {
        if (mode === 'change' && !(await checkPassword(current))) {
          setError("The current password isn't right.");
          return;
        }
        if (pw !== again) {
          setError("The two passwords don't match.");
          return;
        }
        await setPassword(pw);
      }
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (forgot) {
    return (
      <Modal title="Forgot the password?" onClose={onClose}>
        <p>
          There's no way to show hidden folders without the password. What you can do is <strong>delete every hidden folder and all the books in
          them</strong>, which also clears the password so you can set a new one.
        </p>
        <p className="muted small">Folders that aren't hidden, and books outside hidden folders, are kept. This can't be undone.</p>
        <label className="field">
          <span>Type DELETE to confirm</span>
          <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoCapitalize="characters" />
        </label>
        {error && <p className="error-box">{error}</p>}
        <div className="row">
          <button
            className="btn danger-solid"
            disabled={confirmText.trim().toUpperCase() !== 'DELETE' || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await deleteHiddenFolders();
                onDone();
              } catch (err) {
                setError((err as Error).message);
                setBusy(false);
              }
            }}
          >
            Delete hidden folders and their books
          </button>
          <button className="btn" onClick={() => setForgot(false)}>Back</button>
        </div>
      </Modal>
    );
  }

  const title = mode === 'set' ? 'Set a password for hidden folders' : mode === 'change' ? 'Change password' : 'Show hidden folders';
  return (
    <Modal title={title} onClose={onClose}>
      <form className="password-form" onSubmit={submit}>
        {mode === 'set' && (
          <p className="muted small">
            You'll need it to show hidden folders again. There's no way to recover it: if you forget it, the only option is to delete the hidden
            folders and their books.
          </p>
        )}
        {mode === 'change' && (
          <label className="field">
            <span>Current password</span>
            <SecretInput value={current} onChange={setCurrent} />
          </label>
        )}
        <label className="field">
          <span>{mode === 'enter' ? 'Password' : 'New password'}</span>
          <SecretInput autoFocus value={pw} onChange={setPw} />
        </label>
        {mode !== 'enter' && (
          <label className="field">
            <span>Type it again</span>
            <SecretInput value={again} onChange={setAgain} />
          </label>
        )}
        {error && <p className="error-box">{error}</p>}
        <div className="row">
          <button className="btn primary" type="submit" disabled={busy || pw.length < (mode === 'enter' ? 1 : MIN_PASSWORD_LENGTH)}>
            {busy ? 'Checking…' : mode === 'enter' ? 'Show' : 'Save password'}
          </button>
          <button className="btn" type="button" onClick={onClose}>Cancel</button>
        </div>
        {mode === 'enter' && (
          <button type="button" className="link small" onClick={() => setForgot(true)}>Forgot password?</button>
        )}
      </form>
    </Modal>
  );
}

/** The hidden-folders part of the settings (cog) panel. */
export function HiddenFoldersSettings({ onChanged }: { onChanged: () => void }) {
  const [hasPw, setHasPw] = useState<boolean | null>(null);
  const [revealed, setRevealed] = useState(isRevealed());
  const [dialog, setDialog] = useState<'enter' | 'change' | null>(null);

  useEffect(() => {
    void hasPassword().then(setHasPw);
    return onHiddenChange(() => {
      setRevealed(isRevealed());
      void hasPassword().then(setHasPw);
    });
  }, []);

  return (
    <div className="setting-row hidden-settings">
      <span>Hidden folders</span>
      {hasPw === false ? (
        <p className="muted small">To hide a folder, choose Hide from its ⋯ menu. You'll set a password then.</p>
      ) : revealed ? (
        <>
          <p className="muted small">Showing until you leave the app.</p>
          <button
            className="btn"
            onClick={() => {
              hideAgain();
              onChanged();
            }}
          >
            Hide them again
          </button>
          <button className="btn" onClick={() => setDialog('change')}>Change password</button>
        </>
      ) : (
        <button className="btn" onClick={() => setDialog('enter')} disabled={hasPw === null}>Show hidden folders</button>
      )}
      {dialog && (
        <PasswordDialog
          mode={dialog}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

/** Choose a folder for a book. */
export function MoveDialog({
  book,
  folders,
  onMove,
  onClose,
}: {
  book: Book;
  folders: Folder[];
  onMove: (folderId: string | null) => void;
  onClose: () => void;
}) {
  return (
    <Modal title={`Move “${book.manifest.title}”`} onClose={onClose}>
      <ul className="export-list">
        <li>
          <button className="export-item" disabled={!book.folderId} onClick={() => onMove(null)}>
            <span className="export-label">Library</span>
            <span className="muted small">Not in a folder</span>
          </button>
        </li>
        {folders.map((f) => (
          <li key={f.id}>
            <button className="export-item" disabled={book.folderId === f.id} onClick={() => onMove(f.id)}>
              <span className="export-label">{f.name}</span>
              <span className="muted small">{[f.locked && 'Locked', f.hidden && 'Hidden'].filter(Boolean).join(' · ') || 'Folder'}</span>
            </button>
          </li>
        ))}
        <li>
          <button
            className="export-item"
            onClick={() => {
              const name = prompt('New folder name');
              if (name?.trim()) onMove(`new:${name.trim()}`);
            }}
          >
            <span className="export-label">New folder…</span>
            <span className="muted small">Create a folder and move the book into it</span>
          </button>
        </li>
      </ul>
    </Modal>
  );
}
