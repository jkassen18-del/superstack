interface Choice { name: string; about: string }
export const step = (key: string, at: number, count: number) => (at + (key === 'ArrowDown' ? 1 : -1) + count) % count;

/** A list that opens at the cursor while typing. The text keeps the focus, and the status line reads out the choice. */
export function Menu<T extends Choice>({ label, found, at, x, y, up, pick }: { label: string; found: T[]; at: number; x: number; y: number; /** `y` is the bottom edge. */ up?: boolean; pick: (choice: T) => void }) {
  const on = found[at];
  return (
    <>
      {!!found.length && (
        <ul className="slash" role="listbox" tabIndex={0} aria-label={label} style={{ left: x, top: y, translate: up ? '0 -100%' : undefined }}>
          {found.map((c, i) => <li key={c.name} role="option" aria-selected={i === at} ref={(el) => { if (i === at) el?.scrollIntoView({ block: 'nearest' }); }} onMouseDown={(e) => { e.preventDefault(); pick(c); }}><strong>{c.name}</strong><small>{c.about}</small></li>)}
        </ul>
      )}
      <span className="sr" role="status">{on ? `${on.name}, ${at + 1} of ${found.length}. Press Enter to insert.` : ''}</span>
    </>
  );
}
