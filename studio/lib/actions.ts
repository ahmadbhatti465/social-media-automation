"use server";

import { audit } from "./audit";
import { hasRole, type RoleName } from "./rbac";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import {
  clearSessionCookie,
  consumeLoginToken,
  createLoginToken,
  normalizeEmail,
  requireUser,
  setSessionCookie,
  signIn,
  signUp,
} from "./auth";
import { rateLimit, resetRateLimit } from "./rate-limit";
import * as competitors from "./competitors";
import * as content from "./content";
import { sql } from "./db";
import { tSql } from "./tenant";
import { resetScheduleTimes } from "./automation/service";
import { fromLocalInput, isTimeZone } from "./time";
import { sendEmail } from "./email";
import { shouldOnboard } from "./onboarding";
import { pillarsFor, readProfile, type Profile } from "./profile";
import * as leads from "./leads";
import * as listings from "./listings";
import { getLead, resolveClient } from "./queries";
import { sendWeeklyReport } from "./reports";
import type { Client } from "./types";

function str(fd: FormData, key: string): string {
  return String(fd.get(key) ?? "").trim();
}

function num(fd: FormData, key: string): number {
  const n = Number(fd.get(key));
  return Number.isFinite(n) ? n : 0;
}

async function ctx(
  fd: FormData,
  min: RoleName = "editor",
): Promise<{ userId: string; client: Client }> {
  const user = await requireUser();
  // RBAC: viewers are read-only; approvals need approver or higher.
  if (!hasRole(user.role, min)) {
    redirect(`/approvals?error=${encodeURIComponent(`Your role (${user.role}) cannot do that.`)}`);
  }
  const client = await resolveClient(user, str(fd, "client_id") || null);
  return { userId: user.id, client };
}

function errRedirect(path: string, err: unknown): never {
  redirect(`${path}?error=${encodeURIComponent(String(err).slice(0, 200))}`);
}

// ── content ────────────────────────────────────────────────────────────────
export async function approveAction(fd: FormData): Promise<void> {
  const { userId, client } = await ctx(fd, "approver");
  const id = str(fd, "id");
  const caption = str(fd, "caption");

  if (caption) {
    try {
      await content.updateContent(client, id, { caption }, userId);
    } catch (err) {
      errRedirect(`/approvals/${id}`, err);
    }
  }
  try {
    await content.approve(client, id, userId);
  } catch (err) {
    errRedirect(`/approvals/${id}`, err);
  }
  revalidatePath("/approvals");
  redirect("/approvals?approved=1");
}

export async function rejectAction(fd: FormData): Promise<void> {
  const { userId, client } = await ctx(fd, "approver");
  const id = str(fd, "id");
  await content.reject(client, id, userId, str(fd, "note") || "rejected in Studio");
  revalidatePath("/approvals");
  redirect("/approvals?rejected=1");
}

export async function batchApproveAction(fd: FormData): Promise<void> {
  const { userId, client } = await ctx(fd, "approver");
  const ids = str(fd, "ids").split(",").filter(Boolean);
  const result = await content.batchApprove(client, ids, userId);
  revalidatePath("/approvals");
  redirect(`/approvals?batch=${result.approved}`);
}

export async function produceAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  const id = str(fd, "id");
  try {
    await content.produce(client, id);
  } catch (err) {
    errRedirect(`/approvals/${id}`, err);
  }
  revalidatePath(`/approvals/${id}`);
  revalidatePath("/approvals");
  redirect(`/approvals/${id}`);
}

export async function regenerateAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  const id = str(fd, "id");
  try {
    await content.produce(client, id);
  } catch (err) {
    errRedirect(`/approvals/${id}`, err);
  }
  revalidatePath(`/approvals/${id}`);
  redirect(`/approvals/${id}?regenerated=1`);
}

