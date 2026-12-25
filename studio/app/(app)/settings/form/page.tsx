import Link from "next/link";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { ensureForm, textsOf, type FormTexts } from "@/lib/lead-form";
import { saveFormAction, translateFormAction } from "@/lib/lead-form-actions";
import { formUrl, linkUrl, profileLink } from "@/lib/links";
import { isRtl, languageName } from "@/lib/locale";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { Icon } from "../../components/icons";

export const dynamic = "force-dynamic";

const LABELS: Record<keyof FormTexts, string> = {
  title: "Title", intro: "Introduction", name: "Name field", email: "Email field", phone: "Phone field", message: "Message field", sensitive: "Note about private details",
  email_consent: "Agreeing to marketing email", sms_consent: "Agreeing to texts", call_consent: "Agreeing to calls, AI calls included",
  privacy: "Privacy link", send: "Button", thanks_title: "After sending, title", thanks: "After sending, text", need_contact: "When both email and phone are missing", try_again: "When something is wrong",
};

export default async function FormSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!can(user.role, "manage_members") || user.support) redirect("/settings");
  const client = await resolveClient(user);
  const form = await ensureForm(client);
  const [code, sp] = [await profileLink(client.id, "instagram"), await searchParams];
  const texts = textsOf(form);
  const other = form.language !== client.content_language;
  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <Link className="back-link" href="/settings"><Icon name="arrow-left" size={14} />Settings</Link>
          <h1>Enquiry page</h1>
          <p>A page of your own where people leave their details. Your posts lead here, and each lead shows which post it came from.</p>
        </div>
        <a className="btn" href={formUrl(form.slug)} target="_blank" rel="noreferrer">Open the page</a>
      </div>
      {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
      <div className="grid grid-main">
        <form action={saveFormAction} className="card card-pad stack">
          <label className="small"><input type="checkbox" name="enabled" defaultChecked={form.enabled} /> The page is open</label>
          <label className="tiny">Address of your privacy notice<input className="input" name="privacy_url" inputMode="url" maxLength={500} defaultValue={form.privacy_url} placeholder="https://yourbusiness.com/privacy" /></label>
          <p className="tiny faint">In most countries you must tell people how you use their details. Without an address here, the page shows no such link.</p>
          <h2 className="card-title">Texts, in {languageName(form.language)}</h2>
          <p className="tiny faint">{"{business}"} becomes your business name. What a person agrees to is saved word for word as proof, so have the three consent texts checked for your country.</p>
          {(Object.keys(LABELS) as (keyof FormTexts)[]).map((k) => (
            <label key={k} className="tiny">{LABELS[k]}
              {texts[k].length > 70 || k.endsWith("_consent")
                ? <textarea className="input" name={k} rows={3} maxLength={600} dir={isRtl(form.language) ? "rtl" : "ltr"} defaultValue={texts[k]} />
                : <input className="input" name={k} maxLength={600} dir={isRtl(form.language) ? "rtl" : "ltr"} defaultValue={texts[k]} />}
            </label>
          ))}
          <button className="btn btn-primary" type="submit">Save</button>
        </form>
        <aside className="stack">
          <section className="card card-pad stack">
            <h2 className="card-title">Where to put it</h2>
            <label className="tiny">In your Instagram profile<input className="input mono" readOnly value={linkUrl(code)} /></label>
            <label className="tiny">Anywhere else<input className="input mono" readOnly value={formUrl(form.slug)} /></label>
            <p className="tiny faint">Use the first one for Instagram, so leads from your profile are counted. Campaign posts get their own links by themselves.</p>
          </section>
          {client.content_language === "en" ? null : (
            <form action={translateFormAction} className="card card-pad stack">
              <h2 className="card-title">{other ? `Your posts are in ${languageName(client.content_language)}` : "Translate again"}</h2>
              <p className="tiny">AI translates every text on this page into {languageName(client.content_language)} and replaces what is there now. Read the result before you use it.</p>
              <button className="btn" type="submit">Translate</button>
            </form>
          )}
        </aside>
      </div>
    </>
  );
}
