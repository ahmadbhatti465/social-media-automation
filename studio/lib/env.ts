/**
 * Production environment validation.
 *
 * Call `validateEnv()` once during app startup (root layout). It throws a
 * clear error when the app is configured for production but is missing
 * required secrets, still running in mock/dev-login mode, or using example
 * placeholder values.
 *
 * In non-production the check is advisory: it warns but does not throw, so
 * local mock-mode development keeps working unchanged.
 */

function isPlaceholder(value: string | undefined): boolean {
  if (!value) return true;
  const v = value.trim();
  return (
    v === "" ||
    v.includes("replace-me") ||
    v.includes("change_me") ||
    v.includes("dev_only") ||
    v === "dev-only-secret-change-me" ||
    v === "n8n_local_dev" ||
    v === "app_local_dev" ||
    v === "change_me_studio_api_key"
  );
}

const REQUIRED_PRODUCTION_VARS = [
  "DATABASE_URL",
  "AUTH_SECRET",
  "STUDIO_API_KEY",
  "APP_URL",
  "TOKEN_ENC_KEY",
] as const;

/** Every install writes copy, makes images and sends email. */
const PROVIDER_VARS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "RESEND_API_KEY"] as const;

/**
 * Optional features. Filling in any `on` value turns the feature on, and then
 * all of it must be there. With none of them set the feature is off, and using
 * it is an error rather than a pretend success (lib/providers.ts).
 */
const FEATURES = [
  { name: "calls", on: ["VAPI_API_KEY"], needs: ["VAPI_API_KEY", "VAPI_WEBHOOK_SECRET", "VAPI_PHONE_NUMBER_ID"] },
  { name: "text messages", on: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_PHONE_NUMBER"], needs: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_PHONE_NUMBER"] },
  { name: "publishing through Postiz", on: ["POSTIZ_API_KEY"], needs: ["POSTIZ_API_KEY", "POSTIZ_API_URL"] },
] as const;

let validated = false;

export function validateEnv(): void {
  // Only a *successful* validation is cached. A failing one must keep throwing
  // on every call, so a misconfigured production deploy can never "pass" after
  // its first request (previously `validated` was set before the checks ran).
  if (validated) return;

  const production = process.env.NODE_ENV === "production";
  const mockMode = process.env.MOCK_MODE === "true";
  const allowDevLogin = process.env.ALLOW_DEV_LOGIN === "true";
  const appUrl = process.env.APP_URL || "";

  const problems: string[] = [];

  // ── Required vars must be present and not placeholders ──
  for (const key of REQUIRED_PRODUCTION_VARS) {
    const value = process.env[key];
    if (isPlaceholder(value)) {
      problems.push(`${key} is not configured`);
    }
  }

  // ── Production must not run in mock or dev-login mode ──
  if (production) {
    if (mockMode) {
      problems.push("MOCK_MODE must not be 'true' in production");
    }
    if (allowDevLogin) {
      problems.push("ALLOW_DEV_LOGIN must not be 'true' in production");
    }
    if (!appUrl.startsWith("https://")) {
      problems.push("APP_URL must start with https:// in production");
    }
  }

  // ── When not in mock mode, providers must be configured ──
  if (!mockMode && production) {
    for (const key of PROVIDER_VARS) {
      if (isPlaceholder(process.env[key])) {
        problems.push(`${key} is not configured (required when MOCK_MODE=false)`);
      }
    }
    for (const f of FEATURES) {
      if (!f.on.some((key) => process.env[key]?.trim())) continue;
      for (const key of f.needs) {
        if (isPlaceholder(process.env[key])) problems.push(`${key} is not configured (${f.name} is partly set up)`);
      }
    }
  }

  if (problems.length > 0) {
    const message =
      "Production environment validation failed:\n  - " + problems.join("\n  - ");
    if (production) {
      // Do NOT cache success; the process must not accept traffic misconfigured.
      throw new Error(message);
    }
    // Non-production: warn but continue so local mock dev keeps working.
    console.warn("[env] " + message);
  }

  validated = true;
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

export function isMockMode(): boolean {
  return process.env.MOCK_MODE === "true";
}

export function devLoginAllowed(): boolean {
  return process.env.ALLOW_DEV_LOGIN === "true";
}