export async function updateContentAction(fd: FormData): Promise<void> {
  const { userId, client } = await ctx(fd);
  const id = str(fd, "id");
  const hashtagText = str(fd, "hashtags");
  const tags = hashtagText
    .split(/[\s,]+/)
    .map((t) => (t.startsWith("#") ? t : `#${t}`))
    .filter((t) => t.length > 1);

  const scheduled = str(fd, "scheduled_at");
  const perPlatform: Record<string, string[]> = {};
  fd.forEach((value, key) => {
    const match = /^platform_tags_(.+)$/.exec(String(key));
    if (!match) return;
    const platformTags = String(value)
      .split(/[\s,]+/)
      .map((tag) => (tag.startsWith("#") ? tag : `#${tag}`))
      .filter((tag) => tag.length > 1);
    perPlatform[match[1].toLowerCase()] = platformTags;
  });

  try {
    await content.updateContent(
      client,
      id,
      {
        caption: str(fd, "caption"),
        bio_line: str(fd, "bio_line"),
        hashtags: tags.length ? { default: tags, instagram: tags } : undefined,
        per_platform_tags: perPlatform,
        scheduled_at: fromLocalInput(scheduled, client.timezone)?.toISOString() ?? null,
      },
      userId,
    );
  } catch (err) {
    errRedirect(`/approvals/${id}`, err);
  }
  revalidatePath(`/approvals/${id}`);
  redirect(`/approvals/${id}?saved=1`);
}

export async function ideateAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  await content.ideate(client, num(fd, "count") || 3);
  revalidatePath("/approvals");
  redirect("/approvals?ideated=1");
}

// ── leads ──────────────────────────────────────────────────────────────────
export async function scoreLeadAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  const id = str(fd, "id");
  const lead = await getLead(id, client.id);
  if (!lead) errRedirect("/leads", "lead not found");
  await leads.scoreLead(client, lead!);
  revalidatePath(`/leads/${id}`);
  redirect(`/leads/${id}?scored=1`);
}

export async function outreachAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  const id = str(fd, "id");
  const channel = str(fd, "channel") === "sms" ? "sms" : "email";
  const lead = await getLead(id, client.id);
  if (!lead) errRedirect("/leads", "lead not found");
  try {
    await leads.outreach(client, lead!, channel);
  } catch (err) {
    errRedirect(`/leads/${id}`, err);
  }
  revalidatePath(`/leads/${id}`);
  redirect(`/leads/${id}?sent=1`);
}

export async function startCallAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  const id = str(fd, "id");
  const lead = await getLead(id, client.id);
  if (!lead) errRedirect("/leads", "lead not found");
  try {
    await leads.startCall(client, lead!);
  } catch (err) {
    errRedirect(`/leads/${id}`, err);
  }
  revalidatePath(`/leads/${id}`);
  redirect(`/leads/${id}?called=1`);
}

export async function dncAction(fd: FormData): Promise<void> {
  // Was unauthenticated and unscoped: anyone could mark any lead DNC. Now it
  // requires a signed-in editor and scopes the lead to their workspace.
  const { client } = await ctx(fd);
  const id = str(fd, "id");
  const lead = await getLead(id, client.id);
  if (!lead) errRedirect("/leads", "lead not found");
  await leads.markDnc(id, client.id, str(fd, "reason") || "requested in Studio");
  revalidatePath(`/leads/${id}`);
  redirect(`/leads/${id}?dnc=1`);
}

// ── listings ───────────────────────────────────────────────────────────────
export async function createListingAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  const photosRaw = str(fd, "photos");
  let photos: { key: string; alt?: string }[] = [];
  try {
    photos = photosRaw ? JSON.parse(photosRaw) : [];
  } catch {
    photos = [];
  }

  const listing = await listings.createListing(client, {
    address: str(fd, "address"),
    city: str(fd, "city"),
    state: str(fd, "state"),
    zip: str(fd, "zip"),
    price: num(fd, "price"),
    beds: num(fd, "beds"),
    baths: num(fd, "baths"),
    sqft: num(fd, "sqft"),
    year_built: num(fd, "year_built") || undefined,
    lot: str(fd, "lot"),
    mls_id: str(fd, "mls_id"),
    photos,
  });
  revalidatePath("/listings");
  redirect(`/listings/${listing.id}`);
}

export async function generateKitAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  const id = str(fd, "id");
  try {
    await listings.generateKit(client, id);
  } catch (err) {
    errRedirect(`/listings/${id}`, err);
  }
  revalidatePath(`/listings/${id}`);
  redirect(`/listings/${id}?kit=ready`);
}

