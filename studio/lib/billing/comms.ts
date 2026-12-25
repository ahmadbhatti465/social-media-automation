/** What calls and texts cost us, and how they are counted. Pure. */

/** USD estimate, used when the provider does not report the real cost of a call. */
export const CALL_USD_PER_MINUTE = 0.12;
export const SMS_USD_PER_SEGMENT = 0.0079;

/** Started minutes: a call of 61 seconds is two. An unanswered call is none. */
export const callMinutes = (seconds: number): number => (seconds > 0 ? Math.ceil(seconds / 60) : 0);

const GSM = new Set("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà");
const GSM_DOUBLE = new Set("^{}\\[~]|€\f");

/**
 * Carriers bill per segment, not per message. One character outside the GSM
 * alphabet (Arabic, an emoji, a curly quote) cuts a segment from 160 to 70.
 */
export function smsSegments(body: string): number {
  if (!body) return 0;
  let units = 0;
  for (const ch of body) {
    if (GSM.has(ch)) units += 1;
    else if (GSM_DOUBLE.has(ch)) units += 2;
    else return body.length <= 70 ? 1 : Math.ceil(body.length / 67);
  }
  return units <= 160 ? 1 : Math.ceil(units / 153);
}
