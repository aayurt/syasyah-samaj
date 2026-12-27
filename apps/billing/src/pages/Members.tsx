import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LiquidButton } from '../components/ui/LiquidButton'
import { CreditCard, Download, Edit3, FileText, Image, MoreVertical, Plus, Printer, Sparkles, Table2, Trash2, Upload } from 'lucide-react'
import { api, useSyncState, fmt } from '../lib/api'
import { API_BASE } from '../lib/base'
import SearchSelect from '../components/SearchSelect'
import { downloadCsv } from '../lib/csv'
import { useSearchParams } from 'react-router-dom'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useOptionalCompanyConfiguration } from '../lib/companyConfiguration'
import { pushToast } from '../lib/toast'
import SortableTh from '../components/SortableTh'
import { TableSkeleton } from '../components/Skeleton'
import DataStatus from '../components/DataStatus'
import { RowSyncPill, useRowSyncStates } from '../components/RowSyncPill'
import { useT, useLang } from '../lib/i18n'
import { type SortState, useSortSearch } from '../lib/useSortSearch'
import { usePagination } from '../lib/usePagination'
import SearchBox from '../components/SearchBox'
import { Pagination } from '../components/ui/Pagination'
import { DISTRICTS } from '../lib/districts'
import {
  normalizeEmail,
  validateMemberApplication,
  type MemberApplicationErrors,
  type MemberApplicationField,
} from '../lib/memberValidation'
import MemberViewModal from '../components/MemberViewModal'
import { MEMBER_FORM_LABELS } from '../lib/memberFormLabels'
import { parseImportFile } from '../lib/importExport'
import ImportPreviewModal from '../components/ImportPreviewModal'
import AIImportEntitiesModal from '../components/AIImportEntitiesModal'
import PageGuide from '../components/PageGuide'

/* ─────────────────────────────────────────────────────────────
   Types
   ───────────────────────────────────────────────────────────── */

type Member = {
  id: number
  fullName: string
  email: string
  memberId?: string | null
  memberCode?: string | null
  membershipStatus?: string | null
  membershipType?: { id: number; name: string; fee: number } | null
  paymentStatus?: string
  renewalDate?: string | null
  lastReceipt?: { id: number; number: string } | null
  tenant?: { id: number; name: string; code?: string } | null
  updatedAt?: string
  profileImage?: { id: number; url: string } | number | null
  phoneNumber?: string
  idCardDetails?: { bloodGroup?: string; emergencyContact?: string }
  application?: {
    citizenshipNo?: string
    citizenshipIssuedDateBs?: string
    citizenshipDistrict?: string
    addressPermanent?: string
    addressTemporary?: string
    mobile?: string
    specialQualification?: string
    occupation?: string
    officeName?: string
    fatherName?: string
    grandfatherName?: string
    fatherInLawName?: string
    spouseName?: string
    sonName?: string
    daughterName?: string
    appliedDateBs?: string
  }
}

type ViewMode = 'table' | 'application'

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']

/* ─────────────────────────────────────────────────────────────
   Application Form state
   ───────────────────────────────────────────────────────────── */

const blankForm = {
  fullName: '',
  email: '',
  phoneNumber: '',
  memberId: '',
  memberCode: '',
  membershipTypeId: '',
  bloodGroup: '',
  citizenshipNo: '',
  citizenshipIssuedDateBs: '',
  citizenshipDistrict: '',
  addressPermanent: '',
  addressTemporary: '',
  mobile: '',
  specialQualification: '',
  occupation: '',
  officeName: '',
  grandfatherName: '',
  fatherName: '',
  fatherInLawName: '',
  spouseName: '',
  sonName: '',
  daughterName: '',
  appliedDateBs: '',
  profileImageId: null as number | null,
  profileImageUrl: '',
}

type FormState = typeof blankForm

function toFormState(m: Member): FormState {
  const img = m.profileImage
  const imgUrl = img && typeof img === 'object' && 'url' in img ? (img as { url: string }).url : ''
  const imgId = img && typeof img === 'object' && 'id' in img ? (img as { id: number }).id : typeof img === 'number' ? img : null
  return {
    fullName: m.fullName || '',
    email: m.email || '',
    phoneNumber: (m as Record<string, unknown>).phoneNumber as string || '',
    memberId: ((m as Record<string, unknown>).memberId as string) || '',
    memberCode: ((m as Record<string, unknown>).memberCode as string) || '',
    membershipTypeId: m.membershipType ? String(m.membershipType.id) : '',
    bloodGroup: m.idCardDetails?.bloodGroup || '',
    citizenshipNo: m.application?.citizenshipNo || '',
    citizenshipIssuedDateBs: m.application?.citizenshipIssuedDateBs || '',
    citizenshipDistrict: m.application?.citizenshipDistrict || '',
    addressPermanent: m.application?.addressPermanent || '',
    addressTemporary: m.application?.addressTemporary || '',
    mobile: m.application?.mobile || '',
    specialQualification: m.application?.specialQualification || '',
    occupation: m.application?.occupation || '',
    officeName: m.application?.officeName || '',
    grandfatherName: m.application?.grandfatherName || '',
    fatherName: m.application?.fatherName || '',
    fatherInLawName: m.application?.fatherInLawName || '',
    spouseName: m.application?.spouseName || '',
    sonName: m.application?.sonName || '',
    daughterName: m.application?.daughterName || '',
    appliedDateBs: m.application?.appliedDateBs || '',
    profileImageId: imgId,
    profileImageUrl: imgUrl,
  }
}

/* ─────────────────────────────────────────────────────────────
   Shared form-field helpers
   ───────────────────────────────────────────────────────────── */

function FieldLabel({ label, sublabel }: { label: string; sublabel?: string }) {
  return (
    <label className="mb-1 block text-xs font-medium text-slate-600">
      {label}
      {sublabel && <span className="ml-1 text-slate-400 font-normal">({sublabel})</span>}
    </label>
  )
}

function FieldError({ message }: { message?: string | null }) {
  if (!message) return null
  return <p className="mt-1 text-xs text-red-600">{message}</p>
}

function TextInput({
  value, onChange, onBlur, placeholder, disabled, error, className = '',
}: {
  value: string
  onChange: (v: string) => void
  onBlur?: () => void
  placeholder?: string
  disabled?: boolean
  /** Validation message; when set the field renders red and rejects focus styles. */
  error?: string | null
  className?: string
}) {
  return (
    <>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        disabled={disabled}
        data-invalid={error ? 'true' : undefined}
        aria-invalid={error ? true : undefined}
        className={`h-[38px] w-full rounded border px-3 text-sm outline-none focus:border-crimson-500 disabled:bg-slate-50 ${
          error ? 'border-red-400 bg-red-50 focus:border-red-500' : 'border-slate-300'
        } ${className}`}
      />
      <FieldError message={error} />
    </>
  )
}

