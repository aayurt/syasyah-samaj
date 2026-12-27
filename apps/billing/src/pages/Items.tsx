import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LiquidButton } from '../components/ui/LiquidButton'
import { Download, Pencil, Plus, Sparkles, Trash2, TriangleAlert, Upload } from 'lucide-react'
import { api, fmt, list, useSyncState } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { parseImportFile } from '../lib/importExport'
import ImportPreviewModal from '../components/ImportPreviewModal'
import AIImportEntitiesModal from '../components/AIImportEntitiesModal'
import { pushToast } from '../lib/toast'
import { type SortState, useSortSearch } from '../lib/useSortSearch'
import ActionMenu from '../components/ActionMenu'
import Drawer from '../components/Drawer'
import SearchBox from '../components/SearchBox'
import SortableTh from '../components/SortableTh'
import { TableSkeleton } from '../components/Skeleton'
import DataStatus from '../components/DataStatus'
import { RowSyncPill, useRowSyncStates } from '../components/RowSyncPill'
import { useCalendar } from '../lib/calendar'
import { useSearchParams } from 'react-router-dom'
import { useTenant, useTenantQuery } from '../lib/tenant'
import { useOptionalCompanyConfiguration } from '../lib/companyConfiguration'
import { useT } from '../lib/i18n'
import AccountSelect from '../components/AccountSelect'
import type { Account, Item, StockLedgerRow, StockLevel, TaxType } from '../lib/types'
import PageGuide from '../components/PageGuide'

const emptyForm = {
  name: '',
  code: '',
  unit: '',
  itemType: 'non-inventory',
  salesAccount: '',
  purchaseAccount: '',
  salesTaxCode: '',
  purchaseTaxCode: '',
  defaultDescription: '',
  reorderLevel: '',
  openingStock: '',
  salePrice: '',
  purchasePrice: '',
}