// ── settings + ops ─────────────────────────────────────────────────────────
export async function saveSettingsAction(fd: FormData): Promise<void> {
  const { userId, client } = await ctx(fd, "admin");
  const timezone = str(fd, "timezone") || client.timezone;
  if (!isTimeZone(timezone)) errRedirect("/settings", new Error("Choose a time zone from the list."));
  let profile: Profile;
  try {
    profile = readProfile({
      country: str(fd, "country") || client.country, currency: str(fd, "currency") || client.currency,
      content_language: str(fd, "content_language") || client.content_language, industry: str(fd, "industry") || client.industry, timezone,
    });
  } catch (err) { errRedirect("/settings", err); }
  // Country and industry decide which advertising rules are enforced, so the log says who changed them and from what.
  const changed = Object.fromEntries((["country", "currency", "content_language", "industry"] as const)
    .filter((k) => profile[k] !== client[k]).map((k) => [k, `${client[k]} -> ${profile[k]}`]));
  await audit({ clientId: client.id, actor: { type: "user", id: userId }, action: "settings.update", meta: changed });
  const brand = {
    ...client.brand_json, // keep what this form does not show, such as the workspace's call assistant
    voice: str(fd, "voice"),
    city: str(fd, "city"),
    neighborhoods: str(fd, "neighborhoods")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    pillars: pillarsFor(profile.industry, str(fd, "pillars").split(",").map((s) => s.trim()).filter(Boolean), client.industry),
  };

  await sql(
    `UPDATE clients
        SET name = $2, offer = $3, price_range = $4, brokerage = $5,
            license_no = $6, timezone = $7, brand_json = $8, monthly_cost_cap_usd = $9,
            country = $10, currency = $11, content_language = $12, industry = $13
      WHERE id = $1`,
    [
      client.id,
      str(fd, "name") || client.name,
      str(fd, "offer"),
      str(fd, "price_range"),
      str(fd, "brokerage"),
      str(fd, "license_no"),
      timezone,
      JSON.stringify(brand),
      num(fd, "monthly_cost_cap_usd") || client.monthly_cost_cap_usd,
      profile.country, profile.currency, profile.content_language, profile.industry,
    ],
  );

  if (timezone !== client.timezone) await resetScheduleTimes(client.id);

  const platforms = fd.getAll("platforms").map(String);
  for (const platform of platforms) {
    await tSql(
      client.id,
      `INSERT INTO social_accounts (client_id, platform, status)
       VALUES ($1, $2, 'disconnected')
       ON CONFLICT (client_id, platform) DO NOTHING`,
      [client.id, platform],
    );
  }

  revalidatePath("/settings");
  redirect("/settings?saved=1");
}

export async function weeklyReportAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  const to = str(fd, "to") || process.env.DEV_LOGIN_EMAIL || "owner@example.com";
  await sendWeeklyReport(client, [to]);
  redirect("/analytics?report=sent");
}

// ── competitor intelligence ────────────────────────────────────────────────
export async function addCompetitorAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  try {
    await competitors.addCompetitor(client, {
      name: str(fd, "name"),
      platform: str(fd, "platform"),
      handle: str(fd, "handle"),
    });
  } catch (err) {
    errRedirect("/competitors", err);
  }
  revalidatePath("/competitors");
  redirect("/competitors?competitor=added");
}

export async function removeCompetitorAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  await competitors.removeCompetitor(client, str(fd, "id"));
  revalidatePath("/competitors");
  redirect("/competitors?competitor=removed");
}

export async function runCompetitorsAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  try {
    await competitors.runDaily(client, { force: str(fd, "force") === "1" });
  } catch (err) {
    errRedirect("/competitors", err);
  }
  revalidatePath("/competitors");
  redirect("/competitors?competitor=ran");
}

export async function logoutAction(): Promise<void> {
  await clearSessionCookie();
  redirect("/login");
}

// ── auth ───────────────────────────────────────────────────────────────────

function authRedirect(path: string, params: Record<string, string | undefined>): never {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value.slice(0, 254));
  }
  const suffix = query.size ? `?${query.toString()}` : "";
  redirect(`${path}${suffix}`);
}

async function clientIp(): Promise<string> {
  const h = await headers();
  // Prefer the proxy-set value. With a chain, the last hop is the one added by
  // our trusted reverse proxy, not a value the client may have supplied.
  const forwarded = h
    .get("x-forwarded-for")
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .at(-1);
  return h.get("x-real-ip")?.trim() || forwarded || "local";
}

