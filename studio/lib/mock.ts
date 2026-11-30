import type { Client, Lead } from "./types";

export interface Idea {
  type: string;
  pillar: string;
  hook: string;
  caption: string;
  script: string;
  media_prompt: string;
  platforms: string[];
}

function city(c: Client): string {
  return (c.brand_json?.city as string) || "your city";
}

function hood(c: Client): string {
  const list = (c.brand_json?.neighborhoods as string[]) || [];
  return list[0] || city(c);
}

function platforms(c: Client): string[] {
  return ["instagram", "facebook", "tiktok", "youtube", "linkedin"];
}

export function ideas(c: Client, count: number): Idea[] {
  const cty = city(c);
  const nb = hood(c);
  const all = [
    {
      type: "reel",
      pillar: "buyer education",
      hook: `Three things buyers in ${cty} always overpay for`,
      caption: `Three things buyers almost always overpay for — and how to avoid all three.\n\n1. The house that feels right on day one.\n2. Upgrades that do not appraise.\n3. Skipping the inspection report.\n\nI walk every buyer through this before we write an offer. Comment CHECKLIST and I will send it over.`,
      script: `Hook: Three things buyers in ${cty} overpay for.\nBeat 1: Falling for the first house before comparing.\nBeat 2: Paying for upgrades the appraisal ignores.\nBeat 3: Waiving inspection without a real reason.\nClose: Comment CHECKLIST and I will send the list.`,
      media_prompt: `Bright modern living room in ${cty}, natural light, wide angle, editorial real estate photography, warm neutral tones, no text`,
      platforms: ["instagram", "facebook", "tiktok", "youtube"],
    },
    {
      type: "post",
      pillar: "neighborhood spotlight",
      hook: `Why ${nb} keeps showing up on best-places lists`,
      caption: `${nb} keeps showing up on best-places lists, and it is not an accident.\n\nReal parks, a farmers market that actually runs, and a commute that does not eat your evening. The trade-off is price per square foot — so we look at what your budget actually buys before you fall in love.\n\nWant a ${nb} price snapshot? Comment ${nb.split(" ")[0]!.toUpperCase()}.`,
      script: "",
      media_prompt: `Street-level photo of ${nb}, ${cty}, tree-lined sidewalk, morning light, locals walking, documentary style, no text`,
      platforms: ["instagram", "facebook", "linkedin"],
    },
    {
      type: "video",
      pillar: "market stats",
      hook: `What $500k buys in ${cty} right now`,
      caption: `What $500,000 buys in ${cty} right now — three real examples, no spin.\n\nSame budget, three very different trade-offs: square footage, lot size, and commute. I show all three side by side so you can decide which one matters most to you.`,
      script: `Hook: Same budget, three very different homes.\nExample 1: More square footage, longer commute.\nExample 2: Smaller home, walkable neighborhood.\nExample 3: Fixer with the best lot.\nClose: Which trade-off would you make?`,
      media_prompt: `Three-panel comparison of ${cty} homes at dusk, warm windows, cinematic, no text`,
      platforms: ["instagram", "tiktok", "youtube"],
    },
    {
      type: "post",
      pillar: "seller education",
      hook: "The question I ask every seller before we list",
      caption: `Before we list a home, I ask one question: "What would make you regret selling?"\n\nIt changes the entire plan. Sometimes the answer is timing. Sometimes it is the number. Sometimes it is a repair they have been avoiding for years. We deal with that first, then we list.`,
      script: "",
      media_prompt: `Front porch of a well-kept home, golden hour, welcoming, editorial photography, no people, no text`,
      platforms: ["instagram", "facebook", "linkedin"],
    },
    {
      type: "reel",
      pillar: "just sold",
      hook: `Just sold in ${nb}`,
      caption: `Just sold in ${nb} — and it never hit the open market.\n\nA past client referred a neighbor, we did a private walkthrough, and it closed above asking. That is what a real database is for.\n\nThinking about a move in ${nb}? Message me before you list.`,
      script: `Hook: Just sold in ${nb} before it hit the market.\nBeat: A past client sent a neighbor.\nBeat: One private walkthrough.\nClose: Thinking about moving? Message me first.`,
      media_prompt: `Beautiful ${nb} home exterior, sold sign subtle in foreground, blue sky, editorial, no text`,
      platforms: ["instagram", "facebook", "tiktok"],
    },
    {
      type: "post",
      pillar: "buyer education",
      hook: "Your pre-approval is not your budget",
      caption: `Your pre-approval is not your budget. It is the maximum a lender will allow, not the number that lets you sleep at night.\n\nWe build the real number first — payment, taxes, insurance, and the life you actually want to live — then we go shopping.`,
      script: "",
      media_prompt: `Kitchen table with coffee, notebook and calculator, soft morning light, lifestyle photography, no text`,
      platforms: ["instagram", "facebook", "linkedin"],
    },
  ];
  return all.slice(0, Math.max(1, Math.min(count, all.length))).map((i) => ({
    ...i,
    platforms: i.platforms.filter((p) => platforms(c).includes(p)),
  }));
}

