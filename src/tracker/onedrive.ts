/**
 * OneDrive sync for the reading log, using Microsoft Graph.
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
const SCOPES = 'Files.ReadWrite.AppFolder offline_access openid';
const K = {
  clientId: 'pagefork:onedrive-client-id',
  tokens: 'pagefork:onedrive-tokens',
  pending: 'pagefork:onedrive-pending',
  connected: 'pagefork:onedrive-connected',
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

/** Whether OneDrive has been connected on this device (even if the sign-in has since expired). */
export function isConnected(): boolean {
  return store.get(K.connected) === '1';
}

function tokens(): Tokens | null {
  try {
    return JSON.parse(store.get(K.tokens) ?? 'null');
  } catch {
    return null;
  }
}

function saveTokens(t: { access_token: string; expires_in: number; refresh_token?: string }) {
  store.set(K.tokens, JSON.stringify({ access: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000, refresh: t.refresh_token } satisfies Tokens));
  store.set(K.connected, '1');
}

export function disconnect(): void {
  store.set(K.tokens, null);
  store.set(K.connected, null);
}

const redirectUri = () => window.location.origin + window.location.pathname;

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/** Goes to Microsoft's sign-in page. Comes back to the same screen afterwards. */
export async function signIn({ silent = false } = {}): Promise<void> {
  const id = clientId();
  if (!id) throw new OneDriveError('Add the OneDrive app ID first.');
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  store.set(K.pending, JSON.stringify({ verifier, state, hash: window.location.hash, silent }));
  const q = new URLSearchParams({
    client_id: id,
    response_type: 'code',
    redirect_uri: redirectUri(),
    response_mode: 'query',
    scope: SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  if (silent) q.set('prompt', 'none');
  window.location.assign(`${AUTHORITY}/authorize?${q}`);
}

async function tokenRequest(body: Record<string, string>): Promise<void> {
  const res = await fetch(`${AUTHORITY}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId(), scope: SCOPES, ...body }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) throw new OneDriveError(json.error_description?.split('\n')[0] || 'Microsoft sign-in failed.', true);
  saveTokens(json);
}

/**
 * Call once at start-up, before the app reads the address: finishes a sign-in if Microsoft just
 * sent us back, then tidies the address. Returns a message if signing in failed.
 */
export async function completeSignIn(): Promise<string | null> {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('state')) return null;
  let pending: { verifier: string; state: string; hash: string; silent: boolean } | null = null;
  try {
    pending = JSON.parse(store.get(K.pending) ?? 'null');
  } catch {
    /* ignore */
  }
  store.set(K.pending, null);
  window.history.replaceState(null, '', window.location.pathname + (pending?.hash || window.location.hash));
  if (!pending || params.get('state') !== pending.state) return null; // not ours
  const err = params.get('error');
  if (err) {
    // A silent attempt that needs you to sign in properly: do that.
    if (pending.silent && ['login_required', 'interaction_required', 'consent_required'].includes(err)) {
      await signIn();
      return null;
    }
    return params.get('error_description')?.split('\n')[0] || 'OneDrive sign-in was cancelled.';
  }
  const code = params.get('code');
  if (!code) return null;
  try {
    await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: pending.verifier });
    return null;
  } catch (e) {
    return (e as Error).message;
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
  const res = await fetch(`${GRAPH}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${await accessToken()}` } });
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
