import type { Client } from "../types";

export interface Rule { pattern: RegExp; term: string; reason: string; suggestion: string }

/** Something every public post must carry. */
export interface Disclosure { term: string; reason: string; text: string; present: (lowerText: string) => boolean }

/** What a pack may look at. Keeps the rules testable without a whole workspace. */
export type Subject = Pick<Client, "country" | "industry"> & Partial<Pick<Client, "brokerage" | "license_no">>;

/** Everything that differs between lines of business. Adding one is adding a file and listing it in index.ts. */
export interface IndustryPack {
  id: string;
  label: string;
  /** Property listings and launch kits. */
  hasListings: boolean;
  appointment: "appointment" | "showing";
  /** Starting topics for a new workspace; the customer edits them. */
  pillars: string[];
  /** Said to the image model when a post has no visual of its own. */
  photoStyle: string;
  /** An example of a goal, shown as a hint. */
  goalExample: string;
  labels: { name: string; company: string; license: string; city: string; areas: string; price: string };
  /** Files in prompts/. */
  prompts: { ideas: string; copy: string; score: string; call: string };
  /** Extra context for every writing prompt. */
  context: (s: Subject) => string[];
  /** Checked on every asset without a model, so they cannot be talked around. English only. */
  rules: (s: Subject) => Rule[];
  disclosures: (s: Subject) => Disclosure[];
  /** The model review that runs after the rules, in any language. */
  review: (s: Subject) => { prompt: string; ask: string };
  /** One sentence for the settings and approval screens. */
  policy: (s: Subject) => string;
}
