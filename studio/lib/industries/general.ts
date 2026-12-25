import { countryName } from "../locale";
import type { IndustryPack, Rule } from "./types";

/** Claims that advertising law and the platforms' own policies reject almost everywhere. */
export const AD_RULES: Rule[] = [
  {
    pattern: /\bguaranteed?\s+(results?|returns?|profits?|income|weight loss|cure|approval)\b|\b(results?|returns?|profits?|income)\s+(is|are)\s+guaranteed\b/gi,
    term: "guaranteed results",
    reason: "A promise of results is misleading unless you can prove it for every customer.",
    suggestion: "Say what you do, or give a real example you can prove.",
  },
  {
    pattern: /\b(miracle|instant|permanent|100%)\s+cure\b|\bcures?\s+(cancer|diabetes|depression|anxiety|autism|covid)\b/gi,
    term: "medical cure claim",
    reason: "Claims to cure an illness are banned or tightly regulated in most countries.",
    suggestion: "Describe the service without a medical promise.",
  },
  {
    pattern: /\brisk[- ]free\s+(investment|returns?|profits?|trading)\b|\bget rich quick\b|\bdouble your money\b/gi,
    term: "risk-free money claim",
    reason: "Financial promotions must state the risk.",
    suggestion: "Remove the promise and state the risk plainly.",
  },
];

export const general: IndustryPack = {
  id: "general",
  label: "Any business",
  hasListings: false,
  appointment: "appointment",
  pillars: ["how it works", "customer questions", "behind the scenes", "tips", "customer stories", "offers"],
  photoStyle: "editorial photography of a small business, natural light",
  goalExample: "Get 20 enquiries about our spring offer in the next two weeks",
  labels: { name: "Business name", company: "Legal or trading name", license: "Registration or license number", city: "City or area", areas: "Areas you serve", price: "Price range" },
  prompts: { ideas: "general-content-ideas", copy: "general-copy", score: "general-lead-score", call: "general-call-agent" },
  context: () => [],
  rules: () => AD_RULES,
  // Some trades must show a number in advertising. It is added when the customer has entered one.
  disclosures: (s) => (s.license_no ? [{
    term: "missing registration number",
    reason: "Your settings say posts carry this number.",
    text: s.license_no,
    present: (t) => t.includes(s.license_no!.toLowerCase()),
  }] : []),
  review: (s) => ({ prompt: "ad-review", ask: `Review this marketing copy from a business in ${countryName(s.country)}.` }),
  policy: (s) => `Checked for misleading claims, discrimination and regulated promises in ${countryName(s.country)}.`,
};
