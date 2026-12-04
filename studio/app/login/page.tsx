import { loginAction } from "@/lib/actions";
import { getSessionUser } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string }>;
}) {
  const user = await getSessionUser();
  if (user) redirect("/");
  const sp = await searchParams;

  const error =
    sp.error === "unknown"
      ? "That email is not on the team."
      : sp.error === "email"
        ? "Enter an email address."
        : sp.error === "expired"
          ? "That link expired. Try again."
          : "";

  return (
    <main
      className="animate-in delay-75"
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: 24,
        background:
          "radial-gradient(1100px 520px at 15% -10%, color-mix(in srgb, var(--accent) 14%, transparent), transparent 60%), var(--bg)",
      }}
    >
      <div style={{ width: "100%", maxWidth: 420 }}>
        <div style={{ marginBottom: 26, paddingLeft: 4 }}>
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: "0.14em",
              textTransform: "uppercase",
              color: "var(--accent)",
            }}
          >
            Real Estate Automation
          </div>
          <h1 style={{ margin: "8px 0 4px", fontSize: 30, letterSpacing: "-0.03em" }}>
            Studio
          </h1>
          <p className="muted small" style={{ margin: 0 }}>
            Approve content, work leads, and see what the system did.
          </p>
        </div>

        <div className="card card-pad reveal delay-150">
          {error ? <div className="notice notice-danger toast">{error}</div> : null}
          {sp.sent ? (
            <div className="notice notice-ok toast">
              Check your inbox — the sign-in link is on its way.
            </div>
          ) : null}

          <form action={loginAction}>
            <div className="field">
              <label className="label" htmlFor="email">
                Work email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                className="input"
                placeholder="agent@example.com"
                defaultValue={process.env.DEV_LOGIN_EMAIL || "owner@example.com"}
                autoFocus
                required
              />
            </div>
            <button className="btn btn-primary btn-ripple btn-block" type="submit">
              Continue
            </button>
          </form>

          <p className="tiny faint" style={{ margin: "14px 0 0", textAlign: "center" }}>
            In mock mode you are signed in immediately — no email is sent.
          </p>
        </div>

        <p className="tiny faint" style={{ textAlign: "center", marginTop: 18 }}>
          Demo accounts: owner@example.com · agent@example.com
        </p>
      </div>
    </main>
  );
}
