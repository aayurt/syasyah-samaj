import { isAdmin } from '@/access/admin'
import type { CollectionConfig } from 'payload'

/**
 * P2 org-wide membership categories (extended for fee management).
 *
 * A new illaka clones these when created; illakas can add their own types but
 * cannot edit the org-wide definitions. Fees set here apply org-wide unless a
 * `membership-fee-schedules` row overrides them for a specific company.
 *
 * Backwards compatibility: `name`, `fee` and `periodMonths` keep their old
 * meaning. `durationMonths` mirrors `periodMonths`, and `isLifetime` /
 * `validityRule` drive how `membershipPolicy.computeMembershipValidity`
 * computes the validity window. Existing rows without the new fields keep
 * working: the hooks normalise them to sensible defaults.
 */

export const MEMBERSHIP_CATEGORIES = [
  { label: 'General', value: 'general' },
  { label: 'Annual', value: 'annual' },
  { label: 'Institutional', value: 'institutional' },
  { label: 'Patron', value: 'patron' },
  { label: 'Honorary', value: 'honorary' },
  { label: 'Lifetime', value: 'lifetime' },
  { label: 'Student', value: 'student' },
  { label: 'Other', value: 'other' },
] as const

export const MEMBERSHIP_VALIDITY_RULES = [
  { label: 'Fixed months', value: 'fixed-months' },
  { label: 'Calendar year', value: 'calendar-year' },
  { label: 'Lifetime', value: 'lifetime' },
] as const

/** Derive a stable-ish code from the type name when one was not supplied. */
export function deriveMembershipTypeCode(name: string | null | undefined): string {
  const slug = String(name ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return slug || 'MEMBERSHIP'
}

export const MembershipTypes: CollectionConfig = {
  slug: 'membership-types',
  labels: { singular: 'Membership Type', plural: 'Membership Types' },
  admin: {
    useAsTitle: 'name',
    group: 'Billing',
    defaultColumns: ['name', 'code', 'category', 'fee', 'durationMonths', 'isLifetime', 'active'],
    hidden: ({ user }) => {
      if (!user) return true
      if (user.role === 'super-admin' || user.role === 'admin') return false
      return true
    },
  },
  access: {
    create: isAdmin,
    read: () => true, // publicly readable so the SPA can list types
    update: isAdmin,
    delete: isAdmin,
  },
  hooks: {
    beforeValidate: [
      // Keep the legacy `periodMonths`/`fee` fields and the new fields in
      // sync, and never persist an inconsistent lifetime definition.
      ({ data, operation }) => {
        if (!data) return data
        const d = data as Record<string, any>
        if (operation === 'create' || d.code == null || d.code === '') {
          if (d.code == null || d.code === '') d.code = deriveMembershipTypeCode(d.name)
        }
        if (typeof d.code === 'string') d.code = d.code.trim().toUpperCase()
        if (d.category == null) d.category = d.category ?? 'general'
        if (d.validityRule == null) d.validityRule = 'fixed-months'
        if (d.isLifetime === true || d.validityRule === 'lifetime') {
          d.isLifetime = true
          d.validityRule = 'lifetime'
        }
        const duration = Number(d.durationMonths ?? d.periodMonths)
        if (Number.isFinite(duration) && duration > 0) {
          d.durationMonths = Math.trunc(duration)
          d.periodMonths = Math.trunc(duration)
        } else if (d.isLifetime !== true) {
          d.durationMonths = 12
          d.periodMonths = 12
        }
        if (d.fee != null && Number.isFinite(Number(d.fee))) {
          d.fee = Math.max(0, Math.round(Number(d.fee) * 100) / 100)
        }
        return data
      },
    ],
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
      unique: true,
    },
    {
      name: 'code',
      type: 'text',
      index: true,
      admin: {
        description:
          'Short code used on receipts and reports (e.g. GEN, LIFE, INST). Defaults to a slug of the name.',
      },
    },
    {
      name: 'category',
      type: 'select',
      defaultValue: 'general',
      options: [...MEMBERSHIP_CATEGORIES],
      admin: { description: 'Category group used by reports and fee schedules.' },
    },
    {
      name: 'fee',
      type: 'number',
      required: true,
      min: 0,
      admin: { description: 'Default fee in NPR (used when no fee schedule is configured).' },
    },
    {
      name: 'periodMonths',
      type: 'number',
      defaultValue: 12,
      min: 1,
      admin: { description: 'Membership period in months (default 12 = annual)' },
    },
    {
      name: 'durationMonths',
      type: 'number',
      min: 1,
      admin: {
        description: 'Membership duration in months. Mirrors periodMonths; used by fee schedules.',
      },
    },
    {
      name: 'isLifetime',
      type: 'checkbox',
      defaultValue: false,
      admin: { description: 'Lifetime memberships never expire (validTo is empty).' },
    },
    {
      name: 'orgWide',
      type: 'checkbox',
      defaultValue: false,
      admin: { description: 'Definition is maintained centrally and shared by all illakas.' },
    },
    {
      name: 'validityRule',
      type: 'select',
      defaultValue: 'fixed-months',
      options: [...MEMBERSHIP_VALIDITY_RULES],
      admin: {
        description:
          'fixed-months = durationMonths from the start date; calendar-year = through 31 December; lifetime = never expires.',
      },
    },
    {
      name: 'description',
      type: 'textarea',
    },
    {
      name: 'active',
      type: 'checkbox',
      defaultValue: true,
    },
  ],
}
