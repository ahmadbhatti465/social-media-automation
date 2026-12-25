import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { signupAction } from "@/lib/actions";
import { getSessionUser } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";
import { LEGAL_VERSION } from "@/lib/legal";
import { INDUSTRIES } from "@/lib/industries";
import { COUNTRIES, guessPlace, LANGUAGES } from "@/lib/locale";

import AuthShell from "../auth-shell";
import { PasswordInput } from "../auth-password";
import { BrowserTimeZone } from "../browser-time-zone";
import { Icon } from "../(app)/components/icons";

export const dynamic = "force-dynamic";

const ERROR_MESSAGES: Record<string, string> = {
  terms: "Agree to the terms to create an account.",
  name: "Enter your full name (2–80 characters).",
  email: "Enter a valid work email address.",
  password: "Use at least 8 characters, including a letter and a number.",
  "password-match": "Those passwords do not match.",
  company: "That company name is too long.",
  profile: "Choose your country and line of business.",
  exists: "An account with that email already exists. Sign in instead.",
  rate: "Too many signups from this network. Try again later.",
  server: "We could not create the account. Please try again.",
};

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await getSessionUser();
  if (user) redirect("/");

  const sp = await searchParams;
  const guess = guessPlace((await headers()).get("accept-language"));
  const error = sp.error ? ERROR_MESSAGES[sp.error] || ERROR_MESSAGES.server : "";

  return (
    <AuthShell
      headline={
        <>
          Your workspace, ready in a minute. <em>Your rules, from day one.</em>
        </>
      }
      sub="Run your posts, campaigns and leads from one place, in any language, with a human approving every post."
      bullets={[
        "A private workspace for your business.",
        "Your brand voice, market and topics saved on day one.",
        "Nothing publishes until you approve it.",
      ]}
      footer="Private workspace · Password-protected · Advertising checks on by default"
    >
      <div className="card card-pad login-panel animate-in delay-75">
        <div className="login-intro">
          <span className="badge badge-accent">Get started</span>
          <h2 className="login-heading">Create your account</h2>
          <p className="login-copy">
            You&apos;ll use this email and password to sign in next.
          </p>
        </div>

        {error ? (
          <div className="notice notice-danger notice-top login-notice" role="alert">
            <Icon name="alert-circle" size={16} />
            <span>{error}</span>
          </div>
        ) : null}

        <form action={signupAction} className="login-form">
          <BrowserTimeZone />
          <div className="field">
            <label className="label" htmlFor="name">
              Full name
            </label>
            <input
              id="name"
              name="name"
              type="text"
              className="input"
              placeholder="Your name"
              defaultValue={sp.name || ""}
              autoComplete="name"
              maxLength={80}
              autoFocus
              required
            />
          </div>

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
              defaultValue={sp.email || ""}
              autoComplete="email"
              maxLength={254}
              required
            />
          </div>

          <div className="form-row">
            <div className="field">
              <label className="label" htmlFor="company">
                Business name <span className="label-optional">optional</span>
              </label>
              <input
                id="company"
                name="company"
                type="text"
                className="input"
                placeholder="Your business"
                defaultValue={sp.company || ""}
                autoComplete="organization"
                maxLength={120}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="industry">
                Line of business
              </label>
              <select id="industry" name="industry" className="select" defaultValue={sp.industry || "general"} required>
                {INDUSTRIES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </div>
          </div>

          <div className="form-row">
            <div className="field">
              <label className="label" htmlFor="country">
                Country
              </label>
              <select id="country" name="country" className="select" defaultValue={sp.country || guess.country} required>
                <option value="" disabled>Choose…</option>
                {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label className="label" htmlFor="content_language">
                Language of your posts
              </label>
              <select id="content_language" name="content_language" className="select" defaultValue={sp.language || guess.language} required>
                {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
              </select>
            </div>
          </div>

          <div className="field">
            <label className="label" htmlFor="password">
              Password
            </label>
            <PasswordInput
              id="password"
              name="password"
              placeholder="At least 8 characters"
              autoComplete="new-password"
              minLength={8}
              required
            />
            <span className="field-hint">
              Use 8+ characters with at least one letter and one number.
            </span>
          </div>

          <div className="field">
            <label className="label" htmlFor="confirm">
              Confirm password
            </label>
            <PasswordInput
              id="confirm"
              name="confirm"
              placeholder="Repeat your password"
              autoComplete="new-password"
              minLength={8}
              required
            />
          </div>

          <label className="small" style={{ display: "flex", gap: 10, alignItems: "flex-start", marginBottom: 14 }}>
            <input type="checkbox" name="terms" value={LEGAL_VERSION} required style={{ marginTop: 4 }} />
            <span>I agree to the <Link className="login-inline-link" href="/legal/terms" target="_blank">terms</Link> and <Link className="login-inline-link" href="/legal/dpa" target="_blank">data processing agreement</Link>, and have read the <Link className="login-inline-link" href="/legal/privacy" target="_blank">privacy notice</Link>.</span>
          </label>

          <button className="btn btn-primary btn-block btn-lg" type="submit">
            Create account
            <Icon name="arrow-right" size={16} />
          </button>
        </form>

        <div className="login-divider" aria-hidden="true">
          <span>Already have an account?</span>
        </div>

        <Link className="btn btn-outline btn-block" href="/login">
          Sign in instead
        </Link>

        <p className="tiny faint login-terms">
          You stay responsible for what you publish. {APP_NAME} checks every post
          against the advertising rules for your country and line of business.
        </p>
      </div>
    </AuthShell>
  );
}
