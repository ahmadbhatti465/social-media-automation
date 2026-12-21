/** Route-level skeleton shown while any (app) page streams in. */
export default function Loading() {
  return (
    <div className="skel-page" aria-busy="true" aria-live="polite">
      <div className="skel-head">
        <div className="skeleton" />
        <div className="skeleton" />
      </div>
      <div className="grid grid-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="skeleton skel-stat" />
        ))}
      </div>
      <div className="grid grid-2" style={{ marginTop: 18 }}>
        <div className="skeleton skel-card" />
        <div className="skeleton skel-card" />
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