/** Create a workspace + owner account, then send the user to sign in. */
export async function signupAction(fd: FormData): Promise<void> {
  const name = str(fd, "name");
  const email = normalizeEmail(str(fd, "email"));
  const company = str(fd, "company");
  const profile = { country: str(fd, "country"), content_language: str(fd, "content_language"), industry: str(fd, "industry"), timezone: str(fd, "timezone") };
  const back = { name, email, company, country: profile.country, language: profile.content_language, industry: profile.industry };
  const password = String(fd.get("password") ?? "");
  const confirm = String(fd.get("confirm") ?? "");

  const ip = await clientIp();
  const perIp = await rateLimit(`signup:ip:${ip}`, 10, 60 * 60 * 1000);
  const perEmail = email
    ? await rateLimit(`signup:email:${email}`, 5, 60 * 60 * 1000)
    : { ok: true };
  if (!perIp.ok || !perEmail.ok) {
    authRedirect("/signup", {
      error: "rate",
      ...back,
    });
  }

  const result = await signUp({
    name,
    email,
    password,
    confirm,
    company,
    profile,
  });

  if (!result.ok) {
    authRedirect("/signup", {
      error: result.code,
      ...back,
    });
  }

  // Deliberately require a fresh sign-in: it confirms the password the user
  // just chose and keeps the account-creation and login paths independent.
  await resetRateLimit(`signup:email:${email}`);
  authRedirect("/login", { created: "1", email });
}

export async function loginAction(fd: FormData): Promise<void> {
  const email = normalizeEmail(str(fd, "email"));
  // Passwords are case- and space-sensitive; never trim them.
  const password = String(fd.get("password") ?? "");
  if (!email) authRedirect("/login", { error: "email" });

  const ip = await clientIp();
  const perIdentity = await rateLimit(`login:id:${ip}:${email}`, 6, 15 * 60 * 1000);
  const perIp = await rateLimit(`login:ip:${ip}`, 30, 15 * 60 * 1000);
  // Audit H3: an IP-independent per-account lockout, so an attacker rotating
  // source IPs cannot keep getting a fresh per-(ip,email) budget against one
  // account. Legitimate users reset this on a successful sign-in.
  const perAccount = await rateLimit(`login:email:${email}`, 12, 15 * 60 * 1000);
  if (!perIdentity.ok || !perIp.ok || !perAccount.ok) {
    authRedirect("/login", { error: "rate", email });
  }

  const result = await signIn(email, password);
  if (!result.ok) {
    authRedirect("/login", { error: result.code, email });
  }

  await resetRateLimit(`login:id:${ip}:${email}`);
  await resetRateLimit(`login:email:${email}`);
  await setSessionCookie(result.user.id);
  // A setup check that fails must not stop someone from signing in.
  redirect((await shouldOnboard(result.user).catch(() => false)) ? "/onboarding" : "/");
}

/**
 * Optional passwordless fallback for legacy accounts (and a recovery path when
 * a password is forgotten). Dev mode still signs in immediately outside prod.
 */
export async function requestLoginLinkAction(fd: FormData): Promise<void> {
  const email = normalizeEmail(str(fd, "email"));
  if (!email) authRedirect("/login", { mode: "link", error: "email" });

  const ip = await clientIp();
  const perIp = await rateLimit(`link:ip:${ip}`, 10, 15 * 60 * 1000);
  const perEmail = await rateLimit(`link:email:${email}`, 5, 15 * 60 * 1000);
  if (!perIp.ok || !perEmail.ok) {
    authRedirect("/login", { mode: "link", error: "rate", email });
  }

  const token = await createLoginToken(email);
  if (!token) {
    // Do not reveal whether an account exists.
    authRedirect("/login", { mode: "link", sent: "1", email });
  }

  // Dev login is only available outside production. In production every
  // sign-in link must be delivered through the real email provider.
  const devMode =
    process.env.NODE_ENV !== "production" &&
    (process.env.MOCK_MODE === "true" ||
      process.env.ALLOW_DEV_LOGIN === "true" ||
      !process.env.RESEND_API_KEY);

  if (devMode) {
    const userId = await consumeLoginToken(token!);
    if (!userId) authRedirect("/login", { mode: "link", error: "expired" });
    await setSessionCookie(userId!);
    redirect("/");
  }

  const appUrl = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const url = `${appUrl}/api/auth/callback?token=${token}`;
  try {
    await sendEmail({
      to: email,
      subject: "Your Studio sign-in link",
      html: `<p><a href="${url}">Sign in to Studio</a></p><p>This link expires in 30 minutes.</p>`,
      text: `Sign in: ${url}`,
    });
  } catch (err) {
    console.error("[auth] sign-in link email failed", err);
    authRedirect("/login", { mode: "link", error: "delivery", email });
  }
  authRedirect("/login", { mode: "link", sent: "1", email });
}
