import Link from "next/link";
import { addMemoryAction, deleteMemoryAction } from "@/lib/goal-actions";
import { requireUser } from "@/lib/auth";
import { resolveClient } from "@/lib/queries";
import { listMemory, activeModel, MEMORY_KINDS } from "@/lib/memory";
import { fmtTime, titleCase } from "@/lib/format";
import { Icon } from "../../components/icons";

export const dynamic = "force-dynamic";

const HINT: Record<string, string> = {
  tone: "How the brand sounds, e.g. “Warm, direct, plain English. Never salesy.”",
  product: "Facts about what you sell: features, pricing rules, who it is for.",
  top_post: "A past post that worked well. Agents imitate its structure, not its words.",
  visual_token: "Visual style: colours, mood, composition.",
  banned_word: "A word or phrase agents must never use. One per entry.",
};

export default async function MemoryPage() {
  const user = await requireUser();
  const client = await resolveClient(user);
  const items = await listMemory(client.id);
  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <Link className="back-link" href="/command-center"><Icon name="arrow-left" size={14} />Command Center</Link>
          <h1>Brand memory</h1>
          <p>Agents search this for what is relevant to each post, so keep entries short and specific. Search model: <code>{activeModel()}</code>.</p>
        </div>
      </div>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h3>Add memory</h3></div>
          <form action={addMemoryAction} className="card-pad stack">
            <select className="input" name="kind" defaultValue="tone">{MEMORY_KINDS.map((k) => <option key={k} value={k}>{titleCase(k.replace("_", " "))}</option>)}</select>
            <textarea className="input" name="text" rows={4} required maxLength={4000} placeholder="Write one clear note" />
            <button className="btn btn-primary" type="submit">Save</button>
            <ul className="tiny faint">{MEMORY_KINDS.map((k) => <li key={k}><strong>{titleCase(k.replace("_", " "))}:</strong> {HINT[k]}</li>)}</ul>
          </form>
        </section>
        <section className="card">
          <div className="card-head"><h3>{items.length} entries</h3></div>
          <div className="card-pad stack">
            {items.length === 0 ? <p className="tiny faint">Nothing yet. Start with a tone note and your banned words.</p> : items.map((m) => (
              <div key={m.id} className="row" style={{ justifyContent: "space-between", gap: 12 }}>
                <div><span className="badge badge-outline">{m.kind}</span>{" "}<span className="tiny">{m.text}</span>
                  <div className="tiny faint">{fmtTime(new Date(m.created_at), client)}{m.kind !== "banned_word" && !m.embedded ? " · not searchable yet" : ""}</div></div>
                <form action={deleteMemoryAction}><input type="hidden" name="id" value={m.id} /><button className="btn btn-ghost" type="submit">Delete</button></form>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
