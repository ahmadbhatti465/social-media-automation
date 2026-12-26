import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { fmtDate } from "@/lib/format";
import { addMemoryAction, deleteMemoryAction, updateMemoryAction } from "@/lib/goal-actions";
import { listMemory, MEMORY_KINDS, type MemoryKind } from "@/lib/memory";
import { resolveClient } from "@/lib/queries";
import { Icon } from "../../components/icons";
import { VoiceForm } from "../voice-form";

export const dynamic = "force-dynamic";

const KINDS: Record<MemoryKind, { title: string; hint: string }> = {
  tone: { title: "How you sound", hint: "Sentence length, humour, how you address people. The newest one is used on every post." },
  lesson: { title: "Learned from your corrections", hint: "Added when you edit a draft or say why you reject one. Followed on every post." },
  sample: { title: "Your own words", hint: "Real sentences and posts of yours. Drafts imitate them but do not copy them." },
  product: { title: "What you sell", hint: "Facts the posts may use: products, services, who they are for." },
  banned_word: { title: "Words never to use", hint: "One word or phrase each. A draft that has one cannot be approved." },
  top_post: { title: "Posts that worked", hint: "Your best post of each campaign is added here by itself." },
  visual_token: { title: "How pictures should look", hint: "Colours, mood, what to show." },
};
const FROM: Record<string, string> = { website: "from your website", posts: "from your posts", pasted: "you pasted it", edit: "from an edit", rejection: "from a rejection", you: "corrected by you" };

export default async function MemoryPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const [items, sp] = [await listMemory(client.id), await searchParams];
  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <Link className="back-link" href="/command-center"><Icon name="arrow-left" size={14} />Command Center</Link>
          <h1>What it knows about you</h1>
          <p>Every draft is written from this page. Correct anything that is off.</p>
        </div>
        {sp.next === "onboarding" ? <Link className="btn btn-primary" href="/onboarding">Looks right, continue</Link> : null}
      </div>
      {sp.learned ? (
        <div className="notice notice-ok" role="status">
          {Number(sp.learned) ? `Learned ${Number(sp.learned)} ${sp.learned === "1" ? "thing" : "things"}${Number(sp.pages) ? ` from ${Number(sp.pages)} ${sp.pages === "1" ? "page" : "pages"} of your website` : ""}. Read them below.` : "Nothing new there. What it already knew is below."}
        </div>
      ) : null}
      <div className="grid grid-main">
        <section className="stack">
          {MEMORY_KINDS.map((k) => ({ k, own: items.filter((m) => m.kind === k) })).filter(({ own }) => own.length).map(({ k, own }) => (
            <div key={k} className="card card-pad stack">
              <div><h2 className="card-title">{KINDS[k].title}</h2><p className="tiny faint">{KINDS[k].hint}</p></div>
              {own.map((m) => (
                <details key={m.id} className="memory-entry">
                  <summary><span dir="auto" className="prewrap">{m.text}</span><span className="tiny faint">{[FROM[m.source], fmtDate(m.created_at, client)].filter(Boolean).join(", ")}</span></summary>
                  <form action={updateMemoryAction} className="stack">
                    <input type="hidden" name="id" value={m.id} />
                    <textarea className="input" name="text" rows={3} dir="auto" maxLength={4000} defaultValue={m.text} aria-label="Correct this entry" required />
                    <div className="row" style={{ gap: 8 }}>
                      <button className="btn btn-primary btn-sm" type="submit">Save</button>
                      <button className="btn btn-ghost btn-sm" type="submit" formAction={deleteMemoryAction} formNoValidate>Delete</button>
                    </div>
                  </form>
                </details>
              ))}
            </div>
          ))}
          {items.length ? null : <div className="card card-pad"><p className="muted">It knows nothing about you yet, so drafts will sound like anyone&apos;s. Start with your website.</p></div>}
        </section>
        <aside className="stack">
          <section className="card card-pad stack"><h2 className="card-title">{items.length ? "Read my website again" : "Learn from my website"}</h2><VoiceForm client={client} /></section>
          <section className="card card-pad stack">
            <h2 className="card-title">Add something yourself</h2>
            <form action={addMemoryAction} className="stack">
              <label className="tiny">About<select className="input" name="kind" defaultValue="product">{MEMORY_KINDS.filter((k) => k !== "top_post").map((k) => <option key={k} value={k}>{KINDS[k].title}</option>)}</select></label>
              <label className="tiny">In your words<textarea className="input" name="text" rows={3} required maxLength={4000} dir="auto" /></label>
              <button className="btn" type="submit">Add</button>
            </form>
          </section>
        </aside>
      </div>
    </>
  );
}
