import { packFor } from "./industries";
import { money, num } from "./format";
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
  const all = packFor(c.industry).hasListings ? propertyIdeas(c) : businessIdeas(c);
  return all.slice(0, Math.max(1, Math.min(count, all.length))).map((i) => ({
    ...i,
    platforms: i.platforms.filter((p) => platforms(c).includes(p)),
  }));
}

function businessIdeas(c: Client): Idea[] {
  const cty = city(c), who = c.name || "our team", pillar = (n: number) => c.brand_json?.pillars?.[n] ?? packFor(c.industry).pillars[n]!;
  const photo = `${packFor(c.industry).photoStyle}, ${cty}, vertical 9:16, no text`;
  return [
    { type: "reel", pillar: pillar(0), hook: "What happens after you get in touch", caption: `No mystery, no pressure. You tell us what you need, we ask three short questions, and you get a clear answer.\n\nSave this for when you need it.`, script: "Hook: Here is what happens when you message us.\nBeat 1: You tell us what you need.\nBeat 2: We ask three short questions.\nBeat 3: You get a clear answer.\nClose: Message us when you are ready.", media_prompt: photo, platforms: ["instagram", "facebook", "tiktok", "youtube"] },
    { type: "post", pillar: pillar(1), hook: "The question we hear most", caption: `"How do I know which option is right for me?"\n\nStart with how you will use it, not with the price. Tell us that one thing and we can narrow it down together.\n\nWhat would you ask us?`, script: "", media_prompt: photo, platforms: ["instagram", "facebook", "linkedin"] },
    { type: "video", pillar: pillar(2), hook: `A morning at ${who}`, caption: `Doors open, first jobs of the day, and the part nobody sees.\n\nThis is what a morning looks like for us in ${cty}. Come and say hello.`, script: "Hook: The part nobody sees.\nBeat 1: Opening up.\nBeat 2: The first job of the day.\nClose: Come and say hello.", media_prompt: photo, platforms: ["instagram", "tiktok", "youtube"] },
    { type: "post", pillar: pillar(3), hook: "One small check that saves you time", caption: "Before you book anything, write down the one result you want. It makes every conversation shorter, including the one with us.\n\nSave this for later.", script: "", media_prompt: photo, platforms: ["instagram", "facebook", "linkedin"] },
    { type: "reel", pillar: pillar(4), hook: "Why people come back to us", caption: `We asked ourselves what we want every customer to say afterwards. "They listened" came first.\n\nTell us how we did. We read every message.`, script: "Hook: What do we want customers to say?\nBeat: They listened.\nClose: Tell us how we did.", media_prompt: photo, platforms: ["instagram", "facebook", "tiktok"] },
    { type: "post", pillar: pillar(5), hook: "Thinking about it? Ask us first", caption: "A quick question costs nothing and often saves a wrong choice. Send us a message and we will answer honestly, even if the answer is not us.", script: "", media_prompt: photo, platforms: ["instagram", "facebook", "linkedin"] },
  ];
}

