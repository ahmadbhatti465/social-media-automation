import Link from "next/link";
import { redirect } from "next/navigation";

import { loginAction, requestLoginLinkAction, requestResetAction } from "@/lib/actions";
import { getSessionUser } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";

import AuthShell from "../auth-shell";
import { PasswordInput } from "../auth-password";
import { Icon } from "../(app)/components/icons";

export const dynamic = "force-dynamic";

const ERROR_MESSAGES: Record<string, string> = {
  email: "Enter your email address.",
  credentials: "Email or password is incorrect.",
  rate: "Too many attempts. Wait a few minutes, then try again.",
  expired: "That link expired or was already used. Request a new one.",
  delivery: "We could not send that email. Please try again.",
  unknown: "That email is not on the team.",
  server: "Something went wrong. Please try again.",
};

const DEV_MODE = process.env.NODE_ENV !== "production";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await getSessionUser();
  if (user) redirect("/");

  const sp = await searchParams;
  const mode = sp.mode === "link" || sp.mode === "reset" ? sp.mode : "password";
  const error = sp.error ? ERROR_MESSAGES[sp.error] || ERROR_MESSAGES.server : "";
  const emailDefault =
    sp.email || (DEV_MODE ? process.env.DEV_LOGIN_EMAIL || "owner@example.com" : "");

  return (
    <AuthShell footer="Password-protected access · Role-aware workspace · Nothing publishes without you">
      <div className="card card-pad login-panel animate-in delay-75">
        <div className="login-intro">
          <span className="badge badge-accent">Welcome back</span>
          <h2 className="login-heading">{mode === "reset" ? "Reset your password" : "Sign in"}</h2>
          <p className="login-copy">
            {mode === "link"
              ? "Enter your work email and we’ll send a one-time sign-in link."
              : mode === "reset"
              ? "Enter your work email and we’ll send a link to choose a new password."
              : "Use the email and password you signed up with."}
          </p>
        </div>

        {error ? (
          <div className="notice notice-danger notice-top login-notice" role="alert">
            <Icon name="alert-circle" size={16} />
            <span>{error}</span>
          </div>
        ) : null}
        {sp.created ? (
          <div className="notice notice-ok notice-top login-notice" role="status">
            <Icon name="check-circle" size={16} />
            <span>Account created. Sign in with your new password.</span>
          </div>
        ) : null}
        {sp.sent ? (
          <div className="notice notice-ok notice-top login-notice" role="status">
            <Icon name="check-circle" size={16} />
            <span>
              If that email has an account, the {mode === "reset" ? "reset" : "sign-in"} link is on its way.
            </span>
          </div>
        ) : null}

        {mode !== "password" ? (
          <form action={mode === "reset" ? requestResetAction : requestLoginLinkAction} className="login-form">
            <div className="field">
              <label className="label" htmlFor="email">
                Work email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                className="input"
                placeholder="you@example.com"
                defaultValue={emailDefault}
                autoComplete="email"
                autoFocus
                required
              />
            </div>

            <button className="btn btn-primary btn-block btn-lg" type="submit">
              {mode === "reset" ? "Email me a reset link" : "Email me a sign-in link"}
              <Icon name="mail" size={16} />
            </button>

            <p className="login-alt">
              <Link href="/login">Use a password instead</Link>
            </p>
          </form>
        ) : (
          <form action={loginAction} className="login-form">
            <div className="field">
              <label className="label" htmlFor="email">
                Work email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                className="input"
                placeholder="you@example.com"
                defaultValue={emailDefault}
                autoComplete="email"
                autoFocus
                required
              />
            </div>

            <div className="field">
              <div className="label-row">
                <label className="label" htmlFor="password">
                  Password
                </label>
                <Link className="login-inline-link" href="/login?mode=reset">
                  Forgot password?
                </Link>
              </div>
              <PasswordInput
                id="password"
                name="password"
                placeholder="Your password"
                autoComplete="current-password"
                required
              />
            </div>

            <button className="btn btn-primary btn-block btn-lg" type="submit">
              Sign in
              <Icon name="arrow-right" size={16} />
            </button>

            <p className="login-alt">
              <Link href="/login?mode=link">Email me a one-time link instead</Link>
            </p>
          </form>
        )}

        <div className="login-divider" aria-hidden="true">
          <span>New to {APP_NAME}?</span>
        </div>

        <Link className="btn btn-outline btn-block" href="/signup">
          Create an account
        </Link>

        {DEV_MODE ? (
          <>
            <p className="tiny faint login-dev-note">
              In mock mode the one-time link signs you in immediately. No email is
              sent.
            </p>
            <div className="login-demo">
              <span className="label">Demo accounts</span>
              <code>owner@example.com</code>
              <code>agent@example.com</code>
              <span className="tiny faint">Password: demo1234</span>
            </div>
          </>
        ) : null}
      </div>
    </AuthShell>
  );
}
