import crypto from "node:crypto";

import type { QueryResultRow } from "pg";

import * as ai from "./ai";
import { guardLegacySpend, meterLegacy } from "./billing/legacy";
import { checkCompliance, ensureDisclosures } from "./compliance";
import { recordCost } from "./costs";
import { area, money } from "./format";
import { packFor } from "./industries";
import { areaUnitFor } from "./locale";
import { getListing } from "./queries";
import { renderSlideshow } from "./render";
import { getObject, mediaUrl, putObject } from "./storage";
import { tOne, tSql } from "./tenant";
import type { Client, Listing, MediaAsset, Property } from "./types";

const bindTenant = (clientId: string) => ({
  one: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => tOne<T>(clientId, t, p),
  sql: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => tSql<T>(clientId, t, p),
});

export interface ListingInput {
  address: string;
  city?: string;
  state?: string;
  zip?: string;
  price?: number;
  beds?: number;
  baths?: number;
  sqft?: number;
  lot?: string;
  year_built?: number;
  photos?: { key: string; alt?: string }[];
  mls_id?: string;
  open_house?: string;
}

export async function createListing(
  client: Client,
  input: ListingInput,
): Promise<Listing> {
  const { one } = bindTenant(client.id);
  if (!packFor(client.industry).hasListings) throw new Error("listings are only for real estate workspaces");
  if (!input.address?.trim()) throw new Error("address is required");

  const property = await one<Property>(
    `INSERT INTO properties
       (client_id, mls_id, address, city, state, zip, price, beds, baths, sqft, lot, year_built, photos, currency, area_unit)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     RETURNING *`,
    [
      client.id,
      input.mls_id || "",
      input.address.trim(),
      input.city || "",
      input.state || "",
      input.zip || "",
      input.price || 0,
      input.beds || 0,
      input.baths || 0,
      input.sqft || 0,
      input.lot || "",
      input.year_built || null,
      JSON.stringify(input.photos || []),
      client.currency,
      areaUnitFor(client.country),
    ],
  );

  const openHouses = input.open_house
    ? [{ at: input.open_house, note: "Open house" }]
    : [];

  const listing = await one<Listing>(
    `INSERT INTO listings (client_id, property_id, list_date, status, open_houses)
     VALUES ($1, $2, current_date, 'active', $3)
     RETURNING *`,
    [client.id, property!.id, JSON.stringify(openHouses)],
  );

  return {
    ...listing!,
    address: property!.address,
    city: property!.city,
    price: property!.price,
    beds: property!.beds,
    baths: property!.baths,
    sqft: property!.sqft,
    area_unit: property!.area_unit,
    currency: property!.currency,
    photos: property!.photos,
  };
}

async function saveVideo(
  client: Client,
  key: string,
  buffer: Buffer,
  meta: Record<string, unknown>,
): Promise<MediaAsset> {
  const { one } = bindTenant(client.id);
  await putObject(key, buffer, "video/mp4");
  return (await one<MediaAsset>(
    `INSERT INTO media_assets (client_id, kind, storage_key, provider, meta_json)
     VALUES ($1, 'video', $2, 'local-ffmpeg', $3) RETURNING *`,
    [client.id, key, JSON.stringify(meta)],
  ))!;
}

