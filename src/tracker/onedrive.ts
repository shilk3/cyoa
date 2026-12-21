/**
 * OneDrive sync for the reading log, using Microsoft Graph.
 *
 * Two things use it: syncing the reading log (only Pagefork's own app folder,
 * Files.ReadWrite.AppFolder), and importing books from anywhere in OneDrive (read-only access to
 * your files, Files.Read, asked for only when you first import from OneDrive).
 *
 * Signing in uses the standard browser flow for apps with no server (OAuth 2 authorization code
 * with PKCE): Pagefork sends you to Microsoft's sign-in page, which sends you back with a one-time
 * code that's swapped for a short-lived access token. Pagefork only asks for its own app folder
 * in OneDrive (Files.ReadWrite.AppFolder), so it can't see anything else there: the files go in
 * OneDrive → Apps → (the app's name).
 *
 * Microsoft limits sign-ins for apps like this to 24 hours, after which one tap reconnects
 * (usually without typing your password again). Nothing is lost meanwhile: the log keeps working
 * on this device and syncs when you reconnect.
 *
 * The app ID (client ID) comes from registering the app in Microsoft Entra / Azure. It isn't a
 * secret; it can be built in (VITE_ONEDRIVE_CLIENT_ID) or entered in the app.
 */

const AUTHORITY = 'https://login.microsoftonline.com/common/oauth2/v2.0';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const SYNC_SCOPES = 'Files.ReadWrite.AppFolder offline_access openid';
const READ_SCOPES = `${SYNC_SCOPES} Files.Read`;
const K = {
  clientId: 'pagefork:onedrive-client-id',
  tokens: 'pagefork:onedrive-tokens',
  pending: 'pagefork:onedrive-pending',
  connected: 'pagefork:onedrive-connected', // reading-log sync switched on
  scopes: 'pagefork:onedrive-scopes', // what the current sign-in was granted
};

interface Tokens {
  access: string;
  expires: number; // ms since epoch
  refresh?: string;
}

export class OneDriveError extends Error {
  readonly needsSignIn: boolean;
  constructor(message: string, needsSignIn = false) {
    super(message);
    this.needsSignIn = needsSignIn;
  }
}

const store = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string | null) {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {
      /* private browsing: sync just won't persist */
    }
  },
};

export function clientId(): string {
  return store.get(K.clientId) || (import.meta.env.VITE_ONEDRIVE_CLIENT_ID as string | undefined) || '';
}

export function setClientId(id: string): void {
  store.set(K.clientId, id.trim() || null);
}

/** Whether reading-log sync is switched on for this device (even if the sign-in has since expired). */
export function isConnected(): boolean {
  return store.get(K.connected) === '1';
}

/** Switches reading-log sync on, using the current sign-in. */
export function enableSync(): void {
  store.set(K.connected, '1');
}

/** Whether there's a sign-in (possibly needing a refresh) to use. */
export function isSignedIn(): boolean {
  return !!tokens();
}

/** Whether the sign-in can read your OneDrive files (needed to import books from it). */
export function canReadFiles(): boolean {
  return isSignedIn() && (store.get(K.scopes) ?? '').split(' ').includes('Files.Read');
}

function tokens(): Tokens | null {
  try {
    return JSON.parse(store.get(K.tokens) ?? 'null');
  } catch {
    return null;
  }
}

function saveTokens(t: { access_token: string; expires_in: number; refresh_token?: string }) {
  const old = tokens();
  store.set(K.tokens, JSON.stringify({ access: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000, refresh: t.refresh_token ?? old?.refresh } satisfies Tokens));
}

/** Signs out of OneDrive on this device (and stops reading-log sync). */
export function disconnect(): void {
  store.set(K.tokens, null);
  store.set(K.connected, null);
  store.set(K.scopes, null);
}

const scopes = () => store.get(K.scopes) || SYNC_SCOPES;

const redirectUri = () => window.location.origin + window.location.pathname;

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

interface Pending {
  verifier: string;
  state: string;
  hash: string;
  silent: boolean;
  scopes: string;
  sync: boolean; // switch reading-log sync on afterwards
  after?: string; // something to carry on with afterwards, e.g. 'onedrive-import'
}

/**
 * Goes to Microsoft's sign-in page and comes back to the same screen. `readFiles` also asks to
 * read your OneDrive files (for importing books); `sync` switches reading-log sync on afterwards.
 */
