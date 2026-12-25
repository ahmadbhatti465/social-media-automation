import { learnVoiceAction } from "@/lib/goal-actions";
import type { Client } from "@/lib/types";

/** Reads a website and a few posts to learn how the business writes. */
export function VoiceForm({ client, setup = false }: { client: Pick<Client, "brand_json">; setup?: boolean }) {
  return (
    <form action={learnVoiceAction} className="stack">
      {setup ? <input type="hidden" name="from" value="onboarding" /> : null}
      <label className="tiny">Your website<input className="input" name="website" inputMode="url" maxLength={300} defaultValue={String(client.brand_json?.website ?? "")} placeholder="yourbusiness.com" /></label>
      <label className="tiny">Posts you were happy with, in any language (optional)
        <textarea className="input" name="sample" rows={3} maxLength={3000} placeholder="Paste one post" />
      </label>
      <textarea className="input" name="sample" rows={2} maxLength={3000} placeholder="Another one" aria-label="Second post" />
      <textarea className="input" name="sample" rows={2} maxLength={3000} placeholder="And one more" aria-label="Third post" />
      <p className="tiny faint">We read up to four public pages of your site. No website? Paste at least one post.</p>
      <button className="btn btn-primary" type="submit">Learn my voice</button>
    </form>
  );
}
