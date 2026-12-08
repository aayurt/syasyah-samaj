import { bsToAdString } from './nepaliDate'

/* ================================================================
 * Member application form validation (pure — no React, no network).
 *
 * Client-side validation is the only guard for the SPA's write path: the
 * outbox queues a create and resolves immediately (toast fires before the
 * server ever sees the row), so a malformed value is not rejected in the
 * form at all — it comes back later as a sync conflict. These helpers run
 * before the write is queued so the user gets the red field instead.
 *
 * Messages are plain strings (not i18n keys) so they can be rendered as-is;
 * the field names match the SPA's `FormState` in `pages/Members.tsx`.
 * ================================================================ */

/** Fields covered by {@link validateMemberApplication}. */
export type MemberApplicationField =
  | 'fullName'
  | 'email'
  | 'phoneNumber'
  | 'mobile'
  | 'citizenshipNo'
  | 'citizenshipIssuedDateBs'
  | 'appliedDateBs'

export type MemberApplicationErrors = Partial<Record<MemberApplicationField, string>>

/** The raw form values that participate in validation. */
export type MemberApplicationInput = Partial<Record<MemberApplicationField, string | null | undefined>>

export const MAX_EMAIL_LENGTH = 254
export const MAX_NAME_LENGTH = 120

/* ───────────────────────── email ───────────────────────── */

/**
 * Practical email shape: one `@`, a dotted domain, no whitespace, no
 * leading/trailing/consecutive dots, 2–24 letter TLD. Deliberately not RFC
 * 5322 — it rejects the typos users actually make without rejecting real
 * addresses such as `first.last+tag@example.co.uk`.
 */
const EMAIL_RE =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/

/** Trim + lower-case an address before storing it (mails are case-insensitive). */
export function normalizeEmail(value: string | null | undefined): string {
  return String(value ?? '').trim().toLowerCase()
}

/** `true` when the (already trimmed) string is a usable email address. */
export function isValidEmail(value: string): boolean {
  const email = normalizeEmail(value)
  if (!email || email.length > MAX_EMAIL_LENGTH) return false
  if (email.includes('..')) return false
  return EMAIL_RE.test(email)
}

/** Error message for an email field, or `null` when valid. */
export function emailError(value: string | null | undefined): string | null {
  const email = normalizeEmail(value)
  if (!email) return 'Email is required.'
  if (!isValidEmail(email)) return 'Enter a valid email address (e.g. ram@example.com).'
  return null
}

/* ───────────────────────── names ───────────────────────── */

/** Error message for the required full-name field, or `null` when valid. */
export function fullNameError(value: string | null | undefined): string | null {
  const name = String(value ?? '').trim()
  if (!name) return 'Name is required.'
  if (name.length < 2) return 'Name must be at least 2 characters.'
  if (name.length > MAX_NAME_LENGTH) return `Name must be ${MAX_NAME_LENGTH} characters or fewer.`
  if (!/\p{L}/u.test(name)) return 'Name must contain letters.'
  return null
}

/* ───────────────────────── phone ───────────────────────── */

/** Characters that may appear in a phone number besides digits and a leading `+`. */
const PHONE_SEPARATORS_RE = /[\s().-]/g
const PHONE_SHAPE_RE = /^\+?[0-9]+$/

/**
 * Lenient phone validation: optional leading `+`, separators and spaces
 * ignored, 7–15 digits once stripped (covers Nepali mobiles, landlines and
 * international numbers). Empty is valid because both phone fields are
 * optional.
 */
export function phoneError(value: string | null | undefined, label = 'Phone number'): string | null {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  if (/[^\d\s().+-]/.test(raw)) return `${label} can only contain digits, spaces and + - ( ).`
  const compact = raw.replace(PHONE_SEPARATORS_RE, '')
  if (!PHONE_SHAPE_RE.test(compact)) return `Enter a valid ${label.toLowerCase()} (e.g. 98XXXXXXXX).`
  const digits = compact.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) return `${label} must have 7–15 digits.`
  return null
}

/* ───────────────────────── BS dates ───────────────────────── */

const BS_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** Error message for an optional BS date (`YYYY-MM-DD`), or `null` when valid. */
export function bsDateError(value: string | null | undefined): string | null {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  if (!BS_DATE_RE.test(raw) || !bsToAdString(raw)) {
    return 'Enter a valid BS date in YYYY-MM-DD format (e.g. 2082-05-15).'
  }
  return null
}

/* ─────────────────── citizenship number ─────────────────── */

/** Error message for the optional citizenship number, or `null` when valid. */
export function citizenshipNoError(value: string | null | undefined): string | null {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  if (raw.length > 30) return 'Citizenship number is too long (max 30 characters).'
  if (!/^[\d/-]+$/.test(raw)) return 'Citizenship number can only contain digits, dashes and slashes.'
  if ((raw.match(/\d/g) ?? []).length < 5) return 'Citizenship number must contain at least 5 digits.'
  return null
}

/* ─────────────────── combined validation ─────────────────── */

/**
 * Validate the whole member application form. Returns a map of field →
 * message; an empty object means the form can be saved.
 */
export function validateMemberApplication(input: MemberApplicationInput): MemberApplicationErrors {
  const errors: MemberApplicationErrors = {}
  const fullName = fullNameError(input.fullName)
  const email = emailError(input.email)
  const phone = phoneError(input.phoneNumber)
  const mobile = phoneError(input.mobile, 'Mobile number')
  const citizenshipNo = citizenshipNoError(input.citizenshipNo)
  const issued = bsDateError(input.citizenshipIssuedDateBs)
  const applied = bsDateError(input.appliedDateBs)

  if (fullName) errors.fullName = fullName
  if (email) errors.email = email
  if (phone) errors.phoneNumber = phone
  if (mobile) errors.mobile = mobile
  if (citizenshipNo) errors.citizenshipNo = citizenshipNo
  if (issued) errors.citizenshipIssuedDateBs = issued
  if (applied) errors.appliedDateBs = applied
  return errors
}
