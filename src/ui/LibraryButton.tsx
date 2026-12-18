import { Icon } from './icons';
import { libraryRoute, navigate } from './util';

/**
 * "← Library" on wide screens, just the arrow on phones. `to` overrides where it goes (a folder
 * page goes to the folder it's in), and `label` names that place.
 */
export function LibraryButton({ to, label }: { to?: string; label?: string } = {}) {
  const name = label ?? 'Library';
  return (
    <button className="btn ghost tool" onClick={() => navigate(to ?? libraryRoute())} aria-label={label ? `Back to ${label}` : 'Back to library'} title={name}>
      <Icon name="back" />
      <span className="tool-label">{name}</span>
    </button>
  );
}
