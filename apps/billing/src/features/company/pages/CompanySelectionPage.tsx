/**
 * CompanySelectionPage — post-login, full-screen company picker.
 *
 * Deliberately rendered OUTSIDE the app shell (no sidebar, no accounting
 * chrome): it is the first thing a user sees after signing in, and nothing
 * else is usable until a company is chosen.
 *
 * Flow is role-driven:
 *   super-admin      → Step 1: pick a parent company (can create/edit one)
 *                    → Step 2: pick a child company (can create/edit one) or
 *                      "all <parent> data" for the consolidated view
 *   admin            → parent is auto-advanced when there is exactly one,
 *                      otherwise still picks; children as above
 *   viewer / user /  → handled by App (auto-selected); this page then shows a
 *   illaka roles       "no company assigned" state
 *
 * Company profile captured here (all optional except the name):
 *   name, code, PAN, phone, email, address — plus, for parent companies,
 *   "can have sub-companies" and "non-profit organisation" / "include VAT".
 * The non-profit / VAT profile is stored on the parent company itself and read
 * per organisation when documents are saved — there is no global org setting.
 * A parent with sub-companies off is a single-company org: choosing it goes
 * straight into the app, and the server refuses children under it.
 *
 * The hierarchy is two levels deep (parent company → branches): a branch can
 * never own sub-companies, which the server also enforces.
 *
 * Creating / editing parent companies (and therefore the org profile) is
 * super-admin only for now; admins manage sub-companies of their parent.
 *
 * Data comes from TenantContext (`/tenants`), the same list every API query
 * is scoped by, so there is no second company model to drift.
 */

import { useEffect, useMemo, useState } from 'react'
import {
  Building2,
  MapPin,
  Plus,
  Loader2,
  ChevronRight,
  ArrowLeft,
  Check,
  LogOut,
  Pencil,
  ShieldCheck,
  HandCoins,
} from 'lucide-react'
import { useTenant, type TenantOption } from '../../../lib/tenant'
import { createCompany, updateCompany } from '../services/companyService'
import { useT } from '../../../lib/i18n'
import { authClient } from '../../../lib/auth'

export const SELECTION_STORAGE_KEY = 'billing.selectedCompany'

interface CompanySelectionPageProps {
  userEmail: string
  onSelected: (companyId: string, parentId: string | null) => void
}

function isParent(t: TenantOption): boolean {
  return t.type === 'central' || !t.parentId
}

function companyLabel(t: TenantOption): string {
  return t.name || t.slug || t.code || t.id
}

interface CompanyFormState {
  name: string
  code: string
  pan: string
  phone: string
  email: string
  address: string
  allowSubCompanies: boolean
  isNonProfit: boolean
  vatEnabled: boolean
}

const EMPTY_FORM: CompanyFormState = {
  name: '',
  code: '',
  pan: '',
  phone: '',
  email: '',
  address: '',
  allowSubCompanies: true,
  isNonProfit: false,
  vatEnabled: true,
}

type Editor = { mode: 'create-parent' | 'create-child' | 'edit'; tenant?: TenantOption }

