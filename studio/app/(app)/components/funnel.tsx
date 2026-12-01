export function Funnel({ rows }: { rows: [string, number][] }) {
  const max = Math.max(1, ...rows.map(([, n]) => n));
  return (
    <div className="funnel">
      {rows.map(([label, n]) => (
        <div className="funnel-row" key={label}>
          <span className="muted">{label}</span>
          <div className="funnel-track">
            <div
              className="funnel-fill"
              style={{ width: `${Math.round((n / max) * 100)}%` }}
            />
          </div>
          <span className="mono right">{n}</span>
        </div>
      ))}
    </div>
  );
}
