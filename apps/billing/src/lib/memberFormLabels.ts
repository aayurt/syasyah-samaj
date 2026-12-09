/**
 * Labels for the membership application form (on-screen form, printable sheet
 * and the member view modal). The form is a bilingual legal-style document:
 * Nepali remains the default, English is used when the app language is
 * English. Kept in one place so the three renderings cannot drift apart.
 */
export type MemberFormLabels = {
  title: string
  photo: string
  identity: string
  address: string
  personal: string
  family: string
  membership: string
  fullName: string
  citizenshipNo: string
  citizenshipIssuedDate: string
  citizenshipDate: string
  citizenshipDistrict: string
  district: string
  permanentAddress: string
  temporaryAddress: string
  email: string
  phone: string
  mobile: string
  bloodGroup: string
  qualification: string
  occupation: string
  officeName: string
  grandfather: string
  father: string
  fatherInLaw: string
  spouse: string
  son: string
  daughter: string
  membershipType: string
  appliedDate: string
  signature: string
  receiptNo: string
  date: string
  footer: string
}

export const MEMBER_FORM_LABELS: Record<'ne' | 'en', MemberFormLabels> = {
  ne: {
    title: 'साधारण/स्थायी/आजीवन दुज़: (सदस्य) आवेदन फाराम',
    photo: 'फोटो',
    identity: 'पहिचान',
    address: 'ठेगाना',
    personal: 'व्यक्तिगत',
    family: 'पारिवारिक',
    membership: 'दुज़ तथा शुल्क',
    fullName: 'ना (नाम)',
    citizenshipNo: 'नागरिकता ल्या: (नं.)',
    citizenshipIssuedDate: 'नागरिकता का.मु दि (मिति)',
    citizenshipDate: 'नागरिकता मिति',
    citizenshipDistrict: 'नागरिकता का.मु जिल्ला',
    district: 'जिल्ला',
    permanentAddress: 'स्थायी ठेगाना',
    temporaryAddress: 'अस्थाई ठेगाना',
    email: 'इमेल ठेगाना',
    phone: 'फोन ल्या:',
    mobile: 'मोबाइल ल्या:',
    bloodGroup: 'रक्ता',
    qualification: 'विशिष्टता',
    occupation: 'पेशा',
    officeName: 'कार्यालयको नाम',
    grandfather: 'बाजेको नाम',
    father: 'बाबुको नाम',
    fatherInLaw: 'ससुराको नाम',
    spouse: 'पति/पत्नीको नाम',
    son: 'छोराको नाम',
    daughter: 'छोरीको नाम',
    membershipType: 'दुज़',
    appliedDate: 'आवेदन मिति (बि.सं.)',
    signature: 'दस्तखत',
    receiptNo: 'रसिद नं.',
    date: 'मिति',
    footer: 'दस्तखत: नागरिकताका फोटो कापि संलग्न यानादिस ।',
  },
  en: {
    title: 'General / Permanent / Lifetime Membership (Member) Application Form',
    photo: 'Photo',
    identity: 'Identity',
    address: 'Address',
    personal: 'Personal',
    family: 'Family',
    membership: 'Membership & Fee',
    fullName: 'Full Name',
    citizenshipNo: 'Citizenship No.',
    citizenshipIssuedDate: 'Citizenship Issued Date (BS)',
    citizenshipDate: 'Citizenship Date (BS)',
    citizenshipDistrict: 'Citizenship District',
    district: 'District',
    permanentAddress: 'Permanent Address',
    temporaryAddress: 'Temporary Address',
    email: 'Email Address',
    phone: 'Phone No.',
    mobile: 'Mobile No.',
    bloodGroup: 'Blood Group',
    qualification: 'Special Qualification',
    occupation: 'Occupation',
    officeName: 'Office Name',
    grandfather: "Grandfather's Name",
    father: "Father's Name",
    fatherInLaw: "Father-in-law's Name",
    spouse: "Spouse's Name",
    son: "Son's Name",
    daughter: "Daughter's Name",
    membershipType: 'Membership Type',
    appliedDate: 'Application Date (BS)',
    signature: 'Signature',
    receiptNo: 'Receipt No.',
    date: 'Date',
    footer: 'Signature: attach a photocopy of the citizenship certificate.',
  },
}
