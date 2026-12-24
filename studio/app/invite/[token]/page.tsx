import { redirect } from "next/navigation";

import { acceptInvite, previewInvite } from "@/lib/members";
import { rateLimit } from "@/lib/rate-limit";
import { setSessionCookie } from "@/lib/auth";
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