function TextArea({
  value, onChange, placeholder, rows = 2, error,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  rows?: number
  error?: string | null
}) {
  return (
    <>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        data-invalid={error ? 'true' : undefined}
        aria-invalid={error ? true : undefined}
        className={`w-full rounded border px-3 py-2 text-sm outline-none focus:border-crimson-500 resize-y ${
          error ? 'border-red-400 bg-red-50 focus:border-red-500' : 'border-slate-300'
        }`}
      />
      <FieldError message={error} />
    </>
  )
}

function Select({
  value, onChange, options, placeholder, error,
}: {
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
  placeholder?: string
  error?: string | null
}) {
  return (
    <>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        data-invalid={error ? 'true' : undefined}
        aria-invalid={error ? true : undefined}
        className={`h-[38px] w-full rounded border px-3 text-sm outline-none focus:border-crimson-500 bg-white ${
          error ? 'border-red-400 bg-red-50' : 'border-slate-300'
        }`}
      >
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      <FieldError message={error} />
    </>
  )
}

/* ─────────────────────────────────────────────────────────────
   Section wrapper
   ───────────────────────────────────────────────────────────── */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <h3 className="border-b border-dashed border-slate-300 pb-1 text-sm font-semibold text-slate-700">
        {title}
      </h3>
      {children}
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────
   Photo Upload & Preview
   ───────────────────────────────────────────────────────────── */

function PhotoUpload({
  imageId, imageUrl, onUpload,
}: {
  imageId: number | null
  imageUrl: string
  onUpload: (id: number, url: string) => void
}) {
  const t = useT()
  const { lang } = useLang()
  const L = MEMBER_FORM_LABELS[lang]
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  // BUG-07: validate file type and size before upload, with a clear message.
  const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
  const MAX_BYTES = 2 * 1024 * 1024

  const handleFile = async (file: File) => {
    setUploadError('')
    if (!ALLOWED_TYPES.includes(file.type)) {
      setUploadError(t('members.photoTypeError', 'Use a JPG, PNG, WEBP or GIF image.'))
      return
    }
    if (file.size > MAX_BYTES) {
      setUploadError(t('members.photoSizeError', 'Photo must be 2 MB or smaller.'))
      return
    }
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('alt', t('members.photoAlt', 'Member photo'))
      // Use direct fetch — api() always sets Content-Type: application/json
      const res = await fetch(`${API_BASE}/api/media`, {
        method: 'POST',
        credentials: 'include',
        body: formData,
      })
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
      const data = (await res.json()) as { doc: { id: number; url: string } }
      onUpload(data.doc.id, data.doc.url)
      pushToast('success', t('members.photoUploaded', 'Photo uploaded'))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setUploadError(msg)
      pushToast('error', t('members.uploadFailed', 'Upload failed'), msg)
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="flex flex-col items-center gap-2">
      {/* Photo frame */}
      <div
        className="flex h-[150px] w-[120px] cursor-pointer items-center justify-center rounded border-2 border-dashed border-slate-400 bg-slate-50 overflow-hidden"
        onClick={() => inputRef.current?.click()}
        title={t('members.clickToUploadPhoto', 'Click to upload photo')}
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={t('members.photoAlt', 'Member photo')}
            className="h-full w-full object-cover"
          />
        ) : uploading ? (
          <span className="text-xs text-slate-400">{t('members.uploading', 'Uploading…')}</span>
        ) : (
          <div className="flex flex-col items-center gap-1 text-slate-400">
            <Image size={24} />
            <span className="text-xs">{L.photo}</span>
          </div>
        )}
      </div>
      <span className="text-[11px] font-medium text-slate-500">{L.photo}</span>
      {/* BUG-07: clear upload trigger, file-type/size hint and inline error. */}
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
        className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
      >
        <Upload size={12} />
        {uploading
          ? t('members.uploading', 'Uploading…')
          : imageUrl
            ? t('members.changePhoto', 'Change photo')
            : t('members.uploadPhoto', 'Upload photo')}
      </button>
      <span className="text-center text-[10px] text-slate-400">
        {t('members.photoHint', 'JPG, PNG, WEBP or GIF · max 2 MB')}
      </span>
      {uploadError && (
        <span role="alert" className="text-center text-[10px] font-medium text-red-600">{uploadError}</span>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) handleFile(f)
          e.target.value = ''
        }}
      />
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────
   Print CSS — scoped to this page
   ───────────────────────────────────────────────────────────── */

const PRINT_CSS = `
/* Hide everything on screen */
.print-sheet { display: none !important; }

/* Screen-only: hide in print */
@media print {
  .screen-only, nav, header, .app-sidebar, .app-header, [role="banner"], footer, .no-print,
  button, .pf-photo-label { display: none !important; }

  .print-sheet { display: block !important; }

  /* Reset page */
  @page { size: A4 portrait; margin: 15mm 12mm; }
  html, body { background: white !important; margin: 0 !important; padding: 0 !important; }

  /* A4 sheet */
  .print-sheet {
    width: 100% !important;
    max-width: none !important;
    margin: 0 !important;
    padding: 0 !important;
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    background: white !important;
    color: #000 !important;
    font-family: inherit !important;
    font-size: 11pt !important;
    line-height: 1.4 !important;
  }

  .pf-header {
    display: flex !important;
    align-items: flex-start !important;
    gap: 12px !important;
    border-bottom: 2px solid #000 !important;
    padding-bottom: 10px !important;
    margin-bottom: 12px !important;
  }
  .pf-logo { width: 48px !important; height: 48px !important; object-fit: contain !important; }
  .pf-org { flex: 1 !important; }
  .pf-org-name-ne { font-size: 14pt !important; font-weight: 700 !important; color: #000 !important; }
  .pf-org-name-en { font-size: 10pt !important; color: #333 !important; }
  .pf-org-phone { font-size: 9pt !important; color: #555 !important; }
  .pf-photo-box {
    width: 100px !important;
    height: 120px !important;
    border: 1px solid #000 !important;
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    justify-content: center !important;
    font-size: 9pt !important;
    color: #000 !important;
    flex-shrink: 0 !important;
    overflow: hidden !important;
  }
  .pf-photo-img { width: 100% !important; height: 100% !important; object-fit: cover !important; }

  .pf-title {
    text-align: center !important;
    font-size: 13pt !important;
    font-weight: 700 !important;
    color: #c00 !important;
    text-decoration: underline !important;
    text-underline-offset: 3px !important;
    text-decoration-thickness: 1.5px !important;
    margin-bottom: 14px !important;
  }

  .pf-section { margin-bottom: 10px !important; }
  .pf-section-title {
    font-size: 10pt !important;
    font-weight: 700 !important;
    border-bottom: 1px dotted #999 !important;
    padding-bottom: 2px !important;
    margin-bottom: 6px !important;
    color: #000 !important;
  }

  .pf-grid { display: grid !important; grid-template-columns: 1fr 1fr !important; gap: 4px 20px !important; }
  .pf-block { margin-bottom: 2px !important; }

  .pf-field { display: flex !important; align-items: baseline !important; gap: 4px !important; margin-bottom: 3px !important; }
  .pf-label { font-weight: 600 !important; white-space: nowrap !important; font-size: 10pt !important; color: #000 !important; }
  .pf-label::after { content: ' :' !important; }
  .pf-value {
    flex: 1 !important;
    border-bottom: 1px dotted #333 !important;
    min-height: 1.2em !important;
    padding-left: 2px !important;
    font-size: 10pt !important;
    color: #000 !important;
  }

  .pf-sig-block {
    display: flex !important;
    justify-content: space-between !important;
    margin-top: 20px !important;
    padding-top: 10px !important;
  }
  .pf-sig-item { width: 30% !important; }
  .pf-sig-line { border-bottom: 1px solid #000 !important; height: 30px !important; }
  .pf-sig-label { font-size: 9pt !important; color: #000 !important; margin-top: 2px !important; }

  .pf-footer {
    border: 1px solid #000 !important;
    padding: 8px !important;
    text-align: center !important;
    font-size: 9pt !important;
    color: #000 !important;
    margin-top: 14px !important;
  }
}
`

