import { countryName } from "../locale";
import { AD_RULES } from "./general";
import type { Disclosure, IndustryPack, Rule } from "./types";

/** Turning people away for who they are. Flagged in every country. */
const EXCLUSION_RULES: Rule[] = [
  {
    pattern: /\b(no|without) (kids|children)\b|\badults[- ]only\b/gi,
    term: "no kids / adults only",
    reason: "Explicit familial status discrimination.",
    suggestion: "Remove entirely — this cannot be published.",
  },
  {
    pattern: /\benglish[- ]speaking\b|\bno (immigrants?|foreigners?)\b/gi,
    term: "language restriction",
    reason: "National origin discrimination.",
    suggestion: "Remove entirely.",
  },
];

/**
 * US Fair Housing blocklist. Each rule maps to a protected class under the
 * federal Fair Housing Act (race, color, religion, sex, familial status,
 * national origin, disability) or a state-level addition.
 */
const FAIR_HOUSING_RULES: Rule[] = [
  {
    pattern: /\b(safe|safest|dangerous|unsafe)\s+(neighbou?rhood|area|street|block|part of town)\b/gi,
    term: "safe neighborhood",
    reason: "Implies crime or demographic steering (race / national origin).",
    suggestion: "Describe amenities instead: 'tree-lined streets, two blocks from the park'.",
  },
  {
    pattern: /\b(family[- ]friendly|(great|perfect|ideal|best) for (a |an )?((growing|young|large|small|retired|single) )?(famil(ies|y)|couples?|singles?|retirees?|kids?|children)|kid[- ]friendly)\b/gi,
    term: "family-friendly",
    reason: "Familial status discrimination.",
    suggestion: "State the facts: 'three bedrooms and a fenced backyard'.",
  },
  {
    pattern: /\b(great|perfect|ideal|best) for (young )?(couples?|singles?|retirees?|empty[- ]nesters?|professionals?)\b/gi,
    term: "ideal for [group]",
    reason: "Familial / marital status discrimination.",
    suggestion: "Remove the audience label and describe the home instead.",
  },
  {
    pattern: /\b(walk(ing)? (distance )?to|close to|near|steps from) (church|synagogue|mosque|temple)\b/gi,
    term: "walk to church",
    reason: "Religion discrimination.",
    suggestion: "Name a neutral landmark or park instead.",
  },
  {
    pattern: /\b(exclusive|integrated|restricted|traditional)\s+(neighbou?rhood|community|enclave)\b/gi,
    term: "exclusive neighborhood",
    reason: "Historically coded race / national origin steering.",
    suggestion: "Describe the property, not the people.",
  },
  {
    pattern: /\bmaster (bedroom|suite|bath)\b/gi,
    term: "master bedroom",
    reason: "Industry-standard replacement is 'primary'.",
    suggestion: "Use 'primary bedroom'.",
  },
  {
    pattern: /\b(up[- ]and[- ]coming|inner[- ]city|urban|transitional)\s+(neighbou?rhood|area|community)\b/gi,
    term: "up-and-coming",
    reason: "Commonly coded race / national origin steering.",
    suggestion: "Use neutral facts: 'new construction and renovated storefronts'.",
  },
  {
    pattern: /\b(best|top|good|great|excellent)\s+schools?\b/gi,
    term: "good schools",
    reason: "Can imply race / national origin steering if unverified.",
    suggestion: "Say 'verify school assignments with the district' and link the district.",
  },
  {
    pattern: /\b(no|not accepting) (section 8|vouchers|housing assistance)\b/gi,
    term: "no Section 8",
    reason: "Source-of-income discrimination (state and local law).",
    suggestion: "Remove entirely.",
  },
  {
    pattern: /\b(christian|jewish|muslim|catholic)\s+(community|neighbou?rhood)\b/gi,
    term: "religious community",
    reason: "Religion discrimination.",
    suggestion: "Remove the religious descriptor.",
  },
  {
    pattern: /\b(handicap|handicapped|disabled)\s+(accessible|access|entry)\b/gi,
    term: "handicap accessible",
    reason: "Prefer person-first / fair housing language.",
    suggestion: "Use 'accessible entry' or 'step-free access'.",
  },
  {
    pattern: /\b(gated|private)\s+community\b/gi,
    term: "gated community",
    reason: "Usually fine, but confirm it is a factual HOA feature, not a proxy.",
    suggestion: "Keep only if factually accurate; add HOA details.",
  },
];

const inUs = (country: string) => country === "US" || country === "PR";

export const realEstate: IndustryPack = {
  id: "real-estate",
  label: "Real estate",
  hasListings: true,
  appointment: "showing",
  pillars: ["market stats", "neighborhood spotlight", "buyer education", "seller education", "just sold", "personal brand", "faq"],
  photoStyle: "real estate editorial photography, natural light",
  goalExample: "Get 10 valuation requests from homeowners in the next two weeks",
  labels: { name: "Agent name", company: "Brokerage", license: "License number", city: "Market city", areas: "Neighborhoods", price: "Price band" },
  prompts: { ideas: "content-ideas", copy: "hashtags", score: "lead-score", call: "call-agent" },
  context: (s) => [inUs(s.country)
    ? "Compliance: US real estate advertising. The Fair Housing Act applies."
    : `Compliance: real estate advertising in ${countryName(s.country)}. Never state or imply a preference about who may buy or rent.`],
  rules: (s) => [...EXCLUSION_RULES, ...(inUs(s.country) ? FAIR_HOUSING_RULES : []), ...AD_RULES],
  disclosures: (s) => {
    const out: Disclosure[] = [];
    if (s.brokerage) out.push({ term: "missing brokerage name", reason: "Brokerage advertising rule.", text: s.brokerage, present: (t) => t.includes(s.brokerage!.toLowerCase()) });
    if (s.license_no) out.push({ term: "missing license number", reason: "Real estate advertising rule.", text: `Lic. ${s.license_no}`, present: (t) => t.includes(s.license_no!.toLowerCase()) });
    if (inUs(s.country)) out.push({ term: "missing Equal Housing notice", reason: "Required on US real estate advertising.", text: "Equal Housing Opportunity", present: (t) => t.includes("equal housing") });
    return out;
  },
  review: (s) => (inUs(s.country)
    ? { prompt: "fair-housing-review", ask: "Review this real estate marketing copy for Fair Housing and advertising violations." }
    : { prompt: "ad-review", ask: `Review this real estate marketing copy for ${countryName(s.country)}. Also flag any stated or implied preference about who may buy or rent.` }),
  policy: (s) => (inUs(s.country)
    ? "Fair Housing rules, the Equal Housing notice, brokerage and license number are enforced on every post."
    : `Discrimination and advertising rules for ${countryName(s.country)}, brokerage and license number are enforced on every post.`),
};
