import type { Metadata } from "next";
import Link from "next/link";

import { APP_NAME } from "@/lib/brand";
import { LANGUAGES } from "@/lib/locale";
import { Icon } from "../../(app)/components/icons";

export const metadata: Metadata = {
  title: `${APP_NAME}: marketing that asks before it posts`,
  description: "Tell it your goal. It plans the campaign, writes the posts in your voice and language, waits for your yes, publishes, and shows which posts brought in leads.",
};

const STEPS = [
  ["Point it at your website", "It reads how you write and what you sell, and shows you what it learned. Correct anything that is off."],
  ["Say what you want", "“Fill Tuesday lunches in March.” It looks at what people are talking about now, with links, and drafts a plan."],
  ["Approve, edit or reject", "Nothing goes out without your yes. Each edit teaches it how you like things said."],
  ["See what came of it", "Links in your posts are tracked, so a new lead shows which post it came from."],
];

const FAQ = [
  ["Can it post without asking me?", "Only if you turn that on yourself, and even then risky posts still wait for you. One switch stops everything."],
  ["Which languages does it write in?", `${LANGUAGES.length} of them, from Arabic to Vietnamese. The app itself is in English.`],
  ["Does it call my customers?", "Only with the calls add-on, only in the countries we have switched on, and only people whose written consent you have saved. Every call starts by saying that it is an AI."],
  ["What happens to my data?", "It is used for your business and nobody else's. You can download or delete all of it yourself."],
];

export default function WelcomePage() {
  return (
    <>
      <section className="site-hero">
        <div>
          <h1>Marketing that asks before it posts.</h1>
          <p className="site-lead">Tell {APP_NAME} what your business needs. It plans the campaign, writes the posts the way you would, and waits for your yes.</p>
          <p className="row" style={{ gap: 12, flexWrap: "wrap" }}>
            <Link className="btn btn-primary btn-lg" href="/signup">Start free</Link>
            <Link className="btn btn-lg" href="/pricing">See prices</Link>
          </p>
          <p className="small muted">The free plan needs no card.</p>
        </div>
        <figure className="site-draft" aria-label="Example of a post waiting for approval">
          <div className="spread"><span className="badge badge-warn">Waiting for you</span><span className="tiny faint">Instagram · Tue 9:00</span></div>
          <blockquote>The first tray of cardamom buns leaves the oven at 7:40. By nine there are usually two left. We could bake more, but then they would not be the 7:40 ones.</blockquote>
          <ul>
            <li><Icon name="check" size={14} strokeWidth={2.5} /> Sounds like you: 91 of 100</li>
            <li><Icon name="check" size={14} strokeWidth={2.5} /> Advertising rules: nothing found</li>
            <li><Icon name="check" size={14} strokeWidth={2.5} /> Link tracked back to this post</li>
          </ul>
          <div className="row" aria-hidden="true"><span className="btn btn-primary btn-sm">Approve</span><span className="btn btn-sm">Edit</span><span className="btn btn-sm">Reject</span></div>
          <figcaption className="tiny faint">An example from a made-up bakery.</figcaption>
        </figure>
      </section>

      <section className="site-section">
        <h2>From “we should post more” to a full calendar</h2>
        <ol className="site-steps">{STEPS.map(([h, p]) => <li key={h}><h3>{h}</h3><p>{p}</p></li>)}</ol>
      </section>

      <section className="site-section site-split">
        <div>
          <h2>Built for the business you run, where you run it</h2>
          <p className="muted">A clinic in Dubai and a bakery in Leeds need different words, dates, prices and advertising rules. You choose your country, trade and language once.</p>
        </div>
        <ul className="site-facts">
          <li><b>Every post is checked</b> against advertising rules for your country and trade before you can approve it.</li>
          <li><b>Leads are scored and followed up</b> by email and, with an add-on, by phone or text, at decent hours where they live.</li>
          <li><b>Comments are answered</b> in the language they were written in.</li>
          <li><b>Everything is logged:</b> who approved what, when, and what it cost.</li>
        </ul>
      </section>

      <section className="site-section">
        <h2>Questions</h2>
        <div className="site-faq">{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
      </section>

      <section className="site-section site-close">
        <h2>Your first drafts take one sitting.</h2>
        <Link className="btn btn-primary btn-lg" href="/signup">Start free</Link>
      </section>
    </>
  );
}