export function CompanySelectionPage({ userEmail, onSelected }: CompanySelectionPageProps) {
  const t = useT()
  const { tenants, setTenantId, isSuperAdmin, isAdmin, isIllaka, isViewer, role } = useTenant()

  const [step, setStep] = useState<'parent' | 'child'>('parent')
  const [parentId, setParentId] = useState<string | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [form, setForm] = useState<CompanyFormState>(EMPTY_FORM)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // A child company cannot exist before its parent has a chart of accounts.
  // When the server says so, offer the only useful next step instead of a
  // dead end: open the parent (where the setup wizard lives).
  const [needsParentSetup, setNeedsParentSetup] = useState(false)

  const parents = useMemo(() => tenants.filter(isParent), [tenants])
  const children = useMemo(
    () => (parentId ? tenants.filter((c) => String(c.parentId) === String(parentId)) : []),
    [tenants, parentId],
  )
  const activeParent = useMemo(
    () => (parentId ? parents.find((p) => p.id === parentId) ?? null : null),
    [parents, parentId],
  )

  // Parent companies and their organisation profile are super-admin only for
  // now; admins manage the sub-companies of their own parent.
  const canCreateParent = isSuperAdmin
  const canCreateChild = isSuperAdmin || isAdmin
  const canEditParent = isSuperAdmin
  const canEditChild = isSuperAdmin || isAdmin
  const restricted = isIllaka || isViewer || (!isSuperAdmin && !isAdmin && role === 'user')

  // A parent that works on its own has no child list to show.
  const canHaveChildren = activeParent?.allowSubCompanies !== false

  // Admins skip step 1 when there is nothing to choose between.
  useEffect(() => {
    if (restricted || parentId || parents.length === 0) return
    if (parents.length === 1 && !isSuperAdmin) {
      const only = parents[0]!
      if (only.allowSubCompanies === false) return
      setParentId(only.id)
      setStep('child')
    }
  }, [parents, parentId, isSuperAdmin, restricted])

  const choose = (companyId: string, parent: string | null) => {
    try {
      localStorage.setItem(
        SELECTION_STORAGE_KEY,
        JSON.stringify({
          companyId,
          parentCompanyId: parent,
          userEmail,
          timestamp: Date.now(),
        }),
      )
    } catch {
      /* storage full — the in-memory selection still works */
    }
    setTenantId(companyId)
    onSelected(companyId, parent)
  }

  /** Enter a parent: single-company parents skip the child list entirely. */
  const openParent = (parent: TenantOption) => {
    if (parent.allowSubCompanies === false) {
      choose(parent.id, null)
      return
    }
    setParentId(parent.id)
    setStep('child')
  }

  const openCreate = (mode: 'parent' | 'child') => {
    setEditor({ mode: mode === 'parent' ? 'create-parent' : 'create-child' })
    setForm(EMPTY_FORM)
    setError('')
    setNeedsParentSetup(false)
  }

  const openEdit = (tenant: TenantOption) => {
    setEditor({ mode: 'edit', tenant })
    setForm({
      name: tenant.name || '',
      code: tenant.code || '',
      pan: tenant.pan || '',
      phone: tenant.contactInfo?.phone || '',
      email: tenant.contactInfo?.email || '',
      address: tenant.location?.address || '',
      allowSubCompanies: tenant.allowSubCompanies !== false,
      isNonProfit: tenant.isNonProfit === true,
      vatEnabled: tenant.vatEnabled !== false,
    })
    setError('')
    setNeedsParentSetup(false)
  }

  const isParentEditor = editor?.mode === 'create-parent' ||
    (editor?.mode === 'edit' && editor.tenant ? isParent(editor.tenant) : false)

  const contactInfo = () => {
    const phone = form.phone.trim()
    const email = form.email.trim()
    return phone || email ? { ...(phone ? { phone } : {}), ...(email ? { email } : {}) } : undefined
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editor) return
    if (!form.name.trim()) {
      setError(t('company.nameRequired', 'Company name is required'))
      return
    }
    setBusy(true)
    setError('')
    try {
      const payload = {
        name: form.name.trim(),
        code: (form.code.trim() || form.name.trim()).toUpperCase(),
        pan: form.pan.trim() || undefined,
        contactInfo: contactInfo(),
        location: form.address.trim() ? { address: form.address.trim() } : undefined,
        allowSubCompanies: form.allowSubCompanies,
        isNonProfit: form.isNonProfit,
        vatEnabled: form.isNonProfit ? form.vatEnabled : true,
      }

      let createdParentId: string | null = null
      let createdAllowsChildren = true

      if (editor.mode === 'edit' && editor.tenant) {
        const updated = await updateCompany(editor.tenant.id, payload)
        createdParentId = isParent(editor.tenant) ? editor.tenant.id : null
        createdAllowsChildren = updated.allowSubCompanies !== false
      } else {
        const created = await createCompany({
          ...payload,
          type: editor.mode === 'create-parent' ? 'central' : 'illaka',
          parentId: editor.mode === 'create-child' ? parentId : null,
          active: true,
        })
        if (editor.mode === 'create-parent') {
          createdParentId = created.id
          createdAllowsChildren = created.allowSubCompanies !== false
        }
      }

      // TenantProvider refetches /tenants on this event, so the change shows
      // up without a page reload.
      window.dispatchEvent(new Event('billing-settings-changed'))

      setEditor(null)
      setForm(EMPTY_FORM)

      if (editor.mode === 'create-parent' && createdParentId) {
        if (createdAllowsChildren) {
          setParentId(createdParentId)
          setStep('child')
        } else {
          // Single-company org: nothing left to choose.
          choose(createdParentId, null)
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : t('company.saveFailed', 'Could not save company')
      setError(message)
      setNeedsParentSetup(editor.mode === 'create-child' && /chart of accounts/i.test(message))
    } finally {
      setBusy(false)
    }
  }

  // ── Restricted roles ───────────────────────────────────────────────────
  if (restricted) {
    return (
      <Shell
        title={t('company.selectTitle', 'Select company')}
        subtitle={t('company.restrictedHint', 'Your company is assigned by an administrator.')}
      >
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-700 dark:bg-slate-800">
          <Building2 className="mx-auto mb-3 text-slate-400" size={32} />
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {tenants.length > 0
              ? t('company.restrictedLoading', 'Opening your company…')
              : t('company.noneAssigned', 'No company is assigned to your account yet. Contact an administrator.')}
          </p>
        </div>
      </Shell>
    )
  }

  const editorForm = (
    <CompanyForm
      title={
        editor?.mode === 'edit'
          ? t('company.editTitle', 'Edit company')
          : editor?.mode === 'create-parent'
            ? t('company.createParentTitle', 'Create parent company')
            : t('company.createChildTitle', 'Create sub-company')
      }
      busy={busy}
      form={form}
      setForm={setForm}
      onSubmit={submit}
      onCancel={() => { setEditor(null); setError('') }}
      submitLabel={editor?.mode === 'edit' ? t('common.update', 'Save changes') : t('common.create', 'Create')}
      showOrgProfile={isParentEditor}
      note={
        editor?.mode === 'create-child' && activeParent
          ? `${t('company.parent', 'Parent')}: ${companyLabel(activeParent)}`
          : undefined
      }
    />
  )

  // ── Step 1: parent companies ───────────────────────────────────────────
  if (step === 'parent') {
    return (
      <Shell
        title={t('company.pickParentTitle', 'Choose a parent company')}
        subtitle={t('company.pickParentSubtitle', 'Pick the organisation you want to work in.')}
        step={1}
        onSignOut={() => authClient.signOut()}
      >
        {error && <ErrorBanner message={error} />}

        {editor ? editorForm : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {parents.map((p) => (
                <CompanyCard
                  key={p.id}
                  title={companyLabel(p)}
                  code={p.code}
                  subtitle={
                    p.location?.address ||
                    p.location?.city ||
                    (p.allowSubCompanies === false
                      ? t('company.singleCompany', 'Single company — no sub-companies')
                      : t('company.parentCompany', 'Parent company'))
                  }
                  icon={<Building2 size={22} />}
                  tone="crimson"
                  onClick={() => openParent(p)}
                  onEdit={canEditParent ? () => openEdit(p) : undefined}
                  editLabel={t('company.edit', 'Edit')}
                  badges={
                    <>
                      {p.isNonProfit && (
                        <Badge>{t('company.nonProfit', 'Non-profit')}</Badge>
                      )}
                      {p.allowSubCompanies === false && (
                        <Badge>{t('company.noSubs', 'No sub-companies')}</Badge>
                      )}
                    </>
                  }
                />
              ))}

              {parents.length === 0 && (
                <div className="sm:col-span-2 rounded-2xl border border-dashed border-slate-300 bg-white/60 p-8 text-center dark:border-slate-600 dark:bg-slate-800/40">
                  <Building2 className="mx-auto mb-3 text-slate-300" size={32} />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                    {t('company.noParents', 'No parent companies yet')}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {canCreateParent
                      ? t('company.noParentsHint', 'Create the first parent company to get started.')
                      : t('company.noParentsAdminHint', 'Ask a super-admin to create the first parent company.')}
                  </p>
                </div>
              )}
            </div>

            {canCreateParent && (
              <button
                type="button"
                onClick={() => openCreate('parent')}
                className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-crimson-200 bg-crimson-50 px-4 py-3 text-sm font-medium text-crimson-700 transition hover:bg-crimson-100 dark:border-crimson-800 dark:bg-crimson-900/20 dark:text-crimson-300 dark:hover:bg-crimson-900/40"
              >
                <Plus size={18} />
                {t('company.createParent', 'Add parent company')}
              </button>
            )}
          </>
        )}
      </Shell>
    )
  }

  // ── Step 2: child companies of the chosen parent ───────────────────────
  return (
    <Shell
      title={t('company.pickChildTitle', 'Choose a company')}
      subtitle={activeParent ? companyLabel(activeParent) : ''}
      step={2}
      onBack={() => { setStep('parent'); setParentId(null); setEditor(null); setError('') }}
      onSignOut={() => authClient.signOut()}
    >
      {error && <ErrorBanner message={error} />}

      {needsParentSetup && activeParent && (
        <button
          type="button"
          onClick={() => choose(activeParent.id, null)}
          className="mb-4 inline-flex items-center gap-2 rounded-xl bg-crimson-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-crimson-700"
        >
          {t('company.openParentFirst', 'Open {{name}} and finish setup').replace('{{name}}', companyLabel(activeParent))}
          <ChevronRight size={16} />
        </button>
      )}

      {editor ? editorForm : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {/* Consolidated view at the parent level */}
            {activeParent && (
              <CompanyCard
                title={t('company.allParentData', 'All {{name}} data').replace('{{name}}', companyLabel(activeParent))}
                subtitle={
                  // A parent that works with sub-companies needs at least one
                  // before the accounting screens can be opened.
                  canHaveChildren && children.length === 0
                    ? t('company.subCompanyRequired', 'Create a sub-company first to continue')
                    : t('company.consolidated', 'Consolidated view across every company and branch')
                }
                icon={<Building2 size={22} />}
                tone="slate"
                onClick={() => choose(activeParent.id, null)}
                disabled={canHaveChildren && children.length === 0}
                endIcon={<Check size={18} className="mt-1 shrink-0 text-transparent group-hover:text-crimson-500" />}
              />
            )}

            {children.map((c) => (
              <CompanyCard
                key={c.id}
                title={companyLabel(c)}
                code={c.code}
                subtitle={c.location?.address || c.location?.city || t('company.childCompany', 'Sub-company')}
                icon={<MapPin size={22} />}
                tone="emerald"
                onClick={() => choose(c.id, parentId)}
                onEdit={canEditChild ? () => openEdit(c) : undefined}
                editLabel={t('company.edit', 'Edit')}
              />
            ))}

            {children.length === 0 && (
              <div className="sm:col-span-2 rounded-2xl border border-dashed border-slate-300 bg-white/60 p-8 text-center dark:border-slate-600 dark:bg-slate-800/40">
                <MapPin className="mx-auto mb-3 text-slate-300" size={32} />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  {canHaveChildren
                    ? t('company.noChildren', 'No sub-companies yet')
                    : t('company.singleCompanyHint', 'This company works on its own — use the view above.')}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {canHaveChildren
                    ? t(
                        'company.noChildrenHintAll',
                        'Add at least one sub-company to continue — the consolidated view opens once a sub-company exists.',
                      )
                    : t('company.singleCompany', 'Single company — no sub-companies')}
                </p>
              </div>
            )}
          </div>

          {canCreateChild && canHaveChildren && (
            <button
              type="button"
              onClick={() => openCreate('child')}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-crimson-200 bg-crimson-50 px-4 py-3 text-sm font-medium text-crimson-700 transition hover:bg-crimson-100 dark:border-crimson-800 dark:bg-crimson-900/20 dark:text-crimson-300 dark:hover:bg-crimson-900/40"
            >
              <Plus size={18} />
              {t('company.addChild', 'Add sub-company')}
            </button>
          )}
        </>
      )}
    </Shell>
  )
}

