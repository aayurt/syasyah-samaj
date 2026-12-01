/**
 * Offline Queue Isolation per Company
 * 
 * Manages IndexedDB/SQLite storage isolation for offline-first architecture.
 * Each company gets its own namespace in the offline database.
 */

import { registerCacheInvalidationCallback, useCompanyStore, useParentCompanyId, useActiveCompanyId } from '@/features/company/store/companyStore'

// Database name prefix - each company gets its own database
const DB_NAME_PREFIX = 'syasyah-offline-'
const DB_VERSION = 1

// Store names for different data types
const STORE_NAMES = {
  OUTBOX: 'outbox',
  CACHE: 'cache',
  SETTINGS: 'settings',
  JOURNAL_ENTRIES: 'journal-entries',
  PARTIES: 'parties',
  ITEMS: 'items',
  GL_ACCOUNTS: 'gl-accounts',
  ACCOUNT_GROUPS: 'account-groups',
  STOCK_MOVEMENTS: 'stock-movements',
  FISCAL_YEARS: 'fiscal-years',
  DOCUMENTS: 'documents',
} as const

type StoreName = typeof STORE_NAMES[keyof typeof STORE_NAMES]

interface OfflineRecord {
  id: string
  data: unknown
  timestamp: number
  companyId: string
  parentCompanyId: string
  synced: boolean
  retryCount: number
}

interface CacheRecord {
  key: string
  data: unknown
  timestamp: number
  companyId: string
  parentCompanyId: string
  expiresAt?: number
}

let currentDb: IDBDatabase | null = null
let currentCompanyId: string | null = null
let currentParentCompanyId: string | null = null

/**
 * Promisify an IDBRequest
 */
function promisifyRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/**
 * Get the database name for the current company context
 */
function getDatabaseName(companyId: string, parentCompanyId: string): string {
  // Use parent company ID as the primary namespace, with active company as sub-namespace
  return `${DB_NAME_PREFIX}${parentCompanyId}-${companyId}`
}

/**
 * Initialize IndexedDB for the current company context
 */
export async function initOfflineDatabase(companyId: string, parentCompanyId: string): Promise<IDBDatabase> {
  // Close existing database if company context changed
  if (currentDb && (currentCompanyId !== companyId || currentParentCompanyId !== parentCompanyId)) {
    currentDb.close()
    currentDb = null
  }

  if (currentDb) {
    return currentDb
  }

  const dbName = getDatabaseName(companyId, parentCompanyId)
  
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, DB_VERSION)
    
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      currentDb = request.result
      currentCompanyId = companyId
      currentParentCompanyId = parentCompanyId
      resolve(currentDb)
    }
    
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result
      
      // Create object stores for each data type
      Object.values(STORE_NAMES).forEach(storeName => {
        if (!db.objectStoreNames.contains(storeName)) {
          const store = db.createObjectStore(storeName, { keyPath: 'id' })
          store.createIndex('timestamp', 'timestamp', { unique: false })
          store.createIndex('synced', 'synced', { unique: false })
          store.createIndex('companyId', 'companyId', { unique: false })
        }
      })
    }
  })
}

/**
 * Get the current database instance
 */
export function getOfflineDatabase(): IDBDatabase | null {
  return currentDb
}

/**
 * Close the current database connection
 */
export function closeOfflineDatabase(): void {
  if (currentDb) {
    currentDb.close()
    currentDb = null
    currentCompanyId = null
    currentParentCompanyId = null
  }
}

/**
 * Generic CRUD operations for offline stores
 */
async function withStore<T>(
  storeName: StoreName,
  mode: IDBTransactionMode,
  callback: (store: IDBObjectStore) => IDBRequest<T> | Promise<T>
): Promise<T> {
  const db = getOfflineDatabase()
  if (!db) {
    throw new Error('Offline database not initialized. Call initOfflineDatabase first.')
  }

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode)
    const store = transaction.objectStore(storeName)
    const result = callback(store)

    if (result instanceof IDBRequest) {
      result.onsuccess = () => resolve(result.result)
      result.onerror = () => reject(result.error)
    } else {
      // Handle async callback
      Promise.resolve(result).then(resolve).catch(reject)
    }
  })
}

/**
 * Add a record to the offline outbox (for pending writes)
 */