export default function Items() {
  const { cacheVersion } = useSyncState()
  const { tenantId } = useTenant()
  const tenantQuery = useTenantQuery()
  const t = useT()
  const rowSync = useRowSyncStates('items')
  const { can } = useOptionalCompanyConfiguration()
  const { formatDate } = useCalendar()
  const [items, setItems] = useState<Item[]>([])
  const [levels, setLevels] = useState<StockLevel[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [taxTypes, setTaxTypes] = useState<TaxType[]>([])
  const [error, setError] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [ledgerItem, setLedgerItem] = useState<Item | null>(null)
  const [ledger, setLedger] = useState<{
    rows: StockLedgerRow[]
    closing: { onHand: number; avgCost: number; value: number }
  } | null>(null)
  const [loading, setLoading] = useState(false)
  const [stockLocked, setStockLocked] = useState(false)
  const [importData, setImportData] = useState<{ collection: string; docs: Record<string, unknown>[] } | null>(null)
  const [aiImportOpen, setAiImportOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const load = async () => {
    setLoading(true)
    try {
      const [i, l, a, tx] = await Promise.all([
        list<Item>('items', { depth: 0, sort: 'name', ...tenantQuery }),
        api<{ docs: StockLevel[] }>('/items/stock-levels', {
          query: { ...tenantQuery },
        }),
        list<Account>('gl-accounts', { depth: 0, sort: 'code', limit: 1000, ...tenantQuery }),
        list<TaxType>('tax-types', { depth: 0, sort: 'name', ...tenantQuery }),
      ])
      setItems(i.docs)
      setLevels(l.docs)
      setAccounts(a.docs)
      setTaxTypes(tx.docs)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('items.loadFailed', 'Failed to load items'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [tenantId])

  const levelFor = (itemId: number) =>
    levels.find((l) => l.item.id === itemId)

  const [searchParams, setSearchParams] = useSearchParams()
  const urlSortKey = searchParams.get('sort') || 'name'
  const urlSortDir = (searchParams.get('dir') as 'asc' | 'desc') || 'asc'
  const urlQuery = searchParams.get('q') || ''

  const syncToUrl = useCallback((_q: string, s: SortState) => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev)
      if (_q) params.set('q', _q); else params.delete('q')
      if (s.key && s.key !== 'name') params.set('sort', s.key); else params.delete('sort')
      if (s.key && s.dir !== 'asc') params.set('dir', s.dir); else params.delete('dir')
      return params
    }, { replace: true })
  }, [setSearchParams])

  const { query, setQuery, sort, toggleSort, visible } = useSortSearch(items, {
    searchable: (it) => `${it.name} ${it.code || ''} ${it.unit || ''}`,
    valueOf: (it, key) => {
      switch (key) {
        case 'name':
          return it.name
        case 'unit':
          return it.unit || ''
        case 'onHand':
          return levelFor(it.id)?.onHand ?? -1
        case 'avgCost':
          return levelFor(it.id)?.avgCost ?? -1
        case 'value':
          return levelFor(it.id)?.value ?? -1
        case 'salePrice':
          return Number(it.salePrice) || 0
        default:
          return (it as unknown as Record<string, unknown>)[key] as
            | string
            | number
            | undefined
      }
    },
    defaultSort: { key: 'name', dir: 'asc' },
    initialQuery: urlQuery,
    initialSort: { key: urlSortKey, dir: urlSortDir },
    onChange: syncToUrl,
  })

  const openNew = () => {
    setForm(emptyForm)
    setEditing(null)
    setShowForm(true)
  }

  const startEdit = (it: Item) => {
    setForm({
      name: it.name,
      code: it.code || '',
      unit: it.unit || '',
      itemType: it.itemType || 'non-inventory',
      salesAccount: String(it.salesAccount ?? ''),
      purchaseAccount: String(it.purchaseAccount ?? ''),
      salesTaxCode: String(it.salesTaxCode ?? ''),
      purchaseTaxCode: String(it.purchaseTaxCode ?? ''),
      defaultDescription: it.defaultDescription || '',
      reorderLevel: it.reorderLevel ? String(it.reorderLevel) : '',
      openingStock: String(it.openingStock ?? ''),
      salePrice: it.salePrice ? String(it.salePrice) : '',
      purchasePrice: it.purchasePrice ? String(it.purchasePrice) : '',
    })
    setEditing(it.id)
    setShowForm(true)
    setStockLocked(
      !!levelFor(it.id) && levelFor(it.id)!.onHand !== 0,
    )
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const body: Record<string, unknown> = {
        name: form.name,
        code: form.code || undefined,
        unit: form.unit || undefined,
        itemType: form.itemType,
        salesAccount: form.salesAccount ? Number(form.salesAccount) : undefined,
        purchaseAccount: form.purchaseAccount ? Number(form.purchaseAccount) : undefined,
        salesTaxCode: form.salesTaxCode ? Number(form.salesTaxCode) : undefined,
        purchaseTaxCode: form.purchaseTaxCode ? Number(form.purchaseTaxCode) : undefined,
        defaultDescription: form.defaultDescription || undefined,
        reorderLevel: form.reorderLevel ? Number(form.reorderLevel) : 0,
        salePrice: form.salePrice ? Number(form.salePrice) : undefined,
        purchasePrice: form.purchasePrice ? Number(form.purchasePrice) : undefined,
        ...(tenantId ? { tenant: tenantId } : {}),
      }
      if (form.itemType === 'inventory' && (!editing || !stockLocked)) {
        body.openingStock = form.openingStock ? Number(form.openingStock) : 0
      }
      if (editing) {
        await api(`/items/${editing}`, { method: 'PATCH', body })
      } else {
        await api('/items', { method: 'POST', body })
      }
      setForm(emptyForm)
      setEditing(null)
      setStockLocked(false)
      setShowForm(false)
      await load()
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : editing
            ? t('items.updateFailed', 'Failed to update item')
            : t('items.createFailed', 'Failed to create item'),
      )
    }
    setSaving(false)
  }

  const remove = async (id: number) => {
    if (!window.confirm(t('items.deleteConfirm', 'Delete this item?'))) return
    try {
      // Queued to the offline outbox — flushes on reconnect when offline.
      await api(`/items/${id}`, { method: 'DELETE' })
      await load()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('items.deleteFailed', 'Failed to delete item'))
    }
  }

  const showLedger = async (item: Item) => {
    setLedgerItem(item)
    setLedger(null)
    try {
      const res = await api<{
        rows: StockLedgerRow[]
        closing: { onHand: number; avgCost: number; value: number }
      }>(`/items/${item.id}/ledger`, { query: { ...tenantQuery } })
      setLedger(res)
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : t('items.loadLedgerFailed', 'Failed to load stock ledger'),
      )
    }
  }

  const low = levels.filter((l) => l.belowReorder)

  return (
    <div className="w-full">
    <PageGuide
      storageKey="items-page"
      title={t('items.guideTitle', 'Inventory Guide')}
      description="Manage stock items, units, reorder levels and valuation."
      tips={[
        "Add items with unit, rate and reorder level.",
        "Use search to find items quickly in vouchers.",
        "Import/Export CSV for bulk item management.",
      ]}
    />
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-slate-900">{t('items.title', 'Inventory')}</h1>
        <div className="flex items-center gap-2">
          {can('items', 'create') && (
            <LiquidButton
              onClick={() => fileInputRef.current?.click()}
              variant="outline"
              size="sm"
            >
              <Upload size={14} /> {t('import.button', 'Import')}
            </LiquidButton>
          )}
          {can('items', 'create') && (
            <LiquidButton
              onClick={() => setAiImportOpen(true)}
              variant="outline"
              size="sm"
              title={t('items.aiImportHint', 'Generate a prompt, paste AI data, review and import')}
            >
              <Sparkles size={14} /> {t('common.aiImport', 'AI Import')}
            </LiquidButton>
          )}
          {can('items', 'export') && (
            <LiquidButton
              onClick={() => downloadCsv('inventory.csv', [t('items.code', 'Code'), t('items.name', 'Name'), 'Unit', t('items.salePrice', 'Sale Price'), t('items.purchasePrice', 'Purchase Price'), t('items.reorderLevel', 'Reorder Level')],
                visible.map((i) => [i.code || '', i.name, i.unit || '', i.salePrice || 0, i.purchasePrice || 0, i.reorderLevel || 0]))
              }
              disabled={visible.length === 0}
              variant="outline"
              size="sm"
            >
              <Download size={14} /> CSV
            </LiquidButton>
          )}
          {can('items', 'create') && (
            <LiquidButton
              onClick={openNew}
              variant="accent"
              size="sm"
            >
              <Plus size={14} />
              {t('items.newItem', 'New item')}
            </LiquidButton>
          )}
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0]
          if (!file) return
          try {
            const parsed = await parseImportFile<Record<string, unknown>>(file, 'items')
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

      {error && (
        <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {low.length > 0 && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <TriangleAlert size={15} />
          <span className="font-medium">{t('items.reorderLevel', 'Reorder needed:')}</span>
          <span>
            {low.map((l) => l.item.name).join(', ')}{' '}
            {t('items.belowReorderSuffix', '— on hand below reorder level.')}
          </span>
        </div>
      )}

      <Drawer
        isOpen={showForm}
        onClose={() => { setShowForm(false); setEditing(null) }}
        width="wide"
        title={editing ? t('items.editItem', 'Edit Item') : t('items.newItemTitle', 'New Item')}
        subtitle={
          editing
            ? t('items.editSubtitle', 'Modify item details and stock settings.')
            : t('items.newSubtitle', 'Create a new inventory or non-inventory item.')
        }
      >
        <form onSubmit={save} className="space-y-4">
          {/* One field per row on phones; the wide drawer fits two columns. */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-sm text-slate-700 sm:col-span-2">
              {t('items.name', 'Name')} <span className="text-crimson-600 font-bold ml-0.5">*</span>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
              />
            </label>
            <label className="text-sm text-slate-700">
              {t('items.code', 'Code')}
              <input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
              />
            </label>
            <label className="text-sm text-slate-700">
              {t('items.unit', 'Unit')}
              <input
                value={form.unit}
                onChange={(e) => setForm({ ...form, unit: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
                placeholder={t('items.unitPlaceholder', 'pc, kg, box…')}
              />
            </label>
            <label className="text-sm text-slate-700">
              {t('items.itemType', 'Item type')}
              <select
                value={form.itemType}
                onChange={(e) => setForm({ ...form, itemType: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
              >
                <option value="inventory">{t('items.inventoryItem', 'Inventory Item')}</option>
                <option value="non-inventory">{t('items.nonInventoryItem', 'Non-Inventory Item')}</option>
              </select>
            </label>
            {/* BUG-15: searchable Code · Name pickers instead of raw numeric IDs. */}
            <div className="text-sm text-slate-700">
              {t('items.salesAccount', 'Sales account')}
              <div className="mt-1">
                <AccountSelect
                  accounts={accounts}
                  value={form.salesAccount}
                  onChange={(id) => setForm({ ...form, salesAccount: id })}
                  types={['income']}
                  postingOnly
                  placeholder={t('items.selectSalesAccount', 'Search sales / income account…')}
                />
              </div>
            </div>
            <div className="text-sm text-slate-700">
              {t('items.purchaseAccount', 'Purchase account')}
              <div className="mt-1">
                <AccountSelect
                  accounts={accounts}
                  value={form.purchaseAccount}
                  onChange={(id) => setForm({ ...form, purchaseAccount: id })}
                  types={['asset', 'expense']}
                  postingOnly
                  placeholder={t('items.selectPurchaseAccount', 'Search asset / expense account…')}
                />
              </div>
            </div>
            <label className="text-sm text-slate-700">
              {t('items.salesTaxCode', 'Sales tax code')}
              <select
                value={form.salesTaxCode}
                onChange={(e) => setForm({ ...form, salesTaxCode: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
              >
                <option value="">{t('items.noTaxCode', '— No tax —')}</option>
                {taxTypes.filter((tx) => tx.active !== false).map((tx) => (
                  <option key={tx.id} value={String(tx.id)}>
                    {tx.code ? `${tx.code} · ` : ''}{tx.name} ({tx.rate}%)
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm text-slate-700">
              {t('items.purchaseTaxCode', 'Purchase tax code')}
              <select
                value={form.purchaseTaxCode}
                onChange={(e) => setForm({ ...form, purchaseTaxCode: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-500"
              >
                <option value="">{t('items.noTaxCode', '— No tax —')}</option>
                {taxTypes.filter((tx) => tx.active !== false).map((tx) => (
                  <option key={tx.id} value={String(tx.id)}>
                    {tx.code ? `${tx.code} · ` : ''}{tx.name} ({tx.rate}%)
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm text-slate-700">
              {t('items.defaultDescription', 'Default description')}
              <input
                value={form.defaultDescription}
                onChange={(e) => setForm({ ...form, defaultDescription: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
              />
            </label>
            {form.itemType === 'inventory' && (
            <label className="text-sm text-slate-700">
              {t('items.openingStock', 'Opening stock')}
              <input
                type="number"
                min="0"
                step="any"
                disabled={stockLocked}
                title={
                  stockLocked
                    ? t('items.openingStockLocked', 'Stock movements exist — opening stock is locked')
                    : undefined
                }
                value={form.openingStock}
                onChange={(e) =>
                  setForm({ ...form, openingStock: e.target.value })
                }
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 disabled:bg-slate-100 disabled:text-slate-400"
              />
            </label>
            )}
            <label className="text-sm text-slate-700">
              {t('items.purchasePrice', 'Purchase price')}
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.purchasePrice}
                onChange={(e) =>
                  setForm({ ...form, purchasePrice: e.target.value })
                }
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
              />
            </label>
            <label className="text-sm text-slate-700">
              {t('items.salePrice', 'Sale price')}
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.salePrice}
                onChange={(e) =>
                  setForm({ ...form, salePrice: e.target.value })
                }
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
              />
            </label>
            {form.itemType === 'inventory' && (
            <label className="text-sm text-slate-700">
              {t('items.reorderLevel', 'Reorder level')}
              <input
                type="number"
                min="0"
                step="any"
                value={form.reorderLevel}
                onChange={(e) =>
                  setForm({ ...form, reorderLevel: e.target.value })
                }
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500"
              />
            </label>
            )}
          </div>
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row">
            <LiquidButton
              type="submit"
              disabled={saving || (editing ? !can('items', 'edit') : !can('items', 'create'))}
              variant="accent"
              size="sm"
              className="w-full sm:w-auto"
            >
              {saving
                ? t('common.saving', 'Saving…')
                : editing
                  ? t('items.updateButton', 'Update')
                  : t('items.saveButton', 'Save')}
            </LiquidButton>
            <LiquidButton
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => { setShowForm(false); setEditing(null) }}
            >
              {t('common.cancel', 'Cancel')}
            </LiquidButton>
          </div>
        </form>
      </Drawer>

      <div className="mt-2">
        <DataStatus />
      </div>

      {loading && items.length === 0 ? (
        <TableSkeleton rows={7} />
      ) : (
        <>
      <div className="mt-6 rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
          <span className="text-xs text-slate-400">
            {t('coa.countOfTotal', '{shown} of {total}')
              .replace('{shown}', String(visible.length))
              .replace('{total}', String(items.length))}
          </span>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder={t('items.name', 'Search item…')}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                <SortableTh label={t('items.name', 'Item')} sortKey="name" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('items.unit', 'Unit')} sortKey="unit" sort={sort} onSort={toggleSort} />
                <SortableTh label={t('items.onHand', 'On hand')} sortKey="onHand" sort={sort} onSort={toggleSort} align="right" />
                <SortableTh label={t('items.avgCost', 'Avg cost')} sortKey="avgCost" sort={sort} onSort={toggleSort} align="right" />
                <SortableTh label={t('items.value', 'Value')} sortKey="value" sort={sort} onSort={toggleSort} align="right" />
                <SortableTh label={t('items.salePrice', 'Sale price')} sortKey="salePrice" sort={sort} onSort={toggleSort} align="right" />
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                    {t('items.noItems', 'No items yet.')}
                  </td>
                </tr>
              )}
              {visible.map((it) => {
                const lv = levelFor(it.id)
                return (
                  <tr key={it.id} className="border-b border-slate-50">
                    <td className="px-4 py-2">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <button
                          onClick={() => showLedger(it)}
                          className="text-left font-medium text-slate-800 hover:text-blue-700 hover:underline"
                        >
                          {it.code ? `${it.code} · ` : ''}
                          {it.name}
                        </button>
                        <RowSyncPill state={rowSync(it.id)} collection="items" rowId={it.id} />
                      </span>
                    </td>
                    <td className="px-4 py-2 text-slate-500">{it.unit || '—'}</td>
                    <td className="px-4 py-2 text-right font-mono text-slate-700">
                      <span
                        className={
                          lv?.belowReorder ? 'text-amber-700 font-semibold' : ''
                        }
                      >
                        {lv ? fmtQty(lv.onHand) : '—'}
                      </span>
                      {lv?.belowReorder && (
                        <span
                          className="ml-1.5 text-amber-600"
                          title={t('items.belowReorder', 'Below reorder level')}
                        >
                          ⚠
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-slate-600">
                      {lv && lv.onHand > 0 ? fmt(lv.avgCost) : '—'}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-slate-800">
                      {lv && lv.onHand > 0 ? fmt(lv.value) : '—'}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-slate-600">
                      {it.salePrice ? fmt(Number(it.salePrice)) : '—'}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <ActionMenu
                        items={[
                          ...(can('items', 'edit')
                            ? [{
                                label: t('common.edit', 'Edit'),
                                icon: <Pencil size={13} />,
                                onClick: () => startEdit(it),
                              }]
                            : []),
                          {
                            label: t('items.title', 'Stock ledger'),
                            icon: <TriangleAlert size={13} />,
                            onClick: () => showLedger(it),
                          },
                          ...(can('items', 'delete')
                            ? [{
                                label: t('common.delete', 'Delete'),
                                icon: <Trash2 size={13} />,
                                danger: true,
                                onClick: () => remove(it.id),
                              }]
                            : []),
                        ]}
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}

      {ledgerItem && (
        <div className="mt-6 rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div className="text-sm font-medium text-slate-700">
              {t('items.stockLedger', 'Stock ledger')} —{' '}
              {ledgerItem.code ? `${ledgerItem.code} · ` : ''}
              {ledgerItem.name}
              <span className="ml-2 text-xs font-normal text-slate-400">
                AVCO · {ledgerItem.unit || t('items.units', 'units')}
              </span>
            </div>
            <button
              onClick={() => setLedgerItem(null)}
              className="text-xs text-slate-400 hover:text-slate-700"
            >
              {t('common.close', 'close')}
            </button>
          </div>
          {ledger === null ? (
            <p className="px-4 py-6 text-center text-sm text-slate-400">
              {t('common.loading', 'Loading…')}
            </p>
          ) : ledger.rows.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-slate-400">
              {t('daybooks.noEntries', 'No stock movements yet.')}
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-4 py-2">{t('common.date', 'Date')}</th>
                      <th className="px-4 py-2">{t('items.doc', 'Doc')}</th>
                      <th className="px-4 py-2 text-right">{t('items.qtyIn', 'In')}</th>
                      <th className="px-4 py-2 text-right">{t('items.qtyOut', 'Out')}</th>
                      <th className="px-4 py-2 text-right">{t('items.unitCost', 'Unit cost')}</th>
                      <th className="px-4 py-2 text-right">{t('items.onHand', 'On hand')}</th>
                      <th className="px-4 py-2 text-right">{t('items.avgCost', 'Avg cost')}</th>
                      <th className="px-4 py-2 text-right">{t('items.value', 'Value')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.rows.map((r, i) => (
                      <tr
                        key={r.id ?? `open-${i}`}
                        className="border-b border-slate-50"
                      >
                        <td className="px-4 py-2 text-slate-600">
                          {r.date ? formatDate(r.date) : (
                            <span className="text-slate-400">{t('items.openingRow', 'opening')}</span>
                          )}
                        </td>
                        <td className="px-4 py-2 font-mono text-slate-600">
                          {r.docNumber || (r.location ? r.location : '—')}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-emerald-700">
                          {r.qtyIn ? fmtQty(r.qtyIn) : ''}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-red-700">
                          {r.qtyOut ? `−${fmtQty(r.qtyOut)}` : ''}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-600">
                          {fmt(r.unitCost)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-800">
                          {fmtQty(r.qtyOnHand)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-600">
                          {fmt(r.avgCost)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono text-slate-700">
                          {fmt(r.balanceValue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-between px-4 py-3 text-sm font-semibold text-slate-800">
                <span>{t('items.closing', 'Closing')}</span>
                <span className="flex gap-8">
                  <span className="font-mono">
                    {fmtQty(ledger.closing.onHand)} {t('items.onHandLower', 'on hand')}
                  </span>
                  <span className="font-mono">@ {fmt(ledger.closing.avgCost)}</span>
                  <span className="font-mono w-24 text-right">
                    {fmt(ledger.closing.value)}
                  </span>
                </span>
              </div>
            </>
          )}
        </div>
      )}

      {items.length > 0 && (
        <p className="mt-3 text-xs text-slate-400">
          {t(
            'items.ledgerTip',
            'Tip: click an item to open its stock ledger. Sales invoices and delivery challans issue stock at weighted-average cost.',
          )}
        </p>
      )}

      {aiImportOpen && (
        <AIImportEntitiesModal
          collection="items"
          onClose={() => setAiImportOpen(false)}
          onImported={() => {
            setAiImportOpen(false)
            load()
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
            load()
          }}
        />
      )}
    </div>
  )
}

const fmtQty = (n: number) =>
  n.toLocaleString('en-US', {
    maximumFractionDigits: 2,
  })
