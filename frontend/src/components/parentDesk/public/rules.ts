/**
 * The public form's rules, as the parent types. The same rules as the server
 * (backend/src/services/parentDesk/validate.ts), which stays the authority: keep both in step.
 *
 * Phones: the parent picks a country and the number must be a valid MOBILE number for it
 * (libphonenumber "mobile" metadata), because replies also go by SMS (owner decision D2).
 */
import { AsYouType, getCountries, getCountryCallingCode, getExampleNumber, parsePhoneNumberFromString, validatePhoneNumberLength, type CountryCode } from "libphonenumber-js/mobile";
import examples from "libphonenumber-js/mobile/examples";
import type { DeskLimits } from "../../../api/parentDesk";
import { RULES_EN, type RuleText } from "./i18n";

export const DEFAULT_LIMITS: DeskLimits = {
  nameMin: 3,
  nameMax: 120,
  subjectMin: 5,
  subjectMax: 120,
  descriptionMin: 20,
  descriptionMax: 100_000,
  solutionMin: 5,
  solutionMax: 5_000,
  studentNameMin: 3,
  studentNameMax: 80,
  maxStudents: 8,
  maxSchools: 5,
  replyMax: 2000,
  noteMax: 2000,
  resolutionMax: 500,
};

export const cleanLine = (v: string) => v.replace(/[\u0000-\u001f\u007f​-‍﻿]/g, " ").replace(/\s+/g, " ").trim();

const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}'’.\- ]*[\p{L}\p{M}.]$/u;
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com",
  "trashmail.com", "sharklasers.com", "getnada.com", "dispostable.com", "maildrop.cc", "throwawaymail.com",
]);