function propertyIdeas(c: Client): Idea[] {
  const cty = city(c);
  const nb = hood(c);
  return [
    {
      type: "reel",
      pillar: "buyer education",
      hook: `Three things buyers in ${cty} always overpay for`,
      caption: `Three things buyers almost always overpay for. And how to avoid all three.\n\n1. The house that feels right on day one.\n2. Upgrades that do not appraise.\n3. Skipping the inspection report.\n\nI walk every buyer through this before we write an offer. Comment CHECKLIST and I will send it over.`,
      script: `Hook: Three things buyers in ${cty} overpay for.\nBeat 1: Falling for the first house before comparing.\nBeat 2: Paying for upgrades the appraisal ignores.\nBeat 3: Waiving inspection without a real reason.\nClose: Comment CHECKLIST and I will send the list.`,
      media_prompt: `Bright modern living room in ${cty}, natural light, wide angle, editorial real estate photography, warm neutral tones, no text`,
      platforms: ["instagram", "facebook", "tiktok", "youtube"],
    },
    {
      type: "post",
      pillar: "neighborhood spotlight",
      hook: `Why ${nb} keeps showing up on best-places lists`,
      caption: `${nb} keeps showing up on best-places lists, and it is not an accident.\n\nReal parks, a farmers market that actually runs, and a commute that does not eat your evening. The trade-off is price per square foot. We look at what your budget actually buys before you fall in love.\n\nWant a ${nb} price snapshot? Comment ${nb.split(" ")[0]!.toUpperCase()}.`,
      script: "",
      media_prompt: `Street-level photo of ${nb}, ${cty}, tree-lined sidewalk, morning light, locals walking, documentary style, no text`,
      platforms: ["instagram", "facebook", "linkedin"],
    },
    {
      type: "video",
      pillar: "market stats",
      hook: `What ${money(500000, c)} buys in ${cty} right now`,
      caption: `What ${money(500000, c)} buys in ${cty} right now. Three real examples, no spin.\n\nSame budget, three very different trade-offs: square footage, lot size, and commute. I show all three side by side so you can decide which one matters most to you.`,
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
      caption: `Just sold in ${nb}. It never hit the open market.\n\nA past client referred a neighbor, we did a private walkthrough, and it closed above asking. That is what a real database is for.\n\nThinking about a move in ${nb}? Message me before you list.`,
      script: `Hook: Just sold in ${nb} before it hit the market.\nBeat: A past client sent a neighbor.\nBeat: One private walkthrough.\nClose: Thinking about moving? Message me first.`,
      media_prompt: `Beautiful ${nb} home exterior, sold sign subtle in foreground, blue sky, editorial, no text`,
      platforms: ["instagram", "facebook", "tiktok"],
    },
    {
      type: "post",
      pillar: "buyer education",
      hook: "Your pre-approval is not your budget",
      caption: `Your pre-approval is the maximum a lender will allow, not the number that lets you sleep at night.\n\nWe build the real number first: payment, taxes, insurance, and the life you actually want to live. Then we go shopping.`,
      script: "",
      media_prompt: `Kitchen table with coffee, notebook and calculator, soft morning light, lifestyle photography, no text`,
      platforms: ["instagram", "facebook", "linkedin"],
    },
  ];
}

export function copy(c: Client, idea: { hook: string; caption: string; pillar: string }) {
  const tag = (t: string) => `#${t.replace(/[^\p{L}\p{N}]+/gu, "")}`;
  const property = packFor(c.industry).hasListings;
  const local = tag(`${city(c)}${property ? "RealEstate" : "Business"}`);
  const niche = property ? ["#HouseHunting", "#RealEstateTips", "#HomeBuying", "#HomeSelling"] : ["#SmallBusiness", "#ShopLocal", "#BehindTheScenes", "#CustomerCare"];
  const all = [local, ...niche, tag(idea.pillar)];
  return {
    caption: idea.caption,
    bio_line: idea.hook,
    hashtags: { default: all.slice(0, 5), instagram: all, tiktok: all.slice(0, 4), linkedin: all.slice(0, 3), youtube: ["#shorts", ...all.slice(0, 2)], x: all.slice(0, 2), facebook: all.slice(0, 2) },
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
      ? "Qualified the caller, confirmed timeline, and booked an appointment. Handed the conversation to the team."
      : "Reached the contact, gathered context, and left the next step with the team.",
    outcome: booked ? "booked" : "callback",
  };
}

export function outreach(lead: Lead, channel: string, c: Client) {
  const first = (lead.contact_name || "there").split(" ")[0];
  if (channel === "sms") {
    return { subject: "", body: `Hi ${first}, it's ${c.name}'s assistant. Thanks for getting in touch. Would a short chat this week suit you? Reply STOP to opt out.` };
  }
  return {
    subject: "Your question to us",
    body: `Hi ${first},\n\nThanks for getting in touch with ${c.name}. I would like to answer your question properly.\n\nWould a short call later this week suit you?\n\n${c.name}'s assistant`,
  };
}

export function listingCopy(c: Client, p: { address: string; price: number; currency: string; beds: number; baths: number; size: number; size_unit: "sqft" | "sqm" }) {
  const price = money(p.price, { country: c.country, currency: p.currency });
  const size = `${num(p.size, c)} ${p.size_unit === "sqm" ? "m²" : "sq ft"}`;
  return {
    caption: `Just listed: ${p.address}\n\n${p.beds} bedrooms, ${p.baths} baths, and ${size}. Listed at ${price}.\n\nPrivate viewings this weekend. Comment TOUR or tap the link in bio.`,
    hashtags: ["#JustListed", `#${city(c).replace(/[^\p{L}\p{N}]+/gu, "")}RealEstate`, "#HouseHunting", "#NewListing"],
    email_subject: `Just listed: ${p.address}`,
    gbp_post: `New listing at ${p.address}. ${p.beds} bed, ${p.baths} bath, ${size}. Book a private viewing this week.`,
    marketplace: `${p.beds} bed / ${p.baths} bath home at ${p.address}. ${size}. ${price}. Message for viewing times.`,
  };
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
