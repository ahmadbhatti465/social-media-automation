import { redirect } from "next/navigation";

import { readUnsubscribeToken, unsubscribe } from "@/lib/comms/email";
import { one } from "@/lib/db";
import AuthShell from "../auth-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Unsubscribe", robots: { index: false } };

async function confirm(fd: FormData): Promise<void> {
  "use server";
  const t = String(fd.get("t") || "");
  redirect(`/unsubscribe?t=${encodeURIComponent(t)}&${(await unsubscribe(t)) ? "done" : "failed"}=1`);
}

/** Asks for a click: mail scanners open links, and must not unsubscribe people who want the mail. */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const token = readUnsubscribeToken(sp.t || "");
  const business = token ? await one<{ name: string }>(`SELECT name FROM clients WHERE id=$1`, [token.clientId]) : null;
  return (
    <AuthShell footer="You can close this page at any time.">
      {!token || !business || sp.failed ? (
        <><h2>This link is not valid</h2><p className="muted">Open the unsubscribe link in the email again, or reply to the email and ask to be removed.</p></>
      ) : sp.done ? (
        <div role="status"><h2>You are unsubscribed</h2><p className="muted">{business.name} will not email {token.email} again.</p></div>
      ) : (
        <form action={confirm}>
          <h2>Stop emails from {business.name}?</h2>
          <p className="muted">They go to {token.email}.</p>
          <input type="hidden" name="t" value={sp.t} />
          <button className="btn btn-primary btn-block" type="submit">Unsubscribe</button>
        </form>
      )}
    </AuthShell>
  );
}
