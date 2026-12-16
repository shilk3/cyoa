import { Icon } from './icons';
import { libraryRoute, navigate } from './util';

/** "← Library" on wide screens, just the arrow on phones. */
/** `to` overrides where it goes (a folder page's own back button always goes to the main library). */
export function LibraryButton({ to }: { to?: string } = {}) {
  return (
    <button className="btn ghost tool" onClick={() => navigate(to ?? libraryRoute())} aria-label="Back to library" title="Library">
      <Icon name="back" />
      <span className="tool-label">Library</span>
    </button>
  );
}
