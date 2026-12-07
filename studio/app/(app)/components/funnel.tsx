export function Funnel({ rows }: { rows: [string, number][] }) {
  const max = Math.max(1, ...rows.map(([, n]) => n));
  return (
    <div className="funnel" role="list" aria-label="Lead funnel">
      {rows.map(([label, n]) => (
        <div className="funnel-row" key={label} role="listitem">
          <span className="funnel-label">{label}</span>
          <div className="funnel-track" role="presentation">
            <div
              className="funnel-fill"
              style={{ width: `${Math.max(2, Math.round((n / max) * 100))}%` }}
            />
          </div>
          <span className="funnel-value">{n.toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}
