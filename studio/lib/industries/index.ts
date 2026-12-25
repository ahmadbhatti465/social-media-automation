import { general } from "./general";
import { realEstate } from "./real-estate";
import type { IndustryPack } from "./types";

export type { IndustryPack } from "./types";

export const INDUSTRIES: IndustryPack[] = [general, realEstate];
export const isIndustry = (id: string): boolean => INDUSTRIES.some((p) => p.id === id);
export const packFor = (id: string | null | undefined): IndustryPack => INDUSTRIES.find((p) => p.id === id) ?? general;

/** Name shown for a workspace: an agent works under a brokerage, a business is its own name. */
export function workspaceLabel(c: { name?: string | null; brokerage?: string | null; industry?: string | null }): string {
  const name = c.name || c.brokerage || "";
  return packFor(c.industry).id === "real-estate" && c.brokerage && c.brokerage !== name ? `${name} · ${c.brokerage}` : name;
}