export async function addToOutbox(
  collection: string,
  operation: 'create' | 'update' | 'delete',
  data: Record<string, unknown>,
  localId?: string
): Promise<string> {
  const state = useCompanyStore.getState()
  const activeCompanyId = state.activeCompanyId
  const parentCompanyId = state.parentCompanyId
  
  if (!activeCompanyId || !parentCompanyId) {
    throw new Error('No active company context for offline operations')
  }
  
  const record: OfflineRecord = {
    id: localId || `${collection}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    data: {
      collection,
      operation,
      data,
      localId,
    },
    timestamp: Date.now(),
    companyId: activeCompanyId,
    parentCompanyId,
    synced: false,
    retryCount: 0,
  }
  
  await withStore(STORE_NAMES.OUTBOX, 'readwrite', store => store.add(record))
  return record.id
}

/**
 * Get all pending outbox operations for the current company
 */
export async function getPendingOutbox(): Promise<OfflineRecord[]> {
  return withStore(STORE_NAMES.OUTBOX, 'readonly', store => {
    const index = store.index('synced')
    return index.getAll(IDBKeyRange.only(false))
  })
}

/**
 * Mark outbox operation as synced
 */
export function markOutboxSynced(id: string): Promise<void> {
  return withStore(STORE_NAMES.OUTBOX, 'readwrite', store => {
    const request = store.get(id)
    request.onsuccess = () => {
      const record = request.result
      if (record) {
        record.synced = true
        store.put(record)
      }
    }
    return request
  })
}

/**
 * Increment retry count for failed outbox operation
 */
export function incrementOutboxRetry(id: string): Promise<void> {
  return withStore(STORE_NAMES.OUTBOX, 'readwrite', store => {
    const request = store.get(id)
    request.onsuccess = () => {
      const record = request.result
      if (record) {
        record.retryCount++
        store.put(record)
      }
    }
    return request
  })
}

/**
 * Cache data for offline access
 */
export async function setCache(key: string, data: unknown, ttlMs?: number): Promise<void> {
  const state = useCompanyStore.getState()
  const activeCompanyId = state.activeCompanyId
  const parentCompanyId = state.parentCompanyId
  
  if (!activeCompanyId || !parentCompanyId) {
    throw new Error('No active company context for caching')
  }
  
  const record: CacheRecord = {
    key,
    data,
    timestamp: Date.now(),
    companyId: activeCompanyId,
    parentCompanyId,
    expiresAt: ttlMs ? Date.now() + ttlMs : undefined,
  }
  
  await withStore(STORE_NAMES.CACHE, 'readwrite', store => store.put(record))
}

/**
 * Get cached data
 */
export async function getCache<T>(key: string): Promise<T | null> {
  const result = await withStore(STORE_NAMES.CACHE, 'readonly', store => store.get(key))
  
  if (!result) return null
  
  // Check expiration
  if (result.expiresAt && Date.now() > result.expiresAt) {
    await withStore(STORE_NAMES.CACHE, 'readwrite', store => store.delete(key))
    return null
  }
  
  return result.data as T
}

/**
 * Clear all cache for current company
 */
export async function clearCompanyCache(): Promise<void> {
  const activeCompanyId = useCompanyStore.getState().activeCompanyId
  const parentCompanyId = useCompanyStore.getState().parentCompanyId
  
  if (!activeCompanyId || !parentCompanyId) return
  
  await withStore(STORE_NAMES.CACHE, 'readwrite', async store => {
    const index = store.index('companyId')
    const records = await promisifyRequest(index.getAll(activeCompanyId))
    for (const record of records) {
      await promisifyRequest(store.delete(record.key))
    }
  })
}

/**
 * Clear all offline data for current company (used on company switch)
 */
export async function clearCompanyOfflineData(): Promise<void> {
  const activeCompanyId = useCompanyStore.getState().activeCompanyId
  const parentCompanyId = useCompanyStore.getState().parentCompanyId
  
  if (!activeCompanyId || !parentCompanyId) return
  
  // Clear all stores for this company
  for (const storeName of Object.values(STORE_NAMES)) {
    await withStore(storeName, 'readwrite', async store => {
      const index = store.index('companyId')
      const records = await promisifyRequest(index.getAll(activeCompanyId))
      for (const record of records) {
        await promisifyRequest(store.delete(record.id))
      }
    })
  }
  
  // Close database so it gets reinitialized with new company context
  closeOfflineDatabase()
}

/**
 * Initialize offline database when company context is established
 * This should be called from the AccountingLayout or CompanyProvider
 */
export async function initializeOfflineForActiveCompany(): Promise<void> {
  const activeCompanyId = useCompanyStore.getState().activeCompanyId
  const parentCompanyId = useCompanyStore.getState().parentCompanyId
  
  if (activeCompanyId && parentCompanyId) {
    await initOfflineDatabase(activeCompanyId, parentCompanyId)
  }
}

/**
 * React hook to initialize offline database for active company
 */
export function useOfflineDatabase() {
  const activeCompanyId = useActiveCompanyId()
  const parentCompanyId = useParentCompanyId()
  
  // Initialize database when company context changes
  // This is handled by the cache invalidation callback in companyStore
}

/**
 * Register offline database cleanup on company switch
 * This should be called once during app initialization
 */
export function registerOfflineCacheInvalidation(): () => void {
  return registerCacheInvalidationCallback(async () => {
    await clearCompanyOfflineData()
  })
}

/**
 * Sync pending outbox operations to server
 * This should be called periodically or when online
 */
export async function syncOutbox(): Promise<{ success: number; failed: number }> {
  const pending = await getPendingOutbox()
  let success = 0
  let failed = 0

  // The sync endpoint is company-scoped and rejects requests without an
  // active company. Leave the outbox queued until one is selected.
  const { activeCompanyId, parentCompanyId } = useCompanyStore.getState()
  if (!activeCompanyId) return { success, failed }

  const companyHeaders: Record<string, string> = {
    'x-active-company-id': String(activeCompanyId),
  }
  if (parentCompanyId) {
    companyHeaders['x-parent-company-id'] = String(parentCompanyId)
  }
  
  for (const record of pending) {
    try {
      const { collection, operation, data, localId } = record.data as {
        collection: string
        operation: 'create' | 'update' | 'delete'
        data: Record<string, unknown>
        localId?: string
      }
      
      // Use the sync API endpoint
      const response = await fetch('/api/sync', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...companyHeaders },
        body: JSON.stringify({
          operations: [{
            op: operation,
            collection,
            id: operation !== 'create' ? data.id : undefined,
            localId,
            data: operation !== 'delete' ? data : undefined,
          }],
        }),
      })
      
      if (response.ok) {
        await markOutboxSynced(record.id)
        success++
      } else {
        await incrementOutboxRetry(record.id)
        failed++
      }
    } catch {
      await incrementOutboxRetry(record.id)
      failed++
    }
  }
  
  return { success, failed }
}