export async function signIn({ silent = false, readFiles = canReadFiles(), sync = isConnected(), after }: { silent?: boolean; readFiles?: boolean; sync?: boolean; after?: string } = {}): Promise<void> {
  const id = clientId();
  if (!id) throw new OneDriveError('Add the OneDrive app ID first.');
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const want = readFiles ? READ_SCOPES : SYNC_SCOPES;
  store.set(K.pending, JSON.stringify({ verifier, state, hash: window.location.hash, silent, scopes: want, sync, after } satisfies Pending));
  const q = new URLSearchParams({
    client_id: id,
    response_type: 'code',
    redirect_uri: redirectUri(),
    response_mode: 'query',
    scope: want,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  if (silent) q.set('prompt', 'none');
  window.location.assign(`${AUTHORITY}/authorize?${q}`);
}

async function tokenRequest(body: Record<string, string>, scope = scopes()): Promise<void> {
  const res = await fetch(`${AUTHORITY}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId(), scope, ...body }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) throw new OneDriveError(json.error_description?.split('\n')[0] || 'Microsoft sign-in failed.', true);
  saveTokens(json);
  store.set(K.scopes, scope);
}

/**
 * Call once at start-up, before the app reads the address: finishes a sign-in if Microsoft just
 * sent us back, then tidies the address. Returns a message if signing in failed, and what to
 * carry on with.
 */
export async function completeSignIn(): Promise<{ problem: string | null; after?: string }> {
  const none = { problem: null };
  const params = new URLSearchParams(window.location.search);
  if (!params.has('state')) return none;
  let pending: Pending | null = null;
  try {
    pending = JSON.parse(store.get(K.pending) ?? 'null');
  } catch {
    /* ignore */
  }
  store.set(K.pending, null);
  window.history.replaceState(null, '', window.location.pathname + (pending?.hash || window.location.hash));
  if (!pending || params.get('state') !== pending.state) return none; // not ours
  const err = params.get('error');
  if (err) {
    // A silent attempt that needs you to sign in properly: do that.
    if (pending.silent && ['login_required', 'interaction_required', 'consent_required'].includes(err)) {
      await signIn({ readFiles: pending.scopes === READ_SCOPES, sync: pending.sync, after: pending.after });
      return none;
    }
    return { problem: params.get('error_description')?.split('\n')[0] || 'OneDrive sign-in was cancelled.' };
  }
  const code = params.get('code');
  if (!code) return none;
  try {
    await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: pending.verifier }, pending.scopes);
    if (pending.sync) enableSync();
    return { problem: null, after: pending.after };
  } catch (e) {
    return { problem: (e as Error).message };
  }
}

async function accessToken(): Promise<string> {
  const t = tokens();
  if (t && t.expires > Date.now()) return t.access;
  if (t?.refresh) {
    try {
      await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh });
      return tokens()!.access;
    } catch {
      /* expired: fall through */
    }
  }
  throw new OneDriveError('The OneDrive sign-in has expired.', true);
}

async function graph(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(path.startsWith('https://') ? path : `${GRAPH}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${await accessToken()}` } });
  if (res.status === 401) {
    store.set(K.tokens, JSON.stringify({ ...tokens(), expires: 0 }));
    throw new OneDriveError('The OneDrive sign-in has expired.', true);
  }
  return res;
}

const itemPath = (name: string) => `/me/drive/special/approot:/${encodeURIComponent(name)}`;

/** Reads a file from the app folder; null if it isn't there yet. */
export async function readFile(name: string): Promise<string | null> {
  const meta = await graph(itemPath(name));
  if (meta.status === 404) return null;
  if (!meta.ok) throw new OneDriveError(`OneDrive said ${meta.status} reading ${name}.`);
  const url = (await meta.json())['@microsoft.graph.downloadUrl'] as string | undefined;
  if (!url) throw new OneDriveError(`OneDrive didn't give a download link for ${name}.`);
  const res = await fetch(url); // a pre-signed link: no sign-in header
  if (!res.ok) throw new OneDriveError(`Couldn't download ${name} from OneDrive.`);
  return res.text();
}

/** Writes (creates or replaces) a file in the app folder. */
export async function writeFile(name: string, content: string, type: string): Promise<void> {
  const res = await graph(`${itemPath(name)}:/content`, { method: 'PUT', headers: { 'Content-Type': type }, body: content });
  if (!res.ok) throw new OneDriveError(`OneDrive said ${res.status} saving ${name}.`);
}

export interface DriveItem {
  id: string;
  name: string;
  size: number;
  isFolder: boolean;
  childCount?: number;
  downloadUrl?: string;
}

/** What's in a OneDrive folder (the top of your OneDrive when `folderId` is left out). */
export async function listFolder(folderId?: string): Promise<DriveItem[]> {
  if (!canReadFiles()) throw new OneDriveError('Pagefork needs permission to read your OneDrive files.', true);
  const out: DriveItem[] = [];
  let next: string | undefined = `${folderId ? `/me/drive/items/${encodeURIComponent(folderId)}` : '/me/drive/root'}/children?$top=200`;
  while (next) {
    const res = await graph(next);
    if (res.status === 403) throw new OneDriveError('Pagefork needs permission to read your OneDrive files.', true);
    if (!res.ok) throw new OneDriveError(`OneDrive said ${res.status} listing a folder.`);
    const json = await res.json();
    for (const v of json.value ?? []) {
      out.push({
        id: v.id,
        name: v.name,
        size: v.size ?? 0,
        isFolder: !!v.folder,
        childCount: v.folder?.childCount,
        downloadUrl: v['@microsoft.graph.downloadUrl'],
      });
    }
    next = json['@odata.nextLink'];
  }
  return out.sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Downloads a file listed by listFolder. */
export async function downloadItem(item: DriveItem): Promise<Blob> {
  let url = item.downloadUrl;
  if (!url) {
    const res = await graph(`/me/drive/items/${encodeURIComponent(item.id)}`);
    if (!res.ok) throw new OneDriveError(`Couldn't find ${item.name} in OneDrive.`);
    url = (await res.json())['@microsoft.graph.downloadUrl'];
  }
  const res = await fetch(url!); // pre-signed link: no sign-in header
  if (!res.ok) throw new OneDriveError(`Couldn't download ${item.name} from OneDrive.`);
  return res.blob();
}
