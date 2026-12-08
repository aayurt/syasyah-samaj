import { describe, expect, it } from 'vitest'
import {
  bsDateError,
  citizenshipNoError,
  emailError,
  fullNameError,
  isValidEmail,
  normalizeEmail,
  phoneError,
  validateMemberApplication,
} from './memberValidation'

describe('normalizeEmail', () => {
  it('trims and lower-cases', () => {
    expect(normalizeEmail('  Ram.Bahadur@Example.COM ')).toBe('ram.bahadur@example.com')
  })

  it('handles null/undefined', () => {
    expect(normalizeEmail(null)).toBe('')
    expect(normalizeEmail(undefined)).toBe('')
  })
})

describe('email validation', () => {
  it.each([
    'ram@example.com',
    'first.last+tag@example.co.uk',
    'user_name@sub.domain.np',
    'a@b.io',
  ])('accepts %s', (email) => {
    expect(isValidEmail(email)).toBe(true)
    expect(emailError(email)).toBeNull()
  })

  it.each([
    'random text',
    'randomtext',
    'ram@',
    '@example.com',
    'ram@example',
    'ram@@example.com',
    'ram.example.com',
    'ram @example.com',
    'ram@example..com',
    'ram@.example.com',
    'ram@example.c',
    'ram@example.c0m',
    'ram @ example . com',
  ])('rejects %s', (email) => {
    expect(isValidEmail(email)).toBe(false)
    expect(emailError(email)).not.toBeNull()
  })

  it('requires a value', () => {
    expect(emailError('')).toBe('Email is required.')
    expect(emailError('   ')).toBe('Email is required.')
  })

  it('rejects addresses longer than 254 chars', () => {
    const long = `${'a'.repeat(250)}@example.com`
    expect(isValidEmail(long)).toBe(false)
  })

  it('normalizes before validating', () => {
    expect(emailError('  Ram@Example.COM  ')).toBeNull()
  })
})

describe('fullNameError', () => {
  it('requires a name', () => {
    expect(fullNameError('')).toBe('Name is required.')
    expect(fullNameError('  ')).toBe('Name is required.')
  })

  it('rejects a single character', () => {
    expect(fullNameError('A')).toBe('Name must be at least 2 characters.')
  })

  it('rejects a value with no letters', () => {
    expect(fullNameError('12345')).toBe('Name must contain letters.')
    expect(fullNameError('!!!')).toBe('Name must contain letters.')
  })

  it('rejects overly long names', () => {
    expect(fullNameError('र'.repeat(121))).toBe('Name must be 120 characters or fewer.')
  })

  it('accepts Nepali and mixed-case names', () => {
    expect(fullNameError('राम बहादुर श्रेष्ठ')).toBeNull()
    expect(fullNameError('Ram Bahadur Shrestha')).toBeNull()
    expect(fullNameError('ओम श्रेष्ठ')).toBeNull()
  })
})

describe('phoneError', () => {
  it('allows empty values (optional field)', () => {
    expect(phoneError('')).toBeNull()
    expect(phoneError('  ')).toBeNull()
  })

  it.each(['9801234567', '98XXXXXXXX'.replace(/X/g, '0'), '+977-98-0123-4567', '01-4444444', '(01) 444 4444'])(
    'accepts %s',
    (phone) => {
      expect(phoneError(phone)).toBeNull()
    },
  )

  it('rejects letters', () => {
    expect(phoneError('call me')).toBe('Phone number can only contain digits, spaces and + - ( ).')
    expect(phoneError('98O1234567')).not.toBeNull()
  })

  it('rejects too few or too many digits', () => {
    expect(phoneError('123456')).toBe('Phone number must have 7–15 digits.')
    expect(phoneError('1234567890123456')).toBe('Phone number must have 7–15 digits.')
  })

  it('supports a custom label', () => {
    expect(phoneError('abc', 'Mobile number')).toBe('Mobile number can only contain digits, spaces and + - ( ).')
    expect(phoneError('123', 'Mobile number')).toBe('Mobile number must have 7–15 digits.')
  })
})

describe('bsDateError', () => {
  it('allows empty values (optional field)', () => {
    expect(bsDateError('')).toBeNull()
  })

  it('accepts real BS dates', () => {
    expect(bsDateError('2080-01-15')).toBeNull()
    expect(bsDateError('2082-05-15')).toBeNull()
  })

  it('rejects malformed input', () => {
    expect(bsDateError('15/01/2080')).not.toBeNull()
    expect(bsDateError('2080-1-15')).not.toBeNull()
    expect(bsDateError('hello')).not.toBeNull()
    expect(bsDateError('2080-13-01')).not.toBeNull()
    expect(bsDateError('2080-04-33')).not.toBeNull()
    expect(bsDateError('1900-01-01')).not.toBeNull()
  })
})

describe('citizenshipNoError', () => {
  it('allows empty values (optional field)', () => {
    expect(citizenshipNoError('')).toBeNull()
  })

  it('accepts typical formats', () => {
    expect(citizenshipNoError('12-34-56-78901')).toBeNull()
    expect(citizenshipNoError('12345678901')).toBeNull()
    expect(citizenshipNoError('12/34/56/78901')).toBeNull()
  })

  it('rejects letters and short numbers', () => {
    expect(citizenshipNoError('abc123')).not.toBeNull()
    expect(citizenshipNoError('12')).not.toBeNull()
    expect(citizenshipNoError('1'.repeat(40))).not.toBeNull()
  })
})

describe('validateMemberApplication', () => {
  it('returns no errors for a valid application', () => {
    expect(
      validateMemberApplication({
        fullName: 'Ram Bahadur Shrestha',
        email: 'ram@example.com',
        phoneNumber: '01-4444444',
        mobile: '9801234567',
        citizenshipNo: '12-34-56-78901',
        citizenshipIssuedDateBs: '2080-01-15',
        appliedDateBs: '2082-05-15',
      }),
    ).toEqual({})
  })

  it('flags every invalid field with a readable message', () => {
    const errors = validateMemberApplication({
      fullName: '',
      email: 'random text',
      phoneNumber: 'abc',
      mobile: '123',
      citizenshipNo: 'letters',
      citizenshipIssuedDateBs: 'not-a-date',
      appliedDateBs: '2082-13-01',
    })
    expect(Object.keys(errors).sort()).toEqual(
      [
        'appliedDateBs',
        'citizenshipIssuedDateBs',
        'citizenshipNo',
        'email',
        'fullName',
        'mobile',
        'phoneNumber',
      ].sort(),
    )
  })

  it('flags a random-text email the way the form reported it', () => {
    const errors = validateMemberApplication({ fullName: 'dadad', email: 'asdfasdf' })
    expect(errors.email).toBe('Enter a valid email address (e.g. ram@example.com).')
  })

  it('does not require the optional fields', () => {
    expect(validateMemberApplication({ fullName: 'Ram', email: 'ram@example.com' })).toEqual({})
  })
})
