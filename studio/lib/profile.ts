import { isIndustry, packFor } from "./industries";
import { countryOf, isCurrency, isLanguage } from "./locale";
import { isTimeZone } from "./time";

export interface Profile { country: string; currency: string; content_language: string; industry: string; timezone: string }

/** Reads the workspace profile from a form. Country and industry must be real choices; the rest falls back to the country's own. */
export function readProfile(i: Partial<Profile>): Profile {
  const country = countryOf(i.country ?? "");
  if (!country) throw new Error("Choose your country.");
  if (!isIndustry(i.industry ?? "")) throw new Error("Choose your line of business.");
  if (i.content_language && !isLanguage(i.content_language)) throw new Error("Choose a language from the list.");
  if (i.currency && !isCurrency(i.currency)) throw new Error("Choose a currency from the list.");
  return {
    country: country.code,
    currency: i.currency || country.currency,
    content_language: i.content_language || country.language,
    industry: i.industry!,
    timezone: isTimeZone(i.timezone ?? "") ? i.timezone! : country.timezone,
  };
}

/** Topics after a change of industry: the old industry's defaults are replaced, the customer's own are kept. */
export function pillarsFor(industry: string, current: string[] | undefined, previous?: string): string[] {
  const untouched = !current?.length || (previous !== undefined && current.join() === packFor(previous).pillars.join());
  return untouched ? packFor(industry).pillars : current!;
}
