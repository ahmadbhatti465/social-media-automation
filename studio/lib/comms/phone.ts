import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import type { CountryCode } from "libphonenumber-js/max";

/** A real number with the country it belongs to. A number without a country code is read as one from `home`. */
export function parsePhone(raw: string, home = "US"): { e164: string; country: string } | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const p = parsePhoneNumberFromString(text, home as CountryCode);
  return p?.isValid() && p.country ? { e164: p.number, country: p.country } : null;
}

export const toE164 = (raw: string, home = "US"): string => parsePhone(raw, home)?.e164 ?? "";

/** Time zone of a US number by area code. "" when the code spans zones or is not listed. People move, so this is a best guess. */
export function areaCodeTimezone(phone: string): string {
  const m = /^\+1(\d{3})/.exec(toE164(phone));
  return m ? ZONES[m[1]] ?? "" : "";
}

const ZONES: Record<string, string> = Object.fromEntries(([
  ["America/New_York", "201 202 203 207 212 215 216 220 223 227 229 234 239 240 248 252 260 267 269 272 276 283 301 302 304 305 313 315 317 321 326 330 332 336 339 347 351 352 380 386 401 404 407 410 412 413 419 423 434 440 443 445 463 470 475 478 484 502 508 513 516 517 518 540 551 561 567 570 571 574 585 586 603 606 607 609 610 614 616 617 631 640 646 656 667 678 680 681 689 703 704 706 716 717 718 724 727 732 734 740 743 754 757 762 765 770 771 772 774 781 786 802 803 804 810 813 814 828 835 838 839 843 845 854 856 857 859 860 862 863 864 865 878 904 908 910 912 914 917 919 929 934 937 941 943 947 948 954 959 973 978 980 984 989"],
  ["America/Chicago", "312 773 872 224 847 630 331 708 815 779 217 618 309 314 636 816 573 417 515 319 563 641 712 402 308 316 620 785 405 539 918 210 726 512 737 361 830 956 940 682 817 214 469 972 713 281 832 409 936 979 430 903 806 325 504 985 225 318 337 346 615 629 901 731 414 262 608 920 715 534 612 651 763 952 320 507 218 913 205 251 256 334 659 479 501 870 228 601 769"],
  ["America/Denver", "303 720 970 719 505 575 801 385 435 406 208 307 915"],
  ["America/Phoenix", "602 480 623 520 928"],
  ["America/Los_Angeles", "213 323 310 424 562 626 661 747 818 209 279 559 805 820 858 619 760 442 650 408 669 415 628 510 341 925 707 831 916 530 951 909 714 949 657 702 725 775 206 253 360 425 564 509 971 503 458 541"],
  ["America/Anchorage", "907"],
  ["Pacific/Honolulu", "808"],
] as const).flatMap(([zone, codes]) => codes.split(" ").map((c) => [c, zone])));

/** Words that mean "stop texting me", in the languages people may answer in. */
const STOP_WORDS = new Set([
  "STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT", "REMOVE",
  "ARRET", "ARRETER", "ALTO", "BAJA", "PARAR", "PARA", "SAIR", "STOPP", "ABMELDEN", "ANNULLA", "إلغاء", "الغاء", "توقف", "停止", "退订", "退訂", "解除",
]);
export const isStopKeyword = (body: string): boolean =>
  STOP_WORDS.has((body || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^\p{L}]/gu, "")) ||
  STOP_WORDS.has((body || "").replace(/[^\p{L}]/gu, ""));
