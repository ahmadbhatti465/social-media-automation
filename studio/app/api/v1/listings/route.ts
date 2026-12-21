import { json, readJson } from "@/lib/api-auth";
import { checkApiAuth } from "@/lib/api-tenant";
import { apiError, clientFor } from "@/lib/api-route";
import { createListing, type ListingInput } from "@/lib/listings";
import { listListings } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await checkApiAuth(req, "read");
  if (denied) return denied;
  try {
    const client = await clientFor(req);
    const listings = await listListings(client.id);
    return json({ client: client.slug, count: listings.length, listings });
  } catch (err) {
    return apiError(err);
  }
}

export async function POST(req: Request) {
  const denied = await checkApiAuth(req, "write");
  if (denied) return denied;
  try {
    const body = await readJson<ListingInput & { client?: string }>(req);
    const client = await clientFor(req, body.client || null);
    const listing = await createListing(client, body);
    return json({ client: client.slug, listing }, { status: 201 });
  } catch (err) {
    return apiError(err);
  }
}
