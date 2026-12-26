import { redirect } from "next/navigation";

import { acceptInvite, joinWithInvite, previewInvite } from "@/lib/members";
import { rateLimit } from "@/lib/rate-limit";
import { getSessionUser, openWorkspace, setSessionCookie, signIn } from "@/lib/auth";
import AuthShell from "../../auth-shell";
import { PasswordInput } from "../../auth-password";

export const dynamic = "force-dynamic";

export default async function InvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  const invite = await previewInvite(token);

  const signedIn = invite?.hasLogin ? await getSessionUser() : null;
  const ready = !!invite && signedIn?.email.toLowerCase() === invite.email.toLowerCase();

  async function join(fd: FormData) {
    "use server";
    const fail = (m: string): never => redirect(`/invite/${token}?error=${encodeURIComponent(m)}`);
    const inv = await previewInvite(token);
    if (!inv) return fail("This invite is invalid or has expired.");
    const me = await getSessionUser();
    let userId = me && me.email.toLowerCase() === inv.email.toLowerCase() ? me.id : "";
    if (!userId) {
      // The same limits as signing in, so an invite is no way around them.
      const [a, b] = await Promise.all([rateLimit(`login:email:${inv.email.toLowerCase()}`, 12, 15 * 60_000), rateLimit(`invite:${token.slice(0, 16)}`, 10, 60 * 60_000)]);
      if (!a.ok || !b.ok) return fail("Too many attempts. Try later.");
      const r = await signIn(inv.email, String(fd.get("password") ?? ""));
      if (!r.ok) return fail("That password is not right.");
      userId = r.user.id;
    }
    const res = await joinWithInvite(token, userId);
    if (!res.ok) return fail(res.error);
    await setSessionCookie(userId);
    await openWorkspace(userId, res.clientId);
    redirect("/");
  }

  async function accept(fd: FormData) {
    "use server";
    const rl = await rateLimit(`invite:${token.slice(0, 16)}`, 10, 60 * 60 * 1000);
    if (!rl.ok) redirect(`/invite/${token}?error=${encodeURIComponent("Too many attempts. Try later.")}`);
    const res = await acceptInvite(token, String(fd.get("name") ?? ""), String(fd.get("password") ?? ""));
    if (!res.ok) redirect(`/invite/${token}?error=${encodeURIComponent(res.error)}`);
    await setSessionCookie(res.userId);
    redirect("/");
  }

  return (
    <AuthShell
      headline={<>Join your team&apos;s workspace.</>}
      sub="Set a name and password to accept your invitation."
      bullets={[]}
      footer="Invitations expire after 7 days"
    >
      <div className="card card-pad login-panel">
        {!invite ? (
          <p>This invite is invalid or has expired. Ask an admin to send a new one.</p>
        ) : invite.hasLogin ? (
          <form action={join} className="stack">
            <h2 className="login-heading">Join {invite.clientName}</h2>
            <p className="login-copy">{invite.email} · role: {invite.role}</p>
            {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
            {ready ? <p className="login-copy">It is added to the account you already use.</p> : <>
              <p className="login-copy">You already have an account. Enter its password and this workspace is added to it.</p>
              <PasswordInput id="password" name="password" autoComplete="current-password" placeholder="Your password" required />
              <a className="tiny" href="/login?mode=reset">Forgot your password?</a>
            </>}
            <button className="btn btn-primary btn-lg" type="submit">Join</button>
          </form>
        ) : (
          <form action={accept} className="stack">
            <h2 className="login-heading">Join {invite.clientName}</h2>
            <p className="login-copy">{invite.email} · role: {invite.role}</p>
            {sp.error ? <div className="notice notice-danger" role="alert">{sp.error}</div> : null}
            <input className="input" name="name" placeholder="Full name" required minLength={2} />
            <PasswordInput id="password" name="password" autoComplete="new-password" placeholder="Password" required minLength={8} />
            <button className="btn btn-primary btn-lg" type="submit">Accept invite</button>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