export function copy(c: Client, idea: { hook: string; caption: string; pillar: string }) {
  const cty = city(c);
  return {
    caption: idea.caption,
    bio_line: idea.hook,
    hashtags: {
      default: [
        `#${cty.replace(/\s+/g, "")}RealEstate`,
        "#AustinHomes",
        "#HouseHunting",
        "#RealEstateTips",
        "#HomeBuying",
      ],
      instagram: [
        `#${cty.replace(/\s+/g, "")}RealEstate`,
        "#AustinHomes",
        "#HouseHunting",
        "#RealEstateTips",
        "#HomeBuying",
        "#AustinLiving",
        "#DreamHome",
      ],
      tiktok: ["#realestate", "#housetour", "#homebuying", "#austin"],
      linkedin: ["#realestate", "#homebuying", "#austin"],
      youtube: ["#shorts", "#realestate", "#austin"],
      x: ["#realestate", "#austin"],
      facebook: ["#realestate", "#austin"],
    },
  };
}

export function image(promptText: string): Buffer {
  const words = promptText.split(/\s+/).slice(0, 10).join(" ");
  const line = escapeXml(words);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1c1917"/>
      <stop offset="55%" stop-color="#292524"/>
      <stop offset="100%" stop-color="#44403c"/>
    </linearGradient>
  </defs>
  <rect width="1080" height="1350" fill="url(#g)"/>
  <circle cx="860" cy="220" r="260" fill="#f59e0b" opacity="0.14"/>
  <circle cx="180" cy="1120" r="300" fill="#0ea5e9" opacity="0.12"/>
  <text x="80" y="640" fill="#fafaf9" font-family="DejaVu Sans, Arial, sans-serif" font-size="64" font-weight="700">${line}</text>
  <text x="80" y="730" fill="#a8a29e" font-family="DejaVu Sans, Arial, sans-serif" font-size="34">MOCK PREVIEW · replace with OPENAI_API_KEY</text>
</svg>`;
  return Buffer.from(svg, "utf8");
}

export function scoreLead(lead: Lead): { score: number; reasons: string[] } {
  let score = 35;
  const reasons: string[] = [];
  if (lead.email) { score += 8; reasons.push("has email"); }
  if (lead.phone) { score += 12; reasons.push("has phone"); }
  if (lead.source === "zillow" || lead.source === "website") { score += 15; reasons.push("high-intent source"); }
  if (lead.source === "referral") { score += 20; reasons.push("referral"); }
  if (lead.notes.length > 30) { score += 6; reasons.push("detailed inquiry"); }
  if (/pre-?approved/i.test(lead.notes)) { score += 14; reasons.push("pre-approved"); }
  if (/timeline|move|closing|month/i.test(lead.notes)) { score += 8; reasons.push("stated timeline"); }
  score = Math.max(0, Math.min(99, score));
  return { score, reasons };
}

export function summarize(transcript: string) {
  const booked = /book|sunday|saturday|showing|appointment/i.test(transcript);
  return {
    summary: booked
      ? "Qualified the caller, confirmed timeline, and booked a showing. Handed the relationship to the agent."
      : "Reached the contact, gathered context, and left the next step with the agent.",
    outcome: booked ? "booked" : "callback",
  };
}

export function outreach(lead: Lead, channel: string) {
  const first = (lead.contact_name || "there").split(" ")[0];
  if (channel === "sms") {
    return {
      subject: "",
      body: `Hi ${first}, it's Jordan's assistant. You asked about homes in Austin — I have two showing slots this week. Want Saturday 10am or Sunday 2pm? Reply STOP to opt out.`,
    };
  }
  return {
    subject: "Quick question about your Austin move",
    body: `Hi ${first},\n\nI saw you were looking in Austin and wanted to reach out directly. I have two private showing slots this week and can send the details for anything you are considering.\n\nWould Saturday morning or Sunday afternoon work better?\n\n— Jordan's assistant`,
  };
}

export function listingCopy(address: string, price: number, beds: number, baths: number, sqft: number) {
  return {
    caption: `Just listed: ${address}\n\n${beds} bedrooms, ${baths} baths, and ${sqft.toLocaleString()} square feet. Listed at ${price.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })}.\n\nPrivate showings this weekend — comment TOUR or tap the link in bio.\n\nEqual Housing Opportunity.`,
    hashtags: ["#JustListed", "#AustinRealEstate", "#HouseHunting", "#NewListing", "#AustinHomes"],
    email_subject: `Just listed: ${address}`,
    gbp_post: `New listing at ${address} — ${beds} bed, ${baths} bath, ${sqft.toLocaleString()} sqft. Book a private showing this week.`,
    marketplace: `${beds} bed / ${baths} bath home at ${address}. ${sqft.toLocaleString()} sqft. Message for showing times.`,
  };
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