export async function generateKit(
  client: Client,
  listingId: string,
): Promise<{ kitId: string; videoUrl: string; contentId: string | null }> {
  const { one } = bindTenant(client.id);
  const listing = await getListing(listingId, client.id);
  if (!listing || listing.client_id !== client.id) throw new Error("listing not found");
  await guardLegacySpend(client);

  const address = listing.address || "New listing";
  const price = Number(listing.price || 0);
  const beds = Number(listing.beds || 0);
  const baths = Number(listing.baths || 0);
  const sqft = Number(listing.sqft || 0);
  const priceText = price ? money(price, { country: client.country, currency: listing.currency }) : "";
  const facts = [beds ? `${beds} bd` : "", baths ? `${baths} ba` : "", sqft ? area(sqft, listing.area_unit, client) : ""].filter(Boolean);

  const copy = await ai.writeListingCopy(client, {
    address,
    price,
    currency: listing.currency || client.currency,
    beds,
    baths,
    size: sqft,
    size_unit: listing.area_unit || "sqft",
    city: listing.city || "",
  });
  const caption = ensureDisclosures(copy.caption, client);

  // Pull photos out of object storage (max 10 for a 30s video)
  const photos = (listing.photos || []).slice(0, 10);
  const images: Buffer[] = [];
  for (const photo of photos) {
    try {
      images.push(await getObject(photo.key));
    } catch {
      // skip unreadable photo
    }
  }

  const video = await renderSlideshow({
    images,
    title: address,
    subtitle: [priceText, ...facts].filter(Boolean).join(" · "),
    secondsPerImage: 4,
  });

  const videoKey = `${client.slug}/listings/${listingId}/hero-${crypto
    .randomUUID()
    .slice(0, 8)}.mp4`;
  const media = await saveVideo(client, videoKey, video, { listing_id: listingId });

  const compliance = await checkCompliance(`${caption}\n${copy.email_subject}`, client, {
    useLlm: true,
    requireDisclosures: true,
  });

  const emailHtml = `<div style="font-family:system-ui,sans-serif;max-width:640px;margin:auto">
  <h2>${address}</h2>
  <p>${copy.email_subject}</p>
  <p>${[...facts, priceText].filter(Boolean).join(" · ")}</p>
  <p>${caption.replace(/\n/g, "<br/>")}</p>
  <p><a href="${String(client.brand_json?.website || process.env.CALCOM_BOOKING_URL || "#")}">Book a private showing</a></p>
</div>`;

  const kit = await one<{ id: string }>(
    `INSERT INTO listing_kits
       (listing_id, status, video_urls, carousel_url, flyer_url, email_html, assets)
     VALUES ($1, 'ready', $2, $3, $4, $5, $6)
     RETURNING id`,
    [
      listingId,
      JSON.stringify([mediaUrl(videoKey)]),
      mediaUrl(photos[0]?.key || videoKey),
      "",
      emailHtml,
      JSON.stringify({
        carousel: photos.slice(0, 5).map((p) => mediaUrl(p.key)),
        flyer: { format: "html-print", note: "Print to PDF from the browser" },
        gbp_post: copy.gbp_post,
        marketplace: copy.marketplace,
        hashtags: copy.hashtags,
      }),
    ],
  );

  let contentId: string | null = null;
  const content = await one<{ id: string }>(
    `INSERT INTO content_items
       (client_id, type, status, pillar, hook, caption, media_id, platform_targets,
        hashtags_jsonb, compliance_jsonb, listing_id, scheduled_at)
     VALUES ($1, 'reel', 'pending_approval', 'just listed', $2, $3, $4, $5, $6, $7, $8, now())
     RETURNING id`,
    [
      client.id,
      `Just listed: ${address}`,
      caption,
      media.id,
      ["instagram", "facebook", "tiktok", "youtube"],
      JSON.stringify({ default: copy.hashtags, instagram: copy.hashtags }),
      JSON.stringify(compliance),
      listingId,
    ],
  );
  contentId = content?.id ?? null;

  await recordCost({
    clientId: client.id,
    pipeline: "video",
    provider: "local-ffmpeg",
    units: 1,
    costUsd: 0,
  });
  await recordCost({
    clientId: client.id,
    pipeline: "llm",
    provider: "openai",
    units: 1,
    costUsd: 0.02,
  });

  await meterLegacy(client.id, "listing_kit", listingId);
  return { kitId: kit!.id, videoUrl: mediaUrl(videoKey), contentId };
}

export async function markKitFailed(listingId: string, clientId: string, error: string): Promise<void> {
  const { sql } = bindTenant(clientId);
  await sql(
    `INSERT INTO listing_kits (listing_id, status, error) VALUES ($1, 'failed', $2)`,
    [listingId, error.slice(0, 2000)],
  );
}
