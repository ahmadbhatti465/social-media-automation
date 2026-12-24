"use client";
import { useEffect, useRef, useState } from "react";

interface Step { seq: number; role: string; tool: string; risk_tier: string; message: string; status: string; latency_ms: number; cost_usd: number }

export function AgentStream({ goalId, initialStatus }: { goalId: string; initialStatus: string }) {
  const [steps, setSteps] = useState<Step[]>([]);
  const [status, setStatus] = useState(initialStatus);
  const [live, setLive] = useState(true);
  const last = useRef<string>(initialStatus);

  useEffect(() => {
    const es = new EventSource(`/api/goals/${goalId}/events`);
    es.addEventListener("step", (e) => setSteps((p) => { const s = JSON.parse((e as MessageEvent).data) as Step; return p.some((x) => x.seq === s.seq) ? p : [...p, s]; }));
    es.addEventListener("status", (e) => {
      const { status: s } = JSON.parse((e as MessageEvent).data);
      setStatus(s);
      if (s !== last.current) { last.current = s; if (s === "AWAITING_APPROVAL" || s === "COMPLETED" || s === "FAILED") setTimeout(() => location.reload(), 600); }
      if (s === "COMPLETED" || s === "FAILED") { setLive(false); es.close(); }
    });
    es.onerror = () => setLive(false);
    es.onopen = () => setLive(true);
    return () => es.close();
  }, [goalId]);

  return (
    <section className="card">
      <div className="card-head"><h3>Live agent activity</h3><span className="tiny faint"><span className={`live-dot${live ? " on" : ""}`} />{live ? "Live" : "Paused"} · {status.replaceAll("_", " ").toLowerCase()}</span></div>
      <div className="card-pad stack stream" aria-live="polite">
        {steps.length === 0 ? <p className="tiny faint">Waiting for the agents to start…</p> : steps.map((s) => (
          <div key={s.seq} className="tiny" style={{ opacity: s.status === "error" ? 1 : 0.95 }}>
            <strong>{s.role}</strong> {s.tool ? <code>{s.tool}</code> : null} {s.risk_tier !== "LOW" ? <span className="badge badge-warn">{s.risk_tier}</span> : null}{" "}
            {s.status !== "ok" ? <span className="badge badge-danger">{s.status}</span> : null} {s.message}
            {s.cost_usd > 0 ? <span className="faint"> · ${s.cost_usd.toFixed(4)}</span> : null}
          </div>
        ))}
      </div>
    </section>
  );
}
