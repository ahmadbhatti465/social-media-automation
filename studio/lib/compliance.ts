import { reviewCompliance } from "./ai";
import type { Client, ComplianceFlag, ComplianceResult } from "./types";

interface Rule {
  pattern: RegExp;
  term: string;
  reason: string;
  suggestion: string;
}

/**
 * Fair Housing blocklist. Each rule maps to a protected class under the
 * federal Fair Housing Act (race, color, religion, sex, familial status,
 * national origin, disability) or a state-level addition.
 */
const RULES: Rule[] = [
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
    pattern: /\b(no|without) (kids|children)\b|\badults[- ]only\b/gi,
    term: "no kids / adults only",
    reason: "Explicit familial status discrimination.",
    suggestion: "Remove entirely — this cannot be published.",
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
    pattern: /\benglish[- ]speaking\b|\bno (immigrants?|foreigners?)\b/gi,
    term: "language restriction",
    reason: "National origin discrimination.",
    suggestion: "Remove entirely.",
  },
  {
    pattern: /\b(gated|private)\s+community\b/gi,
    term: "gated community",
    reason: "Usually fine, but confirm it is a factual HOA feature, not a proxy.",
    suggestion: "Keep only if factually accurate; add HOA details.",
  },
];

function dedupe(flags: ComplianceFlag[]): ComplianceFlag[] {
  const seen = new Set<string>();
  const out: ComplianceFlag[] = [];
  for (const f of flags) {
    const key = f.term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

export function checkRules(text: string): ComplianceFlag[] {
  const flags: ComplianceFlag[] = [];
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(text)) {
      flags.push({ term: rule.term, reason: rule.reason, suggestion: rule.suggestion });
    }
  }
  return dedupe(flags);
}

export function checkDisclosures(text: string, client: Client): ComplianceFlag[] {
  const flags: ComplianceFlag[] = [];
  const lower = text.toLowerCase();
  if (!/equal housing/.test(lower)) {
    flags.push({
      term: "missing Equal Housing notice",
      reason: "Required on real estate advertising.",
      suggestion: "Add 'Equal Housing Opportunity'.",
    });
  }
  if (client.license_no && !lower.includes(client.license_no.toLowerCase())) {
    flags.push({
      term: "missing license number",
      reason: "Brokerage / state advertising rule.",
      suggestion: `Add 'Lic. ${client.license_no}'.`,
    });
  }
  if (client.brokerage && !lower.includes(client.brokerage.toLowerCase())) {
    flags.push({
      term: "missing brokerage name",
      reason: "Brokerage advertising rule.",
      suggestion: `Add '${client.brokerage}'.`,
    });
  }
  return flags;
}

export function ensureDisclosures(text: string, client: Client): string {
  const bits: string[] = [];
  if (client.brokerage && !text.toLowerCase().includes(client.brokerage.toLowerCase())) {
    bits.push(client.brokerage);
  }
  if (client.license_no && !text.toLowerCase().includes(client.license_no.toLowerCase())) {
    bits.push(`Lic. ${client.license_no}`);
  }
  if (!/equal housing/i.test(text)) bits.push("Equal Housing Opportunity");
  if (!bits.length) return text;
  return `${text.trimEnd()}\n\n${bits.join(" · ")}`;
}

export async function checkCompliance(
  text: string,
  client: Client,
  opts: { useLlm?: boolean; requireDisclosures?: boolean } = {},
): Promise<ComplianceResult> {
  const { useLlm = true, requireDisclosures = true } = opts;

  let flags = checkRules(text);
  if (requireDisclosures) flags = [...flags, ...checkDisclosures(text, client)];

  let source: ComplianceResult["source"] = "rules";
  if (useLlm && flags.length === 0) {
    const llm = await reviewCompliance(text);
    if (!llm.passed) flags = [...flags, ...llm.flags];
    source = "rules+llm";
  }

  flags = dedupe(flags);
  return {
    passed: flags.length === 0,
    flags,
    checked_at: new Date().toISOString(),
    source,
  };
}

export const BANNED_TERMS = RULES.map((r) => r.term);