export function checkName(v: string, min: number, max: number, twoWords: boolean, m: RuleText = RULES_EN): string | null {
  const s = cleanLine(v);
  if (!s) return twoWords ? m.nameNeeded : m.childNameNeeded;
  if (s.length < min) return m.atLeast(min);
  if (s.length > max) return m.atMost(max);
  if (!NAME_RE.test(s)) return m.lettersOnly;
  if (twoWords && s.split(" ").filter((w) => w.replace(/[.'’-]/g, "").length > 0).length < 2) return m.firstAndLast;
  return null;
}

export function checkEmail(v: string, m: RuleText = RULES_EN): string | null {
  const e = cleanLine(v).toLowerCase();
  if (!e) return m.emailNeeded;
  if (e.length > 190 || !EMAIL_RE.test(e)) return m.emailWrong;
  if (DISPOSABLE.has(e.split("@")[1])) return m.emailKeep;
  return null;
}

/** "name@gmial.com" -> "name@gmail.com": the common slips, offered as a one-tap fix. */
const DOMAINS = ["gmail.com", "yahoo.com", "yahoo.fr", "outlook.com", "hotmail.com", "icloud.com", "live.com", "aol.com"];
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
export function emailSuggestion(v: string): string | null {
  const e = cleanLine(v).toLowerCase();
  const at = e.lastIndexOf("@");
  if (at < 1) return null;
  const domain = e.slice(at + 1);
  if (!domain || DOMAINS.includes(domain)) return null;
  const fixed = domain.endsWith(".con") ? `${domain.slice(0, -4)}.com` : domain;
  const best = DOMAINS.map((d) => ({ d, n: distance(fixed, d) })).sort((x, y) => x.n - y.n)[0];
  if (fixed !== domain && DOMAINS.includes(fixed)) return `${e.slice(0, at)}@${fixed}`;
  return best && best.n > 0 && best.n <= 2 ? `${e.slice(0, at)}@${best.d}` : null;
}

// ---------------------------------------------------------------------------
// Phones
// ---------------------------------------------------------------------------

/** Countries listed first: the region the schools are in. */
export const NEAR_COUNTRIES: CountryCode[] = ["RW", "UG", "KE", "TZ", "BI", "CD"];

export const flagOf = (c: string) => String.fromCodePoint(...[...c.toUpperCase()].map((ch) => 0x1f1a5 + ch.charCodeAt(0)));

export interface CountryOption {
  code: CountryCode;
  name: string;
  dial: string;
  flag: string;
}

const countryCache = new Map<string, CountryOption[]>();
export function countryOptions(locale = "en"): CountryOption[] {
  const cached = countryCache.get(locale);
  if (cached) return cached;
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([locale], { type: "region" });
  } catch {
    names = null;
  }
  const all = getCountries().map((code) => ({ code, name: names?.of(code) ?? code, dial: `+${getCountryCallingCode(code)}`, flag: flagOf(code) }));
  const near = NEAR_COUNTRIES.map((c) => all.find((x) => x.code === c)!).filter(Boolean);
  const rest = all.filter((x) => !NEAR_COUNTRIES.includes(x.code)).sort((a, b) => a.name.localeCompare(b.name));
  const list = [...near, ...rest];
  countryCache.set(locale, list);
  return list;
}

/**
 * The number field holds only what comes AFTER the country code ("788 123 456" for
 * +250): the code is shown in the country button and added when the number is sent.
 * Whatever the parent types or pastes -- "0788 123 456", "250788123456", "+250 788…" --
 * becomes those national digits; the trunk "0" is dropped where the country has one.
 */
export const dialOf = (country: CountryCode) => getCountryCallingCode(country);

/** A sample mobile number of the country (libphonenumber's own examples). */
const exampleOf = (country: CountryCode) => {
  try {
    return getExampleNumber(country, examples) ?? null;
  } catch {
    return null;
  }
};

/** How many digits follow the code for a mobile of this country (from the example). */
export function expectedDigits(country: CountryCode): number | null {
  return exampleOf(country)?.nationalNumber.length ?? null;
}

/** Where the country's own numbers keep a leading 0 (Côte d'Ivoire, Italy…), it is not a trunk prefix. */
const keepsZero = (country: CountryCode) => !!exampleOf(country)?.nationalNumber.startsWith("0");

/** The national digits only, from anything typed or pasted. */
export function nationalDigits(raw: string, country: CountryCode): string {
  const dial = dialOf(country);
  let d = String(raw ?? "").replace(/\D/g, "");
  const typedPlus = String(raw ?? "").trim().startsWith("+") || String(raw ?? "").trim().startsWith("00");
  if (String(raw ?? "").trim().startsWith("00")) d = d.slice(2);
  const want = expectedDigits(country);
  // "+250 788…" or "250788123456" pasted: drop the code.
  if (d.startsWith(dial) && (typedPlus || (want !== null && d.length >= dial.length + want))) d = d.slice(dial.length);
  if (!keepsZero(country)) d = d.replace(/^0+/, "");
  return d;
}

/** Digits the country never allows are cut off as they are typed. */
export function clampDigits(digits: string, country: CountryCode): string {
  let d = digits;
  while (d.length > 1 && validatePhoneNumberLength(`+${dialOf(country)}${d}`) === "TOO_LONG") d = d.slice(0, -1);
  return d;
}

/** "788123456" -> "788 123 456" (the country's international grouping, without the code). */
export function formatNational(digits: string, country: CountryCode): string {
  if (!digits) return "";
  const dial = dialOf(country);
  const out = new AsYouType().input(`+${dial}${digits}`);
  return out.replace(new RegExp(`^\\+${dial}\\s?`), "").trim() || digits;
}

/** Formats as the parent types: national digits only, grouped, never longer than the country allows. */
export const formatPhone = (raw: string, country: CountryCode) => formatNational(clampDigits(nationalDigits(raw, country), country), country);

/** "+250788123456" for the server. */
export const e164Of = (raw: string, country: CountryCode) => `+${dialOf(country)}${nationalDigits(raw, country)}`;

/**
 * A number typed with its own +code ("+254 712…") picks its country by itself; returns the
 * country it belongs to when that differs from the one chosen.
 */
export function countryFromNumber(raw: string, current: CountryCode): CountryCode | null {
  if (!raw.trim().startsWith("+")) return null;
  const t = new AsYouType();
  t.input(raw);
  const c = t.getCountry();
  return c && c !== current ? c : null;
}

/** First digits every valid mobile of the country starts with, from libphonenumber's own check: "7" for Rwanda. */
function mobileStarts(country: CountryCode, length: number): string[] {
  const out: string[] = [];
  for (let first = 1; first <= 9; first++) {
    for (let fill = 0; fill <= 9; fill++) {
      const probe = `${first}${String(fill).repeat(length - 1)}`;
      const p = parsePhoneNumberFromString(`+${dialOf(country)}${probe}`);
      if (p?.isValid() && p.country === country) {
        out.push(String(first));
        break;
      }
    }
  }
  return out;
}

export function checkPhone(raw: string, country: CountryCode, m: RuleText = RULES_EN, countryName: string = country): { error: string | null; e164: string | null } {
  if (!country) return { error: m.pickCountry, e164: null };
  // "+254 712…" typed while another country is picked.
  const typed = String(raw ?? "").trim();
  if (typed.startsWith("+") && !typed.replace(/\D/g, "").startsWith(dialOf(country))) {
    const other = parsePhoneNumberFromString(typed);
    return { error: other?.isValid() ? m.phoneOtherCountry : m.phoneInvalid(countryName), e164: null };
  }
  const d = nationalDigits(raw, country);
  if (!d) return { error: m.phoneNeeded, e164: null };
  const want = expectedDigits(country);
  const full = `+${dialOf(country)}${d}`;
  const p = parsePhoneNumberFromString(full);
  if (p?.isValid()) {
    if (p.country && p.country !== country) return { error: m.phoneOtherCountry, e164: null };
    return { error: null, e164: p.number };
  }
  const len = validatePhoneNumberLength(full);
  if (want && (len === "TOO_SHORT" || d.length < want)) return { error: m.phoneTooShort(countryName, want), e164: null };
  if (want && (len === "TOO_LONG" || d.length > want)) return { error: m.phoneTooLong(countryName, want), e164: null };
  if (want) {
    const starts = mobileStarts(country, want);
    if (starts.length && !starts.includes(d[0])) return { error: m.phoneStartsWith(countryName, starts.join(", ")), e164: null };
  }
  return { error: m.phoneInvalid(countryName), e164: null };
}

/** Is the number long enough to judge? (errors show while typing only from then on) */
export const phoneComplete = (raw: string, country: CountryCode) => {
  const want = expectedDigits(country);
  return want !== null && nationalDigits(raw, country).length >= want;
};

/** "+250 788 123 456" for the review step (the typed value when it doesn't parse). */
export function internationalPhone(raw: string, country: CountryCode): string {
  const p = parsePhoneNumberFromString(e164Of(raw, country));
  return p?.isValid() ? p.formatInternational() : raw;
}

/** A sample number after the code for the placeholder ("788 123 456" for Rwanda). */
export function phoneExample(country: CountryCode): string {
  const samples: Partial<Record<CountryCode, string>> = { RW: "788 123 456" };
  if (samples[country]) return samples[country]!;
  const ex = exampleOf(country);
  return ex ? formatNational(ex.nationalNumber, country) : "";
}

/**
 * Rwanda, unless the browser says it is set up for a neighbouring country. Most browsers in
 * the region report "en-US", so a far-away region is never trusted: the parent picks it.
 */
export function guessCountry(): CountryCode {
  try {
    for (const lang of navigator.languages ?? [navigator.language]) {
      const region = lang?.split("-")[1]?.toUpperCase() as CountryCode | undefined;
      if (region && NEAR_COUNTRIES.includes(region)) return region;
    }
  } catch {
    /* no navigator */
  }
  return "RW";
}

// ---------------------------------------------------------------------------
// Long text
// ---------------------------------------------------------------------------

export function looksLikeSpam(text: string): boolean {
  const links = (text.match(/https?:\/\/|www\./gi) || []).length;
  if (links > 2) return true;
  if (/(.)\1{14,}/u.test(text)) return true;
  const letters = (text.match(/\p{L}/gu) || []).length;
  return text.length >= 40 && letters / text.length < 0.4;
}

export function checkSubject(v: string, l: DeskLimits, m: RuleText = RULES_EN): string | null {
  const s = cleanLine(v);
  if (!s) return m.titleNeeded;
  if (s.length < l.subjectMin) return m.atLeast(l.subjectMin);
  if (s.length > l.subjectMax) return m.atMost(l.subjectMax);
  return null;
}

/** "What would help?" is optional: only checked when the parent wrote something. */
export function checkSolution(v: string, l: DeskLimits, m: RuleText = RULES_EN): string | null {
  const s = v.trim();
  if (!s) return null;
  const min = l.solutionMin ?? 5;
  const max = l.solutionMax ?? 5_000;
  if (s.length < min) return m.atLeast(min);
  if (s.length > max) return m.atMost(max);
  if (looksLikeSpam(s)) return m.ownWords;
  return null;
}

export function checkDescription(v: string, l: DeskLimits, m: RuleText = RULES_EN): string | null {
  const s = v.trim();
  if (!s) return m.describe;
  if (s.length < l.descriptionMin) return m.tellMore(l.descriptionMin);
  if (s.length > l.descriptionMax) return m.atMost(l.descriptionMax);
  if (looksLikeSpam(s)) return m.ownWords;
  return null;
}
