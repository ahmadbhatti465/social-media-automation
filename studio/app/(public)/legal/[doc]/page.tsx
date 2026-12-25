import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { APP_NAME } from "@/lib/brand";
import { LEGAL_VERSION, legalDocs, legalReviewed, SUBPROCESSORS } from "@/lib/legal";

export const dynamic = "force-dynamic"; // the company's details come from the server's settings
type Props = { params: Promise<{ doc: string }> };

const find = async ({ params }: Props) => { const { doc } = await params, all = legalDocs(); return Object.hasOwn(all, doc) ? { doc, ...all[doc] } : null; };

export async function generateMetadata(p: Props): Promise<Metadata> {
  const d = await find(p);
  return d ? { title: `${d.title} | ${APP_NAME}`, robots: legalReviewed() ? undefined : { index: false } } : {};
}

export default async function LegalPage(p: Props) {
  const d = await find(p);
  if (!d) notFound();
  return (
    <article className="site-legal">
      <h1>{d.title}</h1>
      {legalReviewed() ? null : <div className="notice notice-warn" role="note">Draft. A lawyer has not reviewed this text yet.</div>}
      <p className="small muted">Version {LEGAL_VERSION}</p>
      <p>{d.intro}</p>
      {d.sections.map((s) => <section key={s.h}><h2>{s.h}</h2>{s.p.map((t) => <p key={t.slice(0, 40)}>{t}</p>)}</section>)}
      {d.doc === "subprocessors" ? (
        <div className="table-wrap card"><table className="table">
          <thead><tr><th>Company</th><th>What it does</th><th>Data</th><th>When</th></tr></thead>
          <tbody>{SUBPROCESSORS.map((s) => <tr key={s.name}><td><b>{s.name}</b></td><td>{s.does}</td><td>{s.data}</td><td>{s.when}</td></tr>)}</tbody>
        </table></div>
      ) : null}
    </article>
  );
}
