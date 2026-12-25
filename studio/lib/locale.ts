/** Countries, languages and formatting defaults for a workspace. Pure, and safe to import in the browser. */

export interface Place { country: string; currency: string; timezone: string }

/**
 * code: currency, main time zone, main language. The time zone is only a starting
 * point; signup prefers the browser's. Left out on purpose: countries where our AI
 * provider does not offer its models or broad sanctions apply (BY, CN, CU, HK, IR, KP, RU, SY).
 */
const TABLE = `
AE AED Asia/Dubai ar|AL ALL Europe/Tirane sq|AM AMD Asia/Yerevan hy|AR ARS America/Argentina/Buenos_Aires es|AT EUR Europe/Vienna de
AU AUD Australia/Sydney en|AZ AZN Asia/Baku az|BA BAM Europe/Sarajevo bs|BB BBD America/Barbados en|BD BDT Asia/Dhaka bn
BE EUR Europe/Brussels nl|BG EUR Europe/Sofia bg|BH BHD Asia/Bahrain ar|BO BOB America/La_Paz es|BR BRL America/Sao_Paulo pt
BS BSD America/Nassau en|BW BWP Africa/Gaborone en|BZ BZD America/Belize en|CA CAD America/Toronto en|CH CHF Europe/Zurich de
CI XOF Africa/Abidjan fr|CL CLP America/Santiago es|CM XAF Africa/Douala fr|CO COP America/Bogota es|CR CRC America/Costa_Rica es
CY EUR Asia/Nicosia el|CZ CZK Europe/Prague cs|DE EUR Europe/Berlin de|DK DKK Europe/Copenhagen da|DO DOP America/Santo_Domingo es
DZ DZD Africa/Algiers ar|EC USD America/Guayaquil es|EE EUR Europe/Tallinn et|EG EGP Africa/Cairo ar|ES EUR Europe/Madrid es
ET ETB Africa/Addis_Ababa am|FI EUR Europe/Helsinki fi|FJ FJD Pacific/Fiji en|FR EUR Europe/Paris fr|GB GBP Europe/London en
GE GEL Asia/Tbilisi ka|GH GHS Africa/Accra en|GR EUR Europe/Athens el|GT GTQ America/Guatemala es|GY GYD America/Guyana en
HN HNL America/Tegucigalpa es|HR EUR Europe/Zagreb hr|HU HUF Europe/Budapest hu|ID IDR Asia/Jakarta id|IE EUR Europe/Dublin en
IL ILS Asia/Jerusalem he|IN INR Asia/Kolkata en|IQ IQD Asia/Baghdad ar|IS ISK Atlantic/Reykjavik is|IT EUR Europe/Rome it
JM JMD America/Jamaica en|JO JOD Asia/Amman ar|JP JPY Asia/Tokyo ja|KE KES Africa/Nairobi en|KH KHR Asia/Phnom_Penh km
KR KRW Asia/Seoul ko|KW KWD Asia/Kuwait ar|KZ KZT Asia/Almaty kk|LB LBP Asia/Beirut ar|LK LKR Asia/Colombo si
LT EUR Europe/Vilnius lt|LU EUR Europe/Luxembourg fr|LV EUR Europe/Riga lv|MA MAD Africa/Casablanca ar|MD MDL Europe/Chisinau ro
ME EUR Europe/Podgorica sr|MK MKD Europe/Skopje mk|MN MNT Asia/Ulaanbaatar mn|MT EUR Europe/Malta en|MU MUR Indian/Mauritius en
MV MVR Indian/Maldives dv|MX MXN America/Mexico_City es|MY MYR Asia/Kuala_Lumpur ms|MZ MZN Africa/Maputo pt|NA NAD Africa/Windhoek en
NG NGN Africa/Lagos en|NL EUR Europe/Amsterdam nl|NO NOK Europe/Oslo no|NP NPR Asia/Kathmandu ne|NZ NZD Pacific/Auckland en
OM OMR Asia/Muscat ar|PA PAB America/Panama es|PE PEN America/Lima es|PH PHP Asia/Manila en|PK PKR Asia/Karachi en
PL PLN Europe/Warsaw pl|PR USD America/Puerto_Rico es|PT EUR Europe/Lisbon pt|PY PYG America/Asuncion es|QA QAR Asia/Qatar ar
RO RON Europe/Bucharest ro|RS RSD Europe/Belgrade sr|RW RWF Africa/Kigali rw|SA SAR Asia/Riyadh ar|SE SEK Europe/Stockholm sv
SG SGD Asia/Singapore en|SI EUR Europe/Ljubljana sl|SK EUR Europe/Bratislava sk|SN XOF Africa/Dakar fr|SV USD America/El_Salvador es
TH THB Asia/Bangkok th|TN TND Africa/Tunis ar|TR TRY Europe/Istanbul tr|TT TTD America/Port_of_Spain en|TW TWD Asia/Taipei zh-Hant
TZ TZS Africa/Dar_es_Salaam sw|UA UAH Europe/Kyiv uk|UG UGX Africa/Kampala en|US USD America/New_York en|UY UYU America/Montevideo es
UZ UZS Asia/Tashkent uz|VN VND Asia/Ho_Chi_Minh vi|ZA ZAR Africa/Johannesburg en|ZM ZMW Africa/Lusaka en|ZW USD Africa/Harare en`;

