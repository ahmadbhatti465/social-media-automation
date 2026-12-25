import Link from "next/link";

import { resetPasswordAction } from "@/lib/actions";
import { resetTokenValid } from "@/lib/auth";
import { PasswordInput } from "../auth-password";
import AuthShell from "../auth-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Choose a new password", robots: { index: false }, referrer: "no-referrer" as const };

const PROBLEMS: Record<string, string> = {
  password: "Use at least 8 characters with a letter and a number.",
  "password-match": "The two passwords are not the same.",
  rate: "Too many attempts. Wait a few minutes, then try again.",
};

export default async function ResetPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const token = sp.token || "";
  const valid = token ? await resetTokenValid(token) : false;
  return (
    <AuthShell footer="Changing your password signs you out on every other device.">
      <div className="card card-pad login-panel">
        {!valid ? (
          <>
            <h2 className="login-heading">This link has expired</h2>
            <p className="login-copy">Reset links work once, for 30 minutes.</p>
            <p style={{ marginTop: 18 }}><Link className="btn btn-primary btn-block" href="/login?mode=reset">Send a new link</Link></p>
          </>
        ) : (
          <form action={resetPasswordAction} className="login-form">
            <h2 className="login-heading" style={{ marginBottom: 18 }}>Choose a new password</h2>
            {sp.error ? <div className="notice notice-danger login-notice" role="alert">{PROBLEMS[sp.error] ?? "Something went wrong. Try again."}</div> : null}
            <input type="hidden" name="token" value={token} />
            <div className="field"><label className="label" htmlFor="password">New password</label>
              <PasswordInput id="password" name="password" autoComplete="new-password" placeholder="At least 8 characters" minLength={8} required />
              <span className="field-hint">At least one letter and one number.</span></div>
            <div className="field"><label className="label" htmlFor="confirm">Repeat it</label>
              <PasswordInput id="confirm" name="confirm" autoComplete="new-password" placeholder="Repeat your password" minLength={8} required /></div>
            <button className="btn btn-primary btn-block btn-lg" type="submit">Save and sign in</button>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
