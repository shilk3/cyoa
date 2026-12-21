import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import App from './App';
import { applyTheme } from './ui/theme';
import { completeSignIn } from './tracker/onedrive';
import { startSync } from './tracker/sync';

applyTheme();

// Coming back from Microsoft's sign-in page: finish that (and tidy the address) before the app
// reads the address.
void completeSignIn()
  .catch((e: Error) => ({ problem: e.message, after: undefined })) // never let a sign-in problem stop the app opening
  .then(({ problem, after }) => {
  try {
    if (problem) sessionStorage.setItem('pagefork:onedrive-problem', problem);
    if (after) sessionStorage.setItem('pagefork:after-signin', after);
  } catch {
    /* private browsing */
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  startSync();
});

// Register the offline service worker in production builds only (it would cache stale dev modules).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
