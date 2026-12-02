"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { clearSessionCookie, requireUser } from "./auth";
import {
  consumeLoginToken,
  createLoginToken,
  setSessionCookie,
} from "./auth";
import * as content from "./content";
import { sql } from "./db";
import { sendEmail } from "./email";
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

async function ctx(fd: FormData): Promise<{ userId: string; client: Client }> {
  const user = await requireUser();
  const client = await resolveClient(user, str(fd, "client_id") || null);
  return { userId: user.id, client };
}

function errRedirect(path: string, err: unknown): never {
  redirect(`${path}?error=${encodeURIComponent(String(err).slice(0, 200))}`);
}

// ── content ────────────────────────────────────────────────────────────────
export async function approveAction(fd: FormData): Promise<void> {
  const { userId, client } = await ctx(fd);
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
  const { userId, client } = await ctx(fd);
  const id = str(fd, "id");
  await content.reject(client, id, userId, str(fd, "note") || "rejected in Studio");
  revalidatePath("/approvals");
  redirect("/approvals?rejected=1");
}

export async function batchApproveAction(fd: FormData): Promise<void> {
  const { userId, client } = await ctx(fd);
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
        scheduled_at: scheduled ? new Date(scheduled).toISOString() : null,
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
  const lead = await getLead(id);
  if (!lead) errRedirect("/leads", "lead not found");
  await leads.scoreLead(client, lead!);
  revalidatePath(`/leads/${id}`);
  redirect(`/leads/${id}?scored=1`);
}

export async function outreachAction(fd: FormData): Promise<void> {
  const { client } = await ctx(fd);
  const id = str(fd, "id");
  const channel = str(fd, "channel") === "sms" ? "sms" : "email";
  const lead = await getLead(id);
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
  const lead = await getLead(id);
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
  const id = str(fd, "id");
  await leads.markDnc(id, str(fd, "reason") || "requested in Studio");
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
  const { client } = await ctx(fd);
  const brand = {
    voice: str(fd, "voice"),
    city: str(fd, "city"),
    neighborhoods: str(fd, "neighborhoods")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    pillars: str(fd, "pillars")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    equal_housing: true,
  };

  await sql(
    `UPDATE clients
        SET name = $2, offer = $3, price_range = $4, brokerage = $5,
            license_no = $6, timezone = $7, brand_json = $8, monthly_cost_cap_usd = $9
      WHERE id = $1`,
    [
      client.id,
      str(fd, "name") || client.name,
      str(fd, "offer"),
      str(fd, "price_range"),
      str(fd, "brokerage"),
      str(fd, "license_no"),
      str(fd, "timezone") || client.timezone,
      JSON.stringify(brand),
      num(fd, "monthly_cost_cap_usd") || client.monthly_cost_cap_usd,
    ],
  );

  const platforms = fd.getAll("platforms").map(String);
  for (const platform of platforms) {
    await sql(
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

export async function logoutAction(): Promise<void> {
  await clearSessionCookie();
  redirect("/login");
}

// ── auth ───────────────────────────────────────────────────────────────────
export async function loginAction(fd: FormData): Promise<void> {
  const email = str(fd, "email").toLowerCase();
  if (!email) redirect("/login?error=email");

  const token = await createLoginToken(email);
  if (!token) redirect("/login?error=unknown");

  // Dev login is only available outside production. In production every sign-in
  // must go through the real magic-link email flow (Resend configured).
  const devMode =
    process.env.NODE_ENV !== "production" &&
    (process.env.MOCK_MODE === "true" ||
      process.env.ALLOW_DEV_LOGIN === "true" ||
      !process.env.RESEND_API_KEY);

  if (devMode) {
    const userId = await consumeLoginToken(token);
    if (!userId) redirect("/login?error=expired");
    await setSessionCookie(userId!);
    redirect("/approvals");
  }

  const appUrl = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const url = `${appUrl}/api/auth/callback?token=${token}`;
  await sendEmail({
    to: email,
    subject: "Your Studio sign-in link",
    html: `<p><a href="${url}">Sign in to Studio</a></p><p>This link expires in 30 minutes.</p>`,
    text: `Sign in: ${url}`,
  });
  redirect("/login?sent=1");
}