/* ── Cards ────────────────────────────────────────────────────────────── */

const TONES: Record<string, string> = {
  crimson: 'bg-crimson-50 text-crimson-600 dark:bg-crimson-900/30 dark:text-crimson-400',
  emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400',
  slate: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300',
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-700 dark:text-slate-300">
      {children}
    </span>
  )
}

function CompanyCard({
  title,
  subtitle,
  code,
  icon,
  tone,
  onClick,
  onEdit,
  editLabel,
  endIcon,
  badges,
  disabled = false,
}: {
  title: string
  subtitle?: string
  code?: string
  icon: React.ReactNode
  tone: keyof typeof TONES
  onClick: () => void
  onEdit?: () => void
  editLabel?: string
  endIcon?: React.ReactNode
  badges?: React.ReactNode
  disabled?: boolean
}) {
  return (
    // Wrapper so the edit button is a sibling of the card button, never a
    // nested button (invalid HTML, and it swallows the card click).
    <div className="relative">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-disabled={disabled}
        className={`group flex h-full w-full items-start gap-3 rounded-2xl border p-5 pr-14 text-left shadow-sm transition ${
          disabled
            ? 'cursor-not-allowed border-dashed border-slate-300 bg-slate-50/70 opacity-70 dark:border-slate-600 dark:bg-slate-800/40'
            : 'border-slate-200 bg-white hover:border-crimson-300 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-crimson-500 dark:border-slate-700 dark:bg-slate-800'
        }`}
      >
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${TONES[tone]}`}>
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate font-semibold text-slate-900 dark:text-white">{title}</span>
            {code && (
              <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:bg-slate-700 dark:text-slate-300">
                {code}
              </span>
            )}
            {badges}
          </span>
          {subtitle && (
            <span className="mt-1 block truncate text-xs text-slate-500 dark:text-slate-400">{subtitle}</span>
          )}
        </span>
        <span className="shrink-0">
          {endIcon ?? <ChevronRight size={18} className="mt-1 shrink-0 text-slate-300 group-hover:text-crimson-500" />}
        </span>
      </button>

      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          aria-label={editLabel}
          title={editLabel}
          className="absolute right-3 top-3 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-crimson-600 dark:hover:bg-slate-700 dark:hover:text-crimson-400"
        >
          <Pencil size={15} />
        </button>
      )}
    </div>
  )
}

/* ── Layout (standalone — no sidebar, no app chrome) ──────────────────── */

function Shell({
  title,
  subtitle,
  step,
  onBack,
  onSignOut,
  children,
}: {
  title: string
  subtitle?: string
  step?: 1 | 2
  onBack?: () => void
  onSignOut?: () => void
  children: React.ReactNode
}) {
  const t = useT()
  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-slate-100 dark:from-slate-950 dark:to-slate-900">
      <header className="border-b border-slate-200 bg-white/80 backdrop-blur dark:border-slate-800 dark:bg-slate-900/80">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-200">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-crimson-600 text-white">
              <Building2 size={16} />
            </span>
            {t('login.appName', 'Syasyah Samaj Billing')}
          </div>
          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            >
              <LogOut size={14} />
              {t('login.signOut', 'Sign out')}
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 py-10">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
          >
            <ArrowLeft size={16} />
            {t('common.back', 'Back')}
          </button>
        )}

        {step && (
          <div className="mb-6 flex items-center gap-3 text-xs font-medium text-slate-400">
            <span className={step === 1 ? 'text-crimson-600' : ''}>
              {t('company.step1', '1. Parent company')}
            </span>
            <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
            <span className={step === 2 ? 'text-crimson-600' : ''}>
              {t('company.step2', '2. Company')}
            </span>
          </div>
        )}

        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}

        <div className="mt-6">{children}</div>
      </main>
    </div>
  )
}

function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-900/20 dark:text-red-300">
      {message}
    </div>
  )
}

/* ── Create / edit form ───────────────────────────────────────────────── */

const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-crimson-500 focus:ring-1 focus:ring-crimson-500 dark:border-slate-600 dark:bg-slate-700 dark:text-white'

function Toggle({
  label,
  hint,
  checked,
  onChange,
  icon,
}: {
  label: string
  hint?: string
  checked: boolean
  onChange: (v: boolean) => void
  icon?: React.ReactNode
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-700 dark:bg-slate-900/40">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition ${
          checked ? 'bg-crimson-600' : 'bg-slate-300 dark:bg-slate-600'
        }`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
            checked ? 'left-[18px]' : 'left-0.5'
          }`}
        />
      </button>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-medium text-slate-800 dark:text-slate-200">
          {icon}
          {label}
        </span>
        {hint && <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
      </span>
    </label>
  )
}

function CompanyForm({
  title,
  note,
  busy,
  form,
  setForm,
  onSubmit,
  onCancel,
  submitLabel,
  showOrgProfile,
}: {
  title: string
  note?: string
  busy: boolean
  form: CompanyFormState
  setForm: (f: CompanyFormState) => void
  onSubmit: (e: React.FormEvent) => void
  onCancel: () => void
  submitLabel: string
  showOrgProfile: boolean
}) {
  const t = useT()
  const set = <K extends keyof CompanyFormState>(key: K, value: CompanyFormState[K]) =>
    setForm({ ...form, [key]: value })

  return (
    <form
      onSubmit={onSubmit}
      className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-800"
    >
      <h2 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h2>
      {note && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{note}</p>}

      <div className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
              {t('company.name', 'Company name')} <span className="text-red-500">*</span>
            </span>
            <input
              autoFocus
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder={t('company.namePlaceholder', 'e.g. Syasyah Samaj Illaka')}
              className={inputClass}
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
              {t('company.code', 'Code')}
            </span>
            <input
              value={form.code}
              onChange={(e) => set('code', e.target.value)}
              placeholder={t('company.codePlaceholder', 'e.g. IL02')}
              className={`${inputClass} font-mono`}
            />
            <span className="mt-1 block text-xs text-slate-400">
              {t('company.codeHint', 'Optional — derived from the name when left blank.')}
            </span>
          </label>

          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
              {t('company.pan', 'PAN')}
            </span>
            <input
              value={form.pan}
              onChange={(e) => set('pan', e.target.value)}
              placeholder={t('company.panPlaceholder', 'e.g. 301234567')}
              className={`${inputClass} font-mono`}
            />
            <span className="mt-1 block text-xs text-slate-400">
              {t('company.optional', 'Optional')}
            </span>
          </label>

          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
              {t('company.phone', 'Phone')}
            </span>
            <input
              value={form.phone}
              onChange={(e) => set('phone', e.target.value)}
              placeholder="+977-98…"
              className={inputClass}
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
              {t('company.email', 'Email')}
            </span>
            <input
              type="email"
              value={form.email}
              onChange={(e) => set('email', e.target.value)}
              placeholder="info@example.org"
              className={inputClass}
            />
          </label>

          <label className="block sm:col-span-2">
            <span className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300">
              {t('company.address', 'Address')}
            </span>
            <input
              value={form.address}
              onChange={(e) => set('address', e.target.value)}
              placeholder={t('company.addressPlaceholder', 'Street, ward, municipality, district')}
              className={inputClass}
            />
            <span className="mt-1 block text-xs text-slate-400">
              {t('company.optional', 'Optional')}
            </span>
          </label>
        </div>

        {showOrgProfile && (
          <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-700">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t(
                'company.orgProfileHint',
                'These settings apply to this parent organisation only — its sub-companies inherit them.',
              )}
            </p>
            <Toggle
              label={t('company.allowSubs', 'Can have sub-companies')}
              hint={
                form.allowSubCompanies
                  ? t('company.allowSubsOn', 'Branches / illakas can be created under this company.')
                  : t('company.allowSubsOff', 'This company works alone — no sub-companies can be created.')
              }
              checked={form.allowSubCompanies}
              onChange={(v) => set('allowSubCompanies', v)}
              icon={<ShieldCheck size={14} className="text-slate-400" />}
            />

            <Toggle
              label={t('company.isNonProfit', 'Non-profit organisation')}
              hint={
                form.isNonProfit
                  ? t('company.nonProfitOn', 'VAT is only charged when the organisation is VAT-registered.')
                  : t('company.nonProfitOff', 'Profit-making organisation — VAT applies to invoices.')
              }
              checked={form.isNonProfit}
              onChange={(v) => set('isNonProfit', v)}
              icon={<HandCoins size={14} className="text-slate-400" />}
            />

            {form.isNonProfit && (
              <div className="ml-4 border-l-2 border-slate-200 pl-3 dark:border-slate-700">
                <Toggle
                  label={t('company.vatEnabled', 'Include VAT on invoices')}
                  hint={
                    form.vatEnabled
                      ? t('company.vatOn', 'VAT-registered: sales & purchase invoices carry VAT.')
                      : t('company.vatOff', 'Not VAT-registered: invoice VAT fields are excluded.')
                  }
                  checked={form.vatEnabled}
                  onChange={(v) => set('vatEnabled', v)}
                />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="mt-6 flex justify-end gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
        >
          {t('common.cancel', 'Cancel')}
        </button>
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg bg-crimson-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-crimson-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy && <Loader2 size={16} className="animate-spin" />}
          {busy ? t('common.saving', 'Saving…') : submitLabel}
        </button>
      </div>
    </form>
  )
}
