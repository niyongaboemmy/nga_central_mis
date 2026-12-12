/**
 * The public form's rules, as the parent types. The same rules as the server
 * (backend/src/services/parentDesk/validate.ts), which stays the authority: keep both in step.
 *
 * Phones: the parent picks a country and the number must be a valid MOBILE number for it
 * (libphonenumber "mobile" metadata), because replies also go by SMS (owner decision D2).
 */
import { AsYouType, getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/mobile";
import type { DeskLimits } from "../../../api/parentDesk";

export const DEFAULT_LIMITS: DeskLimits = {
  nameMin: 3,
  nameMax: 120,
  subjectMin: 5,
  subjectMax: 120,
  descriptionMin: 20,
  descriptionMax: 2000,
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

export function checkName(v: string, min: number, max: number, twoWords: boolean): string | null {
  const s = cleanLine(v);
  if (!s) return twoWords ? "Your name is needed." : "Write the child's name.";
  if (s.length < min) return `At least ${min} characters.`;
  if (s.length > max) return `At most ${max} characters.`;
  if (!NAME_RE.test(s)) return "Letters only, with spaces, hyphens or apostrophes.";
  if (twoWords && s.split(" ").filter((w) => w.replace(/[.'’-]/g, "").length > 0).length < 2) return "Write the first and last name.";
  return null;
}

export function checkEmail(v: string): string | null {
  const e = cleanLine(v).toLowerCase();
  if (!e) return "Your e-mail is needed: the school replies there.";
  if (e.length > 190 || !EMAIL_RE.test(e)) return "This e-mail address doesn't look right.";
  if (DISPOSABLE.has(e.split("@")[1])) return "Please use an e-mail address you keep.";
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

let countryCache: CountryOption[] | null = null;
export function countryOptions(locale = "en"): CountryOption[] {
  if (countryCache) return countryCache;
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([locale], { type: "region" });
  } catch {
    names = null;
  }
  const all = getCountries().map((code) => ({ code, name: names?.of(code) ?? code, dial: `+${getCountryCallingCode(code)}`, flag: flagOf(code) }));
  const near = NEAR_COUNTRIES.map((c) => all.find((x) => x.code === c)!).filter(Boolean);
  const rest = all.filter((x) => !NEAR_COUNTRIES.includes(x.code)).sort((a, b) => a.name.localeCompare(b.name));
  countryCache = [...near, ...rest];
  return countryCache;
}

/** Formats as the parent types, in the country's own style ("0788 123 456"). */
export const formatPhone = (raw: string, country: CountryCode) => new AsYouType(country).input(raw);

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

export function checkPhone(raw: string, country: CountryCode): { error: string | null; e164: string | null } {
  if (!country) return { error: "Pick the phone's country.", e164: null };
  if (!raw.trim()) return { error: "Your phone number is needed.", e164: null };
  const p = parsePhoneNumberFromString(raw, country);
  if (!p || !p.isValid()) return { error: "This isn't a valid mobile number for the country you picked.", e164: null };
  if (p.country && p.country !== country) return { error: "This number belongs to another country. Pick that country.", e164: null };
  return { error: null, e164: p.number };
}

/** "+250 788 123 456" for the review step (the typed value when it doesn't parse). */
export function internationalPhone(raw: string, country: CountryCode): string {
  const p = parsePhoneNumberFromString(raw, country);
  return p?.isValid() ? p.formatInternational() : raw;
}

/** A sample local number for the placeholder ("0788 123 456" for Rwanda). */
export function phoneExample(country: CountryCode): string {
  const samples: Partial<Record<CountryCode, string>> = { RW: "0788 123 456", UG: "0772 123456", KE: "0712 345678", TZ: "0712 345 678", BI: "79 12 34 56", CD: "0991 234 567" };
  return samples[country] ?? "Mobile number";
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

export function checkSubject(v: string, l: DeskLimits): string | null {
  const s = cleanLine(v);
  if (!s) return "Give it a short title.";
  if (s.length < l.subjectMin) return `At least ${l.subjectMin} characters.`;
  if (s.length > l.subjectMax) return `At most ${l.subjectMax} characters.`;
  return null;
}

export function checkDescription(v: string, l: DeskLimits): string | null {
  const s = v.trim();
  if (!s) return "Describe what happened.";
  if (s.length < l.descriptionMin) return `Tell a little more: at least ${l.descriptionMin} characters.`;
  if (s.length > l.descriptionMax) return `At most ${l.descriptionMax} characters.`;
  if (looksLikeSpam(s)) return "Please describe the problem in your own words (no links).";
  return null;
}