/* ─────────────────────────────────────────────────────────────
   PrintableForm — static paper replica for @media print
   ───────────────────────────────────────────────────────────── */

function PrintableForm({ data, photoUrl }: { data: FormState; photoUrl: string }) {
  const t = useT()
  const { lang } = useLang()
  const L = MEMBER_FORM_LABELS[lang]
  const fld = (label: string, value: string) => (
    <span className="pf-field">
      <span className="pf-label">{label}</span>
      <span className="pf-value">{value || '\u00A0'}</span>
    </span>
  )

  return (
    <div className="print-sheet">
      {/* ── Org header ─────────────────────────────────── */}
      <div className="pf-header">
        <img src="/logo.png" alt={t('members.logoAlt', 'Logo')} className="pf-logo" />
        <div className="pf-org">
          <div className="pf-org-name-ne">स्यस्यः समाज, यल</div>
          <div className="pf-org-name-en">{t('members.orgNameLatin', 'Syasyah Samaj, Yala')}</div>
          <div className="pf-org-phone">Phone: 01-XXXXXXX</div>
        </div>
        {/* Photo box */}
        <div className="pf-photo-box">
          {photoUrl ? (
            <img src={photoUrl} alt={L.photo} className="pf-photo-img" />
          ) : null}
          <span className="pf-photo-label">{L.photo}</span>
        </div>
      </div>

      {/* ── Red title ─────────────────────────────────── */}
      <div className="pf-title">
        {L.title}
      </div>

      {/* ── Section A: Identity ──────────────────────── */}
      <div className="pf-section">
        <div className="pf-section-title">{L.identity}</div>
        <div className="pf-grid">
          {fld(L.fullName, data.fullName)}
          {fld(L.citizenshipNo, data.citizenshipNo)}
          {fld(L.citizenshipIssuedDate, data.citizenshipIssuedDateBs)}
          {fld(L.citizenshipDistrict, data.citizenshipDistrict)}
        </div>
      </div>

      {/* ── Section B: Address ──────────────────────── */}
      <div className="pf-section">
        <div className="pf-section-title">{L.address}</div>
        <div className="pf-block">
          {fld(L.permanentAddress, data.addressPermanent)}
        </div>
        <div className="pf-block">
          {fld(L.temporaryAddress, data.addressTemporary)}
        </div>
        <div className="pf-grid">
          {fld(L.email, data.email)}
          {fld(L.phone, data.phoneNumber)}
          {fld(L.mobile, data.mobile)}
        </div>
      </div>

      {/* ── Section C: Personal ──────────────────────── */}
      <div className="pf-section">
        <div className="pf-section-title">{L.personal}</div>
        <div className="pf-grid">
          {fld(L.bloodGroup, data.bloodGroup)}
          {fld(L.qualification, data.specialQualification)}
          {fld(L.occupation, data.occupation)}
          {fld(L.officeName, data.officeName)}
        </div>
      </div>

      {/* ── Section D: Family ────────────────────────── */}
      <div className="pf-section">
        <div className="pf-section-title">{L.family}</div>
        <div className="pf-grid">
          {fld(L.grandfather, data.grandfatherName)}
          {fld(L.father, data.fatherName)}
          {fld(L.fatherInLaw, data.fatherInLawName)}
          {fld(L.spouse, data.spouseName)}
          {fld(L.son, data.sonName)}
          {fld(L.daughter, data.daughterName)}
        </div>
      </div>

      {/* ── Section E: Membership ────────────────────── */}
      <div className="pf-section">
        <div className="pf-section-title">{L.membership}</div>
        <div className="pf-grid">
          {fld(L.membershipType, data.membershipTypeId)}
          {fld(L.appliedDate, data.appliedDateBs)}
        </div>
      </div>

      {/* ── Signature / Receipt / Date block ────────────── */}
      <div className="pf-sig-block">
        <div className="pf-sig-item">
          <div className="pf-sig-line" />
          <div className="pf-sig-label">{L.signature}</div>
        </div>
        <div className="pf-sig-item">
          <div className="pf-sig-line" />
          <div className="pf-sig-label">{L.receiptNo}</div>
        </div>
        <div className="pf-sig-item">
          <div className="pf-sig-line" />
          <div className="pf-sig-label">{L.date}</div>
        </div>
      </div>

      {/* ── Footer note ─────────────────────────────── */}
      <div className="pf-footer">
        {L.footer}
      </div>
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────
   Application Form Component
   ───────────────────────────────────────────────────────────── */

function ApplicationForm({
  members,
  membershipTypes,
  initialMemberId = null,
  onInitialMemberApplied,
  onSaved,
  onCancel,
}: {
  members: Member[]
  membershipTypes: { id: number; name: string; fee: number }[]
  /** Member to open in edit mode (e.g. from the table's Edit action). */
  initialMemberId?: number | null
  /** Called after `initialMemberId` has been loaded, so the parent can clear it. */
  onInitialMemberApplied?: () => void
  onSaved: () => void
  /** Goes back to the member list (used by Cancel). */
  onCancel?: () => void
}) {
  const t = useT()
  const { lang } = useLang()
  const L = MEMBER_FORM_LABELS[lang]
  const { tenantId } = useTenant()
  const { can } = useOptionalCompanyConfiguration()
  const [editingMemberId, setEditingMemberId] = useState<number | null>(null)
  const [form, setForm] = useState<FormState>({ ...blankForm })
  // BUG-06: remember the last saved/loaded state so Cancel can warn when dirty.
  const baselineRef = useRef(JSON.stringify({ ...blankForm }))
  const isDirty = JSON.stringify(form) !== baselineRef.current
  const [error, setError] = useState('')
  const [errors, setErrors] = useState<MemberApplicationErrors>({})
  const [saving, setSaving] = useState(false)
  const [searchMember, setSearchMember] = useState('')
  const [printPreview, setPrintPreview] = useState<'data' | 'blank' | null>(null)

  // Editing a field clears its stale message immediately, so the red border
  // does not linger until the next submit.
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    setError('')
    setErrors((prev) => {
      const field = key as MemberApplicationField
      if (!(field in prev)) return prev
      const next = { ...prev }
      delete next[field]
      return next
    })
  }

  // Validate one field when it loses focus (only that field's message shows).
  const checkField = (field: MemberApplicationField) => {
    const message = validateMemberApplication(form)[field]
    setErrors((prev) => {
      const next = { ...prev }
      if (message) next[field] = message
      else delete next[field]
      return next
    })
  }

  // Filter members for the edit-picker (name, email, member ID or contact)
  const filteredMembers = searchMember.trim()
    ? members.filter(
        (m) => {
          const q = searchMember.toLowerCase()
          const mid = ((m as Record<string, unknown>).memberId as string) || ''
          const phone = m.phoneNumber || m.application?.mobile || ''
          return (
            m.fullName.toLowerCase().includes(q) ||
            m.email.toLowerCase().includes(q) ||
            mid.toLowerCase().includes(q) ||
            phone.includes(q)
          )
        },
      )
    : []

  const loadMember = (m: Member) => {
    const next = toFormState(m)
    setEditingMemberId(m.id)
    setForm(next)
    baselineRef.current = JSON.stringify(next)
    setErrors({})
    setError('')
    setSearchMember('')
  }

  const startNew = () => {
    setEditingMemberId(null)
    setForm({ ...blankForm })
    baselineRef.current = JSON.stringify({ ...blankForm })
    setErrors({})
    setError('')
  }

  // BUG-06: discard unsaved edits (with confirm) and go back to the list.
  const handleCancel = () => {
    if (editingMemberId && isDirty) {
      if (!window.confirm(t('members.discardChanges', 'Discard unsaved changes?'))) return
    }
    startNew()
    onCancel?.()
  }

  // Opened from the table's "Edit" action: pre-load that member once the list
  // is available, then hand the request back so the parent can clear it.
  useEffect(() => {
    if (initialMemberId == null) return
    const m = members.find((x) => x.id === initialMemberId)
    if (!m) return
    const next = toFormState(m)
    setEditingMemberId(m.id)
    setForm(next)
    baselineRef.current = JSON.stringify(next)
    setSearchMember('')
    onInitialMemberApplied?.()
  }, [initialMemberId, members, onInitialMemberApplied])

  const focusFirstInvalid = () => {
    requestAnimationFrame(() => {
      const first = document.querySelector<HTMLElement>('[data-invalid="true"]')
      first?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      first?.focus?.()
    })
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    // Validate before queueing: the outbox resolves instantly (a success toast
    // fires before the server sees the row), so a malformed email would only
    // surface later as a sync conflict. Block it here instead.
    const validationErrors = validateMemberApplication(form)
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors)
      setError('Please fix the highlighted fields.')
      focusFirstInvalid()
      return
    }
    setErrors({})
    setSaving(true)
    try {
      const trimmed = (value: string) => value.trim() || undefined
      const body: Record<string, unknown> = {
        fullName: form.fullName.trim(),
        email: normalizeEmail(form.email),
        phoneNumber: trimmed(form.phoneNumber),
        membershipType: form.membershipTypeId ? Number(form.membershipTypeId) : null,
        profileImage: form.profileImageId || null,
        idCardDetails: {
          bloodGroup: form.bloodGroup || undefined,
        },
        application: {
          citizenshipNo: trimmed(form.citizenshipNo),
          citizenshipIssuedDateBs: trimmed(form.citizenshipIssuedDateBs),
          citizenshipDistrict: trimmed(form.citizenshipDistrict),
          addressPermanent: trimmed(form.addressPermanent),
          addressTemporary: trimmed(form.addressTemporary),
          mobile: trimmed(form.mobile),
          specialQualification: trimmed(form.specialQualification),
          occupation: trimmed(form.occupation),
          officeName: trimmed(form.officeName),
          grandfatherName: trimmed(form.grandfatherName),
          fatherName: trimmed(form.fatherName),
          fatherInLawName: trimmed(form.fatherInLawName),
          spouseName: trimmed(form.spouseName),
          sonName: trimmed(form.sonName),
          daughterName: trimmed(form.daughterName),
          appliedDateBs: trimmed(form.appliedDateBs),
        },
      }
      if (editingMemberId) {
        await api(`/members/${editingMemberId}`, { method: 'PATCH', body })
        pushToast('success', t('members.memberUpdated', 'Member updated'), form.fullName.trim())
      } else {
        // Tenant-scoped collections reject unscoped writes: `assignTenant`
        // on the server needs the owning company explicitly, it never falls
        // back to a default. Only on create — an update must keep the
        // member's existing company (moving a row between companies is a
        // migration, not an ordinary write).
        if (tenantId) body.tenant = tenantId
        await api('/members', { method: 'POST', body })
        pushToast('success', t('members.memberCreated', 'Member created'), form.fullName.trim())
      }
      setEditingMemberId(null)
      setForm({ ...blankForm })
      baselineRef.current = JSON.stringify({ ...blankForm })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('members.saveFailed', 'Failed to save member'))
    } finally {
      setSaving(false)
    }
  }

  const handlePrint = (mode: 'data' | 'blank') => {
    setPrintPreview(mode)
    requestAnimationFrame(() => {
      setTimeout(() => {
        window.print()
        setPrintPreview(null)
      }, 150)
    })
  }

  const printData = printPreview === 'blank' ? { ...blankForm } : form

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5">
      {/* ── Print CSS (injected) ───────────────────────── */}
      <style>{PRINT_CSS}</style>

      {/* ── Screen-only: org header ────────────────────── */}
      <div className="screen-only">
        <div className="mb-6 flex items-center gap-4 border-b-2 border-slate-300 pb-4">
          <img src="/logo.png" alt={t('members.logoAlt', 'Logo')} className="h-14 w-14 object-contain" />
          <div className="flex-1">
            <h2 className="text-lg font-bold text-slate-800">स्यस्यः समाज, यल</h2>
            <p className="text-sm text-slate-600">{t('members.orgNameLatin', 'Syasyah Samaj, Yala')}</p>
            <p className="text-xs text-slate-500">Phone: 01-XXXXXXX</p>
          </div>
          {/* Photo upload in top-right */}
          <PhotoUpload
            imageId={form.profileImageId}
            imageUrl={form.profileImageUrl}
            onUpload={(id, url) => { set('profileImageId', id); set('profileImageUrl', url) }}
          />
        </div>

        {/* ── Red title ─────────────────────────────────── */}
        <div className="mb-5 text-center">
          <h2 className="text-base font-bold text-red-700 underline decoration-red-600 decoration-2 underline-offset-4">
            {L.title}
          </h2>
        </div>

        {/* BUG-05: MEMBER ID and FORM NO are auto-generated and read-only here. */}
        <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <FieldLabel label={t('members.memberId', 'Member ID')} />
            <input
              readOnly
              value={form.memberId || form.memberCode || ''}
              placeholder={t('members.autoGenerated', 'Auto-generated on save')}
              className="w-full rounded border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-600"
            />
          </div>
          <div>
            <FieldLabel label={t('members.formNo', 'Form No')} />
            <input
              readOnly
              value={form.memberCode || ''}
              placeholder={t('members.autoGenerated', 'Auto-generated on save')}
              className="w-full rounded border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-600"
            />
          </div>
        </div>

        {/* ── Edit-existing picker ────────────────────────── */}
        <div className="mb-5 rounded border border-amber-200 bg-amber-50 p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex-1">
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {editingMemberId
                  ? t('members.editingExistingMember', 'Editing existing member')
                  : t('members.editExistingMemberOptional', 'Edit existing member (optional)')}
              </label>
              <input
                value={searchMember}
                onChange={(e) => setSearchMember(e.target.value)}
                placeholder={t('members.searchMemberToEdit', 'Search by name or email to edit…')}
                className="h-[34px] w-full rounded border border-slate-300 px-3 text-sm outline-none focus:border-crimson-500"
              />
            </div>
            {editingMemberId && (
              <button
                type="button"
                onClick={startNew}
                className="mt-5 rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
              >
                {t('members.newButton', 'New')}
              </button>
            )}
          </div>
          {filteredMembers.length > 0 && (
            <div className="mt-2 max-h-40 overflow-y-auto rounded border border-slate-200 bg-white">
              {filteredMembers.slice(0, 10).map((m) => {
                const mid = ((m as Record<string, unknown>).memberId as string) || ''
                const locality = (m.application?.addressPermanent || '').split(/[,\n]/)[0].trim()
                const contact = m.phoneNumber || m.application?.mobile || ''
                return (
                  <button
                    key={m.id}
                    onClick={() => loadMember(m)}
                    className="flex w-full flex-col gap-0.5 px-3 py-2 text-left text-sm hover:bg-slate-50"
                  >
                    <span className="flex w-full items-center gap-2">
                      {mid && (
                        <span className="shrink-0 rounded bg-crimson-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-crimson-700">{mid}</span>
                      )}
                      <span className="font-medium text-slate-800">{m.fullName}</span>
                      {m.membershipType && (
                        <span className="ml-auto shrink-0 text-xs text-slate-500">{m.membershipType.name}</span>
                      )}
                    </span>
                    {(contact || locality) && (
                      <span className="flex w-full flex-wrap items-center gap-1.5">
                        {contact && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">📞 {contact}</span>
                        )}
                        {locality && (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] text-blue-700">📍 {locality}</span>
                        )}
                        {m.email && (
                          <span className="truncate text-[11px] text-slate-400">{m.email}</span>
                        )}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* ── Error ─────────────────────────────────────── */}
        {error && (
          <p className="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        )}

        <form onSubmit={handleSave} className="space-y-6">
          {/* ── Section A: Identity ──────────────────────── */}
          <Section title={L.identity}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel label={L.fullName} />
                <TextInput
                  value={form.fullName}
                  onChange={(v) => set('fullName', v)}
                  onBlur={() => checkField('fullName')}
                  error={errors.fullName}
                  placeholder={t('members.placeholderFullName', 'e.g. Ram Bahadur Shrestha')}
                />
              </div>
              <div>
                <FieldLabel label={L.citizenshipNo} />
                <TextInput
                  value={form.citizenshipNo}
                  onChange={(v) => set('citizenshipNo', v)}
                  onBlur={() => checkField('citizenshipNo')}
                  error={errors.citizenshipNo}
                  placeholder="e.g. 12-34-56-78901"
                />
              </div>
              <div>
                <FieldLabel
                  label={t('members.citizenshipIssuedDate', 'Citizenship Issued Date (BS)')}
                  sublabel={t('members.dateFormatHint', 'YYYY-MM-DD')}
                />
                <TextInput
                  value={form.citizenshipIssuedDateBs}
                  onChange={(v) => set('citizenshipIssuedDateBs', v)}
                  onBlur={() => checkField('citizenshipIssuedDateBs')}
                  error={errors.citizenshipIssuedDateBs}
                  placeholder="2080-01-15"
                />
              </div>
              <div>
                <FieldLabel label={L.district} />
                <Select
                  value={form.citizenshipDistrict}
                  onChange={(v) => set('citizenshipDistrict', v)}
                  options={DISTRICTS.map((d) => ({ value: d.value, label: d.label }))}
                  placeholder={t('members.selectDistrict', '— Select district —')}
                />
              </div>
            </div>
          </Section>

          {/* ── Section B: Address & Contact ─────────────── */}
          <Section title={L.address}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <FieldLabel label={L.permanentAddress} />
                <TextArea value={form.addressPermanent} onChange={(v) => set('addressPermanent', v)} placeholder={t('members.addressPermanentPlaceholder', 'Ward, VDC/Municipality, District')} />
              </div>
              <div className="sm:col-span-2">
                <FieldLabel label={L.temporaryAddress} />
                <TextArea value={form.addressTemporary} onChange={(v) => set('addressTemporary', v)} placeholder={t('members.addressTemporaryPlaceholder', 'Current residence address')} />
              </div>
              <div>
                <FieldLabel label={L.email} />
                <TextInput
                  value={form.email}
                  onChange={(v) => set('email', v)}
                  onBlur={() => checkField('email')}
                  error={errors.email}
                  placeholder="e.g. ram@example.com"
                />
              </div>
              <div>
                <FieldLabel label={L.phone} />
                <TextInput
                  value={form.phoneNumber}
                  onChange={(v) => set('phoneNumber', v)}
                  onBlur={() => checkField('phoneNumber')}
                  error={errors.phoneNumber}
                  placeholder="e.g. 01-XXXXXXX"
                />
              </div>
              <div>
                <FieldLabel label={L.mobile} />
                <TextInput
                  value={form.mobile}
                  onChange={(v) => set('mobile', v)}
                  onBlur={() => checkField('mobile')}
                  error={errors.mobile}
                  placeholder="e.g. 98XXXXXXXX"
                />
              </div>
            </div>
          </Section>

          {/* ── Section C: Personal ──────────────────────── */}
          <Section title={L.personal}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel label={L.bloodGroup} />
                <Select
                  value={form.bloodGroup}
                  onChange={(v) => set('bloodGroup', v)}
                  options={BLOOD_GROUPS.map((g) => ({ value: g, label: g }))}
                  placeholder={t('members.selectPlaceholder', '— Select —')}
                />
              </div>
              <div>
                <FieldLabel label={L.qualification} />
                <TextInput value={form.specialQualification} onChange={(v) => set('specialQualification', v)} placeholder={t('members.placeholderQualification', 'e.g. MBA, PhD')} />
              </div>
              <div>
                <FieldLabel label={L.occupation} />
                <TextInput value={form.occupation} onChange={(v) => set('occupation', v)} placeholder={t('members.placeholderOccupation', 'e.g. Engineer')} />
              </div>
              <div>
                <FieldLabel label={L.officeName} />
                <TextInput value={form.officeName} onChange={(v) => set('officeName', v)} placeholder={t('members.placeholderOffice', 'e.g. Nepal Telecom')} />
              </div>
            </div>
          </Section>

          {/* ── Section D: Family ────────────────────────── */}
          <Section title={L.family}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel label={L.grandfather} />
                <TextInput value={form.grandfatherName} onChange={(v) => set('grandfatherName', v)} />
              </div>
              <div>
                <FieldLabel label={L.father} />
                <TextInput value={form.fatherName} onChange={(v) => set('fatherName', v)} />
              </div>
              <div>
                <FieldLabel label={L.fatherInLaw} />
                <TextInput value={form.fatherInLawName} onChange={(v) => set('fatherInLawName', v)} />
              </div>
              <div>
                <FieldLabel label={L.spouse} />
                <TextInput value={form.spouseName} onChange={(v) => set('spouseName', v)} />
              </div>
              <div>
                <FieldLabel label={L.son} />
                <TextInput value={form.sonName} onChange={(v) => set('sonName', v)} />
              </div>
              <div>
                <FieldLabel label={L.daughter} />
                <TextInput value={form.daughterName} onChange={(v) => set('daughterName', v)} />
              </div>
            </div>
          </Section>

          {/* ── Section E: Membership & Fee ──────────────── */}
          <Section title={L.membership}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel label={L.membershipType} />
                <SearchSelect
                  value={form.membershipTypeId}
                  onChange={(v) => set('membershipTypeId', v)}
                  placeholder={t('members.selectType', '— Select type —')}
                  options={membershipTypes.map((t) => ({
                    value: t.id,
                    label: t.name,
                    sublabel: fmt(t.fee),
                  }))}
                />
              </div>
              <div>
                <FieldLabel
                  label={t('members.applicationDate', 'Application Date (BS)')}
                  sublabel={t('members.dateFormatHint', 'YYYY-MM-DD')}
                />
                <TextInput
                  value={form.appliedDateBs}
                  onChange={(v) => set('appliedDateBs', v)}
                  onBlur={() => checkField('appliedDateBs')}
                  error={errors.appliedDateBs}
                  placeholder="2082-05-15"
                />
              </div>
            </div>
          </Section>

          {/* ── Footer note ─────────────────────────────── */}
          <div className="rounded border border-dashed border-slate-300 bg-slate-50 p-3 text-center text-xs text-slate-500">
            {L.footer}
          </div>

          {/* ── Save + Print ──────────────────────────── */}
          <div className="flex items-center gap-3 pt-2">
            <LiquidButton
              type="submit"
              disabled={saving || (editingMemberId ? !can('members', 'edit') : !can('members', 'create'))}
              variant="accent"
              size="md"
            >
              {saving
                ? t('common.saving', 'Saving…')
                : editingMemberId
                  ? t('members.updateMember', 'Update member')
                  : t('members.saveApplication', 'Save application')}
            </LiquidButton>
            {editingMemberId && (
              <LiquidButton
                type="button"
                variant="outline"
                size="md"
                onClick={handleCancel}
              >
                {t('common.cancel', 'Cancel')}
              </LiquidButton>
            )}
            {editingMemberId && (
              <LiquidButton
                type="button"
                variant="outline"
                size="md"
                onClick={() => handlePrint('data')}
              >
                <Printer size={14} /> {t('members.printForm', 'Print form')}
              </LiquidButton>
            )}
            <LiquidButton
              type="button"
              variant="outline"
              size="md"
              onClick={() => handlePrint('blank')}
            >
              <Printer size={14} /> {t('members.blankForm', 'Print blank form')}
            </LiquidButton>
            {editingMemberId && (
              <button
                type="button"
                onClick={startNew}
                className="text-sm text-slate-500 hover:text-slate-700"
              >
                {t('members.startNew', 'Start new')}
              </button>
            )}
          </div>
        </form>
      </div>

      {/* ── Print-only: paper replica ───────────────────── */}
      {printPreview && (
        <PrintableForm data={printData} photoUrl={printPreview === 'data' ? form.profileImageUrl : ''} />
      )}
    </div>
  )
}

/* ═══════════════════════════════════════════════════════════════
   Main Members Page
   ═══════════════════════════════════════════════════════════════ */

export default function Members() {
  const { cacheVersion } = useSyncState()
  const t = useT()
  const rowSync = useRowSyncStates('members')
  const { tenantId } = useTenant()
  const { can } = useOptionalCompanyConfiguration()
  const tenantQuery = useTenantQuery()
  const [members, setMembers] = useState<Member[]>([])
  const [loading, setLoading] = useState(false)
  const [paying, setPaying] = useState<number | null>(null)
  // BUG-14: store the button position so the menu renders in viewport coordinates
  // and is not clipped by the table's overflow-x-auto wrapper.
  const [openMenu, setOpenMenu] = useState<{ id: number; top: number; left: number } | null>(null)
  const [membershipTypes, setMembershipTypes] = useState<{ id: number; name: string; fee: number }[]>([])
  // Member the Application Form should open for editing (set by a row's Edit
  // action). The form applies it once and calls back to clear it.
  const [editRequestId, setEditRequestId] = useState<number | null>(null)
  const [viewMode, setViewMode] = useState<ViewMode>('table')
  const [viewingMember, setViewingMember] = useState<Member | null>(null)
  const [importData, setImportData] = useState<{ collection: string; docs: Record<string, unknown>[] } | null>(null)
  const [aiImportOpen, setAiImportOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const loadMembers = useCallback(() => {
    setLoading(true)
    api<{ docs: Member[] }>('/members', {
      query: { limit: 1000, depth: 1, sort: '-updatedAt', ...tenantQuery },
    })
      .then((res) => setMembers(res.docs || []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [tenantQuery])

  useEffect(() => {
    loadMembers()
    // cacheVersion bumps when the background sync applies pulled rows: a new
    // member created through the outbox lands in the cache after the flush,
    // and without this dep the table kept showing the pre-create list.
  }, [loadMembers, tenantId, cacheVersion])

  // Load membership types for the application form
  useEffect(() => {
    api<{ docs: { id: number; name: string; fee: number }[] }>('/membership-types', {
      query: { limit: 100, sort: 'name', ...tenantQuery },
    })
      .then((r) => setMembershipTypes(r.docs || []))
      .catch(() => {})
  }, [tenantQuery])

  const refreshMembers = useCallback(async () => {
    const refreshed = await api<{ docs: Member[] }>('/members', {
      query: { limit: 1000, depth: 1, sort: '-updatedAt', ...tenantQuery },
    })
    setMembers(refreshed.docs || [])
  }, [tenantQuery])

  // Editing reuses the Application Form so there is one form, not two: switch
  // to that view and let it pre-load the member.
  const startEdit = (m: Member) => {
    setOpenMenu(null)
    setViewingMember(null)
    setEditRequestId(m.id)
    setViewMode('application')
  }

  const [searchParams, setSearchParams] = useSearchParams()
  const urlSortKey = searchParams.get('sort') || 'updatedAt'
  const urlSortDir = (searchParams.get('dir') as 'asc' | 'desc') || 'desc'
  const urlQuery = searchParams.get('q') || ''

  const syncToUrl = useCallback((_q: string, s: SortState) => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev)
      if (_q) params.set('q', _q); else params.delete('q')
      if (s.key && s.key !== 'fullName') params.set('sort', s.key); else params.delete('sort')
      if (s.key && s.dir !== 'asc') params.set('dir', s.dir); else params.delete('dir')
      return params
    }, { replace: true })
  }, [setSearchParams])

  const { visible, setQuery, toggleSort, sort, query } = useSortSearch<Member>(members, {
    searchable: (m) => `${m.fullName || ''} ${m.email || ''} ${m.membershipType?.name || ''}`,
    valueOf: (m, key) => {
      switch (key) {
        case 'fullName': return m.fullName || ''
        case 'email': return m.email || ''
        case 'membershipType': return m.membershipType?.name || ''
        case 'paymentStatus': return m.paymentStatus || ''
        case 'renewalDate': return m.renewalDate || ''
        case 'updatedAt': return (m as Record<string, unknown>).updatedAt as string || ''
        default: return (m as unknown as Record<string, unknown>)[key] as string | number | undefined
      }
    },
    initialQuery: urlQuery,
    initialSort: { key: urlSortKey, dir: urlSortDir },
    onChange: syncToUrl,
  })
  const filtered = visible

  const { pageRows, state: pagState, actions: pagActions } = usePagination<Member>(filtered, { pageSize: 15 })

  const handleDelete = async (m: Member) => {
    setOpenMenu(null)
    if (
      !window.confirm(
        t('members.deleteConfirm', 'Delete member "{name}"? This cannot be undone.').replace(
          '{name}',
          m.fullName,
        ),
      )
    )
      return
    try {
      // Queued to the offline outbox — flushes on reconnect when offline.
      await api(`/members/${m.id}`, { method: 'DELETE' })
      pushToast('success', t('members.memberDeleted', 'Member deleted'), m.fullName)
      await refreshMembers()
    } catch (err) {
      pushToast(
        'error',
        t('members.deleteFailed', 'Delete failed'),
        err instanceof Error ? err.message : String(err),
      )
    }
  }

  const handlePayFee = async (member: Member) => {
    if (!member.membershipType) {
      pushToast(
        'error',
        t('members.noMembershipType', 'No membership type'),
        t('members.noMembershipTypeDetail', 'Assign a membership type before collecting payment.'),
      )
      return
    }
    setPaying(member.id)
    try {
      const res = await api<{ message: string; receiptNumber: string; amount: number; renewalDate: string }>(
        `/members/${member.id}/pay-fee`,
        { method: 'POST' },
      )
      pushToast(
        'success',
        t('members.feeCollected', 'Fee collected'),
        `${res.receiptNumber} — ${fmt(res.amount)} · ${t('members.renews', 'Renews')} ${res.renewalDate}`,
      )
      // Refresh the list from server
      await refreshMembers()
    } catch (err) {
      pushToast(
        'error',
        t('members.paymentFailed', 'Payment failed'),
        err instanceof Error ? err.message : String(err),
      )
    } finally {
      setPaying(null)
    }
  }

  return (
    <div className="space-y-4">
      {/* ── Header with segmented control ──────────────── */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold text-slate-800">{t('members.title', 'Members')}</h1>
          {/* Segmented control */}
          <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
            <button
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                viewMode === 'table'
                  ? 'bg-white text-slate-800 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <Table2 size={14} /> {t('members.table', 'Table')}
            </button>
            <button
              onClick={() => setViewMode('application')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                viewMode === 'application'
                  ? 'bg-white text-slate-800 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <FileText size={14} /> {t('members.applicationForm', 'Application Form')}
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {viewMode === 'table' && (
            <>
              {can('members', 'create') && (
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
                >
                  <Upload size={14} /> {t('import.button', 'Import')}
                </button>
              )}
              {can('members', 'create') && (
                <button
                  onClick={() => setAiImportOpen(true)}
                  title={t('members.aiImportHint', 'Generate a prompt, paste AI data, review and import')}
                  className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
                >
                  <Sparkles size={14} /> {t('common.aiImport', 'AI Import')}
                </button>
              )}
              {can('members', 'export') && (
                <button
                  onClick={() => downloadCsv('members.csv', [
                    t('common.name', 'Name'),
                    t('common.email', 'Email'),
                    t('members.membershipTypeColumn', 'Membership Type'),
                    t('members.paymentStatusColumn', 'Payment Status'),
                    t('members.renewalDateColumn', 'Renewal Date'),
                  ],
                    filtered.map((m) => [m.fullName, m.email, m.membershipType?.name || '', m.paymentStatus || '', m.renewalDate || '']))
                  }
                  disabled={filtered.length === 0}
                  className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  <Download size={14} /> CSV
                </button>
              )}
              {can('members', 'create') && (
                <button
                  onClick={() => setViewMode('application')}
                  className="flex items-center gap-1.5 rounded bg-crimson-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-crimson-700"
                >
                  <Plus size={14} /> {t('members.newMember', 'Add Member')}
                </button>
              )}
              <SearchBox value={query} onChange={setQuery} placeholder={t('members.title', 'Search members…')} />
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.csv"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  try {
                    const parsed = await parseImportFile<Record<string, unknown>>(file, 'members')
                    setImportData({ collection: parsed.collection, docs: parsed.docs })
                  } catch (err) {
                    pushToast(
                      'error',
                      t('coa.parseFailed', 'Parse failed'),
                      err instanceof Error ? err.message : String(err),
                    )
                  }
                  e.target.value = ''
                }}
              />
            </>
          )}
        </div>
      </div>

      <PageGuide
        storageKey="members-page"
        title={t('members.guideTitle', 'Community Members & Registration Guide')}
        description={t('members.guideDescription', 'Register and manage community members, membership categories, photo ID uploads, and validity periods. Members remain safely preserved across all data cleanup routines.')}
        tips={[
          t(
            'members.guideTip1',
            "Switch to 'Application Form' view to register a new member with photo upload.",
          ),
          t(
            'members.guideTip2',
            'Editing a member (row ⋮ → Edit Member, or View Details → Edit) opens that same Application Form pre-filled — there is no separate inline edit form.',
          ),
          t('members.guideTip3', 'Use the Table view to filter by membership tier (General, Permanent, Lifetime) or search by phone/name.'),
          t('members.guideTip4', 'Member records and ID cards are securely preserved even during tenant data resets.'),
        ]}
      />

      {/* ═══ APPLICATION FORM VIEW ══════════════════════════ */}
      {viewMode === 'application' && (
        <ApplicationForm
          members={members}
          membershipTypes={membershipTypes}
          initialMemberId={editRequestId}
          onInitialMemberApplied={() => setEditRequestId(null)}
          onSaved={refreshMembers}
          onCancel={() => setViewMode('table')}
        />
      )}

      {/* ═══ TABLE VIEW ═════════════════════════════════════ */}
      {viewMode === 'table' && (
        <>
          <DataStatus />
          {loading && members.length === 0 ? (
            <TableSkeleton rows={6} />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                  <tr>
                    <SortableTh label={t('common.name', 'Name')} sortKey="fullName" sort={sort} onSort={toggleSort} />
                    <th className="px-4 py-3 text-left">{t('members.memberId', 'Member ID')}</th>
                    <th className="px-4 py-3 text-left">{t('members.contact', 'Contact')}</th>
                    <SortableTh label={t('common.email', 'Email')} sortKey="email" sort={sort} onSort={toggleSort} />
                    <SortableTh label={t('common.type', 'Type')} sortKey="membershipType" sort={sort} onSort={toggleSort} />
                    <SortableTh label={t('members.renewal', 'Renewal')} sortKey="renewalDate" sort={sort} onSort={toggleSort} />
                    <SortableTh label={t('members.updated', 'Updated')} sortKey="updatedAt" sort={sort} onSort={toggleSort} />
                    <SortableTh label={t('common.status', 'Status')} sortKey="paymentStatus" sort={sort} onSort={toggleSort} />
                    <th className="px-4 py-3 text-right">{t('settings.actions', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pageRows.map((m) => {
                    const mid = ((m as Record<string, unknown>).memberId as string) || m.memberCode || ''
                    const locality = (m.application?.addressPermanent || '').split(/[,\n]/)[0].trim()
                    const contact = m.phoneNumber || m.application?.mobile || ''
                    return (
                      <tr key={m.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <div className="flex flex-col gap-0.5">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium text-slate-800">{m.fullName}</span>
                              <RowSyncPill state={rowSync(m.id)} collection="members" rowId={m.id} />
                            </span>
                            {locality && (
                              <span className="text-[11px] text-slate-400">📍 {locality}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {mid ? (
                            <span className="rounded bg-crimson-50 px-1.5 py-0.5 font-mono text-xs font-medium text-crimson-700">{mid}</span>
                          ) : '—'}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{contact || '—'}</td>
                        <td className="px-4 py-3 text-slate-600">{m.email}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {m.membershipType?.name || '—'}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{m.renewalDate || '—'}</td>
                      <td className="px-4 py-3 text-xs text-slate-400">
                        {(m as Record<string, unknown>).updatedAt ? new Date((m as Record<string, unknown>).updatedAt as string).toLocaleDateString() : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                            m.paymentStatus === 'paid'
                              ? 'bg-emerald-100 text-emerald-700'
                              : m.paymentStatus === 'overdue'
                                ? 'bg-red-100 text-red-700'
                                : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {t(
                            `members.status.${m.membershipStatus || 'inactive'}`,
                            m.membershipStatus || 'inactive',
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {can('members', 'edit') && m.paymentStatus !== 'paid' && m.membershipType && (
                            <button
                              onClick={() => handlePayFee(m)}
                              disabled={paying === m.id}
                              className="inline-flex items-center gap-1.5 rounded bg-crimson-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-crimson-700 disabled:opacity-50"
                            >
                              <CreditCard size={12} />
                              {paying === m.id ? t('msg.saving', 'Processing…') : t('members.payFee', 'Pay Fee')}
                            </button>
                          )}
                          <div className="relative">
                            <button
                              onClick={(e) => {
                                const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                                setOpenMenu(
                                  openMenu?.id === m.id
                                    ? null
                                    : { id: m.id, top: r.bottom + 4, left: Math.max(8, r.right - 176) },
                                )
                              }}
                              className="rounded border border-slate-200 p-1.5 text-slate-400 hover:bg-slate-50 hover:text-slate-600"
                              aria-label={t('settings.actions', 'Actions')}
                              aria-expanded={openMenu?.id === m.id}
                            >
                              <MoreVertical size={14} />
                            </button>
                            {openMenu?.id === m.id && (
                              <>
                                <div className="fixed inset-0 z-40" onClick={() => setOpenMenu(null)} />
                                <div
                                  className="fixed z-50 w-44 rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
                                  style={{ top: openMenu.top, left: openMenu.left }}
                                >
                                  <button
                                    onClick={() => { setOpenMenu(null); setViewingMember(m) }}
                                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-50"
                                  >
                                    <FileText size={12} /> {t('common.view', 'View Details')}
                                  </button>
                                  {can('members', 'edit') && (
                                    <button
                                      onClick={() => startEdit(m)}
                                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-50"
                                    >
                                      <Edit3 size={12} /> {t('common.edit', 'Edit Member')}
                                    </button>
                                  )}
                                  {can('members', 'delete') && (
                                    <button
                                      onClick={() => handleDelete(m)}
                                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-red-600 hover:bg-red-50"
                                    >
                                      <Trash2 size={12} /> {t('common.delete', 'Delete Member')}
                                    </button>
                                  )}
                                  {m.lastReceipt && (
                                    <button
                                      onClick={() => { setOpenMenu(null); window.open(`/print/receipt/${m.lastReceipt!.id}`, '_blank') }}
                                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-50"
                                    >
                                      <Download size={12} /> {t('common.view', 'View Receipt')}
                                    </button>
                                  )}
                                  <button
                                    onClick={() => { setOpenMenu(null); handlePayFee(m) }}
                                    disabled={paying === m.id || m.paymentStatus === 'paid'}
                                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                                  >
                                    <CreditCard size={12} /> {t('members.payFee', 'Pay Fee')}
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                    )
                  })}
                  {pageRows.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-sm text-slate-400">
                        {query ? t('members.noMembers', 'No members match your search.') : t('members.noMembers', 'No members yet.')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          {pagState.total > 0 && (
            <div className="mt-4 flex items-center justify-between gap-2">
              <span className="text-xs text-slate-500">
                {t('members.pageOf', 'Page {page} of {pages} ({total} members)')
                .replace('{page}', String(pagState.page))
                .replace('{pages}', String(pagState.totalPages))
                .replace('{total}', String(pagState.total))}
              </span>
              <Pagination state={pagState} actions={pagActions} />
            </div>
          )}
        </>
      )}
      {viewingMember && (
        <MemberViewModal
          member={viewingMember}
          onClose={() => setViewingMember(null)}
          onEdit={(m) => { setViewingMember(null); startEdit(m) }}
        />
      )}

      {aiImportOpen && (
        <AIImportEntitiesModal
          collection="members"
          onClose={() => setAiImportOpen(false)}
          onImported={() => {
            setAiImportOpen(false)
            loadMembers()
          }}
        />
      )}

      {importData && (
        <ImportPreviewModal
          collection={importData.collection}
          docs={importData.docs}
          onClose={() => setImportData(null)}
          onImported={() => {
            setImportData(null)
            loadMembers()
          }}
        />
      )}
    </div>
  )
}
