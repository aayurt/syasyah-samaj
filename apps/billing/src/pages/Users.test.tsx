/**
 * Super-admin Users page tests.
 *
 * The page is part of the accounting app, so a non-super-admin must never see
 * the directory. Add, edit and delete go straight to the server through
 * `/api/company-users` (never the offline outbox).
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import UsersPage from './Users'

const apiMock = vi.hoisted(() => vi.fn())
const tenantMock = vi.hoisted(() => ({
  value: { isSuperAdmin: true, tenantId: '10', tenants: [] as any[] },
}))

vi.mock('../lib/api', () => ({ api: apiMock }))
vi.mock('../lib/toast', () => ({ pushToast: vi.fn() }))
vi.mock('../lib/tenant', () => ({
  useTenant: () => tenantMock.value,
  useTenantQuery: () => ({}),
}))
vi.mock('../lib/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/i18n')>()
  return { ...actual, useT: () => (key: string, fallback?: string) => fallback ?? key }
})

const USERS = [
  {
    id: 7,
    name: 'Sita Sharma',
    email: 'sita@example.com',
    phoneNumber: '+9779800000000',
    role: 'illaka-accountant',
    banned: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    tenants: [
      {
        tenantId: '10',
        tenantName: 'Illaka 8',
        tenantCode: 'SYAS-08',
        roles: ['accountant'],
      },
    ],
  },
  {
    id: 8,
    name: 'Ram Bahadur',
    email: 'ram@example.com',
    phoneNumber: null,
    role: 'user',
    banned: false,
    createdAt: '2026-12-02T00:00:00.000Z',
    tenants: [],
  },
]

const COMPANIES = [
  { id: '10', name: 'Illaka 8', code: 'SYAS-08' },
  { id: '11', name: 'Illaka 9', code: 'SYAS-09' },
]

beforeEach(() => {
  apiMock.mockReset()
  tenantMock.value = { isSuperAdmin: true, tenantId: '10', tenants: [] }
  apiMock.mockImplementation(async (path: string) => {
    if (path === '/company-users') return { users: USERS, companies: COMPANIES }
    return { user: { id: 7 } }
  })
})

describe('Users page', () => {
  it('shows a restricted message instead of the table to non-super-admins', () => {
    tenantMock.value = { isSuperAdmin: false, tenantId: '10', tenants: [] }
    render(<UsersPage />)

    expect(screen.getByRole('heading', { name: 'Access restricted' })).toBeDefined()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByText('sita@example.com')).toBeNull()
    expect(apiMock).not.toHaveBeenCalled()
  })

  it('lists users with global role and company access', async () => {
    render(<UsersPage />)

    expect(await screen.findByText('sita@example.com')).toBeDefined()
    expect(screen.getByText('ram@example.com')).toBeDefined()
    expect(screen.getByText('Illaka 8: Accountant')).toBeDefined()
    expect(screen.getByText('No company access')).toBeDefined()
    expect(apiMock).toHaveBeenCalledWith('/company-users', { immediate: true })
  })

  it('filters users by name, role or company', async () => {
    render(<UsersPage />)
    await screen.findByText('sita@example.com')

    const box = screen.getByPlaceholderText('Search by name, email, role or company')
    fireEvent.change(box, { target: { value: 'illaka 8' } })
    expect(screen.getByText('sita@example.com')).toBeDefined()
    expect(screen.queryByText('ram@example.com')).toBeNull()

    fireEvent.change(box, { target: { value: 'nobody-here' } })
    expect(screen.getByText('No users found.')).toBeDefined()
  })

  it('opens the add dialog and posts global role and company access', async () => {
    render(<UsersPage />)
    await screen.findByText('sita@example.com')

    fireEvent.click(screen.getByRole('button', { name: 'Add user' }))
    const dialog = screen.getByRole('dialog', { name: 'Add user' })

    fireEvent.change(within(dialog).getByLabelText(/Full name/), {
      target: { value: 'Gita Karki' },
    })
    fireEvent.change(within(dialog).getByLabelText(/^Email/), {
      target: { value: 'gita@example.com' },
    })
    fireEvent.change(within(dialog).getByLabelText(/Temporary password/), {
      target: { value: 'TempPass123!' },
    })
    fireEvent.change(within(dialog).getByLabelText(/Global role/), {
      target: { value: 'viewer' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add company' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create user' }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/company-users', {
        method: 'POST',
        immediate: true,
        skipToast: true,
        body: {
          name: 'Gita Karki',
          email: 'gita@example.com',
          phoneNumber: '',
          password: 'TempPass123!',
          globalRole: 'viewer',
          tenants: [{ tenant: 10, roles: ['data-entry'] }],
        },
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add user' })).toBeNull())
  })

  it('edits a user and sends PATCH with the changed roles and company access', async () => {
    render(<UsersPage />)
    await screen.findByText('sita@example.com')

    fireEvent.click(screen.getByRole('button', { name: 'Edit sita@example.com' }))
    const dialog = screen.getByRole('dialog', { name: 'Edit user' })

    fireEvent.change(within(dialog).getByLabelText(/Full name/), {
      target: { value: 'Sita Sharma' },
    })
    fireEvent.change(within(dialog).getByLabelText(/Global role/), {
      target: { value: 'super-admin' },
    })
    fireEvent.change(within(dialog).getByLabelText(/New password/), {
      target: { value: 'NewPass123!' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/company-users/7', {
        method: 'PATCH',
        immediate: true,
        skipToast: true,
        body: {
          name: 'Sita Sharma',
          phoneNumber: '+9779800000000',
          role: 'super-admin',
          tenants: [{ tenant: 10, roles: ['accountant'] }],
          password: 'NewPass123!',
        },
      }),
    )
  })

  it('deletes a user after confirmation', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<UsersPage />)
    await screen.findByText('ram@example.com')

    fireEvent.click(screen.getByRole('button', { name: 'Delete ram@example.com' }))

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/company-users/8', {
        method: 'DELETE',
        immediate: true,
        skipToast: true,
      }),
    )
    await waitFor(() => expect(screen.queryByText('ram@example.com')).toBeNull())
    expect(confirmSpy).toHaveBeenCalledWith(
      expect.stringContaining('Delete ram@example.com?'),
    )
    confirmSpy.mockRestore()
  })
})
