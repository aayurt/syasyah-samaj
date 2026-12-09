import { Printer, X } from 'lucide-react'
import { useT, useLang } from '../lib/i18n'
import { MEMBER_FORM_LABELS } from '../lib/memberFormLabels'

/* ─────────────────────────────────────────────────────────────
   Types
   ───────────────────────────────────────────────────────────── */

type Member = {
  id: number
  fullName: string
  email: string
  membershipType?: { id: number; name: string; fee: number } | null
  paymentStatus?: string
  renewalDate?: string | null
  phoneNumber?: string
  profileImage?: { id: number; url: string } | number | null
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

/* ─────────────────────────────────────────────────────────────
   Read-only field display
   ───────────────────────────────────────────────────────────── */

function Field({ label, value }: { label: string; value?: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="shrink-0 text-xs font-semibold text-slate-600">{label}:</span>
      <span className="min-h-[1.2em] flex-1 border-b border-dotted border-slate-300 pl-1 text-sm text-slate-800">
        {value || '\u00A0'}
      </span>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="border-b border-dashed border-slate-300 pb-1 text-sm font-semibold text-slate-700">
        {title}
      </h3>
      {children}
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────
   MemberViewModal
   ───────────────────────────────────────────────────────────── */

export default function MemberViewModal({
  member,
  onClose,
  onEdit,
}: {
  member: Member
  onClose: () => void
  onEdit: (m: Member) => void
}) {
  const t = useT()
  const { lang } = useLang()
  const L = MEMBER_FORM_LABELS[lang]
  const img = member.profileImage
  const photoUrl =
    img && typeof img === 'object' && 'url' in img
      ? (img as { url: string }).url
      : ''

  const a = member.application || {}

  const handlePrint = () => {
    requestAnimationFrame(() => {
      setTimeout(() => window.print(), 150)
    })
  }

  return (
    <>
      {/* ── Screen-only modal ─────────────────────────────── */}
      <div className="anim-fade-in fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-[5vh]">
        <div
          className="anim-modal-in relative w-full rounded-lg border border-slate-200 bg-white shadow-xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* ── Header bar ──────────────────────────────── */}
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-3">
            <h2 className="text-sm font-semibold text-slate-800">{t('memberView.title')}</h2>
            <div className="flex items-center gap-2">
              <button
                onClick={() => onEdit(member)}
                className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {t('common.edit', 'Edit')}
              </button>
              <button
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Printer size={12} /> {t('common.print', 'Print')}
              </button>
              <button
                onClick={onClose}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* ── Body — paper-form layout ────────────────── */}
          <div className="p-6">
            {/* Org header */}
            <div className="mb-4 flex items-center gap-4 border-b-2 border-slate-300 pb-4">
              <img src="/logo.png" alt={t('common.logo', 'Logo')} className="h-12 w-12 object-contain" />
              <div className="flex-1">
                <h3 className="text-base font-bold text-slate-800">स्यस्यः समाज, यल</h3>
                <p className="text-xs text-slate-600">Syasyah Samaj, Yala</p>
                <p className="text-xs text-slate-500">{t('memberView.phoneLabel', 'Phone:')} 01-XXXXXXX</p>
              </div>
              {/* Photo */}
              <div className="flex h-[120px] w-[100px] flex-col items-center justify-center overflow-hidden rounded border-2 border-dashed border-slate-400 bg-slate-50">
                {photoUrl ? (
                  <img src={photoUrl} alt={t('members.photoAlt', 'Photo')} className="h-full w-full object-cover" />
                ) : (
                  <span className="text-xs text-slate-400">{L.photo}</span>
                )}
              </div>
            </div>

            {/* Red title */}
            <div className="mb-5 text-center">
              <h3 className="text-sm font-bold text-red-700 underline decoration-red-600 decoration-2 underline-offset-4">
                {L.title}
              </h3>
            </div>

            <div className="space-y-5">
              {/* Identity */}
              <Section title={L.identity}>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Field label={L.fullName} value={member.fullName} />
                  <Field label={L.citizenshipNo} value={a.citizenshipNo} />
                  <Field label={L.citizenshipDate} value={a.citizenshipIssuedDateBs} />
                  <Field label={L.district} value={a.citizenshipDistrict} />
                </div>
              </Section>

              {/* Address & Contact */}
              <Section title={L.address}>
                <Field label={L.permanentAddress} value={a.addressPermanent} />
                <Field label={L.temporaryAddress} value={a.addressTemporary} />
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <Field label={L.email} value={member.email} />
                  <Field label={L.phone} value={member.phoneNumber} />
                  <Field label={L.mobile} value={a.mobile} />
                </div>
              </Section>

              {/* Personal */}
              <Section title={L.personal}>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Field label={L.bloodGroup} value={member.idCardDetails?.bloodGroup} />
                  <Field label={L.qualification} value={a.specialQualification} />
                  <Field label={L.occupation} value={a.occupation} />
                  <Field label={L.officeName} value={a.officeName} />
                </div>
              </Section>

              {/* Family */}
              <Section title={L.family}>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Field label={L.grandfather} value={a.grandfatherName} />
                  <Field label={L.father} value={a.fatherName} />
                  <Field label={L.fatherInLaw} value={a.fatherInLawName} />
                  <Field label={L.spouse} value={a.spouseName} />
                  <Field label={L.son} value={a.sonName} />
                  <Field label={L.daughter} value={a.daughterName} />
                </div>
              </Section>

              {/* Membership */}
              <Section title={L.membership}>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Field label={L.membershipType} value={member.membershipType?.name} />
                  <Field label={L.appliedDate} value={a.appliedDateBs} />
                  <Field label={t('memberView.paymentStatus', 'Payment Status')} value={member.paymentStatus} />
                  <Field label={t('memberView.renewalDate', 'Renewal Date')} value={member.renewalDate || undefined} />
                </div>
              </Section>
            </div>

            {/* Footer note */}
            <div className="mt-5 rounded border border-dashed border-slate-300 bg-slate-50 p-3 text-center text-xs text-slate-500">
              {L.footer}
            </div>
          </div>
        </div>
      </div>

      {/* ── Print-only replica (hidden on screen) ─────────── */}
      <style>{`
        @media print {
          body > *:not(.member-print-sheet) { display: none !important; }
          .member-print-sheet { display: block !important; }
          @page { size: A4 portrait; margin: 15mm 12mm; }
        }
      `}</style>
      <div className="member-print-sheet hidden">
        <div className="mb-4 flex items-center gap-4 border-b-2 border-black pb-3">
          <img src="/logo.png" alt={t('common.logo', 'Logo')} className="h-10 w-10 object-contain" />
          <div className="flex-1">
            <div className="text-base font-bold">स्यस्यः समाज, यल</div>
            <div className="text-xs">Syasyah Samaj, Yala</div>
          </div>
          <div className="flex h-[100px] w-[80px] flex-col items-center justify-center border border-black">
            {photoUrl && <img src={photoUrl} alt="" className="h-full w-full object-cover" />}
            <span className="text-[9pt]">{L.photo}</span>
          </div>
        </div>
        <div className="mb-4 text-center text-[13pt] font-bold text-red-700 underline">
          {L.title}
        </div>
        <div className="space-y-3 text-[10pt]">
          <div className="grid grid-cols-2 gap-x-5">
            <div><b>{L.fullName}:</b> {member.fullName}</div>
            <div><b>{L.citizenshipNo}</b> {a.citizenshipNo}</div>
            <div><b>{L.citizenshipDate}:</b> {a.citizenshipIssuedDateBs}</div>
            <div><b>{L.district}:</b> {a.citizenshipDistrict}</div>
          </div>
          <div><b>{L.permanentAddress}:</b> {a.addressPermanent}</div>
          <div><b>{L.temporaryAddress}:</b> {a.addressTemporary}</div>
          <div className="grid grid-cols-3 gap-x-5">
            <div><b>{L.email}:</b> {member.email}</div>
            <div><b>{L.phone}:</b> {member.phoneNumber}</div>
            <div><b>{L.mobile}:</b> {a.mobile}</div>
          </div>
          <div className="grid grid-cols-2 gap-x-5">
            <div><b>{L.bloodGroup}:</b> {member.idCardDetails?.bloodGroup}</div>
            <div><b>{L.qualification}:</b> {a.specialQualification}</div>
            <div><b>{L.occupation}:</b> {a.occupation}</div>
            <div><b>{L.officeName}:</b> {a.officeName}</div>
          </div>
          <div className="grid grid-cols-2 gap-x-5">
            <div><b>{L.grandfather}:</b> {a.grandfatherName}</div>
            <div><b>{L.father}:</b> {a.fatherName}</div>
            <div><b>{L.fatherInLaw}:</b> {a.fatherInLawName}</div>
            <div><b>{L.spouse}:</b> {a.spouseName}</div>
            <div><b>{L.son}:</b> {a.sonName}</div>
            <div><b>{L.daughter}:</b> {a.daughterName}</div>
          </div>
          <div className="grid grid-cols-2 gap-x-5">
            <div><b>{L.membershipType}:</b> {member.membershipType?.name}</div>
            <div><b>{L.appliedDate}:</b> {a.appliedDateBs}</div>
          </div>
        </div>
        <div className="mt-6 flex justify-between text-[9pt]">
          <div className="w-1/3"><div className="border-t border-black pt-1">{L.signature}</div></div>
          <div className="w-1/3"><div className="border-t border-black pt-1">{L.receiptNo}</div></div>
          <div className="w-1/3"><div className="border-t border-black pt-1">{L.date}</div></div>
        </div>
        <div className="mt-4 border border-black p-2 text-center text-[9pt]">
          {L.footer}
        </div>
      </div>
    </>
  )
}