export interface Country { code: string; name: string; currency: string; timezone: string; language: string }

const regions = new Intl.DisplayNames("en", { type: "region" });
const languages = new Intl.DisplayNames("en", { type: "language" });

export const COUNTRIES: Country[] = TABLE.trim().split(/[|\n]/).map((row) => {
  const [code, currency, timezone, language] = row.trim().split(" ");
  return { code, currency, timezone, language, name: regions.of(code) ?? code };
}).sort((a, b) => a.name.localeCompare(b.name, "en"));

const byCode = new Map(COUNTRIES.map((c) => [c.code, c]));
export const countryOf = (code: string): Country | undefined => byCode.get(code);
export const countryName = (code: string): string => byCode.get(code)?.name ?? code;

/** Languages people can post in. The screens stay in English. */
export const LANGUAGES = [...new Set([...COUNTRIES.map((c) => c.language), "ca", "fil", "gu", "hi", "mr", "pa", "ta", "te", "ur", "zh-Hans"])]
  .map((code) => ({ code, name: languages.of(code) ?? code }))
  .sort((a, b) => a.name.localeCompare(b.name, "en"));
export const isLanguage = (code: string): boolean => LANGUAGES.some((l) => l.code === code);
export const languageName = (code: string): string => LANGUAGES.find((l) => l.code === code)?.name ?? "English";

export const CURRENCIES = [...new Set(COUNTRIES.map((c) => c.currency))].sort();
export const isCurrency = (code: string): boolean => CURRENCIES.includes(code);

/** English words with the country's own date and number habits, always in the Gregorian calendar and Western digits. */
export function localeFor(country?: string): string {
  if (!country || country === "US" || !byCode.has(country)) return "en-US";
  // Where no local form of English exists, plain "en" would mean US dates; most of the world writes the day first.
  const known = new Intl.DateTimeFormat(`en-${country}`).resolvedOptions().locale !== "en";
  return `en-${known ? country : "GB"}-u-ca-gregory-nu-latn`;
}

/** Homes are sold by the square foot here, and by the square metre everywhere else. */
const SQUARE_FEET = new Set(["US", "CA", "GB", "IE", "AE", "IN", "PK", "BD", "LK", "SG", "MY", "PR", "BS", "JM"]);
export const areaUnitFor = (country: string): "sqft" | "sqm" => (SQUARE_FEET.has(country) ? "sqft" : "sqm");

/** What the browser's language list says about a visitor. Only used to preselect signup fields. */
export function guessPlace(acceptLanguage: string | null): { country: string; language: string } {
  for (const part of (acceptLanguage ?? "").split(",")) {
    const tag = part.split(";")[0].trim();
    if (!tag || tag === "*") continue;
    try {
      const l = new Intl.Locale(tag);
      const country = l.region && byCode.has(l.region) ? l.region : "";
      const language = isLanguage(l.language) ? l.language : l.language === "zh" ? `zh-${l.maximize().script}` : "en";
      return { country, language: isLanguage(language) ? language : "en" };
    } catch { /* not a language tag */ }
  }
  return { country: "", language: "en" };
}

/** Written from right to left. */
export const isRtl = (language: string): boolean => /^(ar|he|fa|ur|dv|ps)\b/.test(language);

/** The instruction that makes a model write for this workspace's customers. */
export function writeIn(p: { country: string; content_language: string }): string {
  const lang = languageName(p.content_language);
  const where = countryName(p.country);
  return `Write every word a customer will read in ${lang}, the way people in ${where} write it: local spelling, idiom, currency and units. Do not translate word for word from English. Keep JSON keys, platform names, content types and image prompts in English.`;
}
