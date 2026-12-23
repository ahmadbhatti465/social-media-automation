export function Notice({ sp }: { sp: Record<string, string | undefined> }) {
  return (
    <>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      {sp.done ? <div className="notice notice-ok" role="status">{sp.done}</div> : null}
    </>
  );
}
