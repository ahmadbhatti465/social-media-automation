import { changePasswordAction, signOutEverywhereAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { PasswordInput } from "../../../auth-password";

export const dynamic = "force-dynamic";

const PROBLEMS: Record<string, string> = {
  current: "Your current password is not right. If you never set one, sign out and use “Forgot password?”.",
  password: "Use at least 8 characters with a letter and a number.",
  "password-match": "The two new passwords are not the same.",
  rate: "Too many attempts. Wait a few minutes, then try again.",
};

export default async function AccountPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  return (
    <>
      <div className="page-head animate-in delay-75"><div><h1>Your account</h1><p>{user.name ? `${user.name}, ` : ""}{user.email}</p></div></div>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card card-pad">
          <h3 style={{ marginBottom: 14 }}>Change password</h3>
          {sp.problem ? <div className="notice notice-danger" role="alert" style={{ marginBottom: 14 }}>{PROBLEMS[sp.problem] ?? "Something went wrong. Try again."}</div> : null}
          {sp.done === "password" ? <div className="notice notice-ok" role="status" style={{ marginBottom: 14 }}>Password changed. You are signed out everywhere else.</div> : null}
          <form action={changePasswordAction}>
            <div className="field"><label className="label" htmlFor="current">Current password</label>
              <PasswordInput id="current" name="current" autoComplete="current-password" required /></div>
            <div className="field"><label className="label" htmlFor="password">New password</label>
              <PasswordInput id="password" name="password" autoComplete="new-password" minLength={8} required /></div>
            <div className="field"><label className="label" htmlFor="confirm">Repeat the new password</label>
              <PasswordInput id="confirm" name="confirm" autoComplete="new-password" minLength={8} required /></div>
            <button className="btn btn-primary" type="submit">Change password</button>
          </form>
        </section>
        <section className="card card-pad">
          <h3 style={{ marginBottom: 8 }}>Sign out everywhere</h3>
          <p className="small muted" style={{ marginBottom: 14 }}>Ends your sessions on every device, this one too. Use it if you lost a phone or signed in on a shared computer.</p>
          <form action={signOutEverywhereAction}><button className="btn btn-danger" type="submit">Sign out everywhere</button></form>
        </section>
      </div>
    </>
  );
}
