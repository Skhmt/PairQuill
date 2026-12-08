// Minimal IndexedDB wrapper (no external deps). All story data lives here —
// never localStorage — so very long documents stay supported.

const DB_NAME = 'pairquill'
const LEGACY_DB_NAME = 'pairui'
/**
 * Bump this for every schema change and add a matching `if (oldVersion < N)` step in
 * openDB()'s onupgradeneeded so databases written by older versions upgrade in place.
 * Version history:
 *   1 — initial schema: documents, profiles, settings, generations.
 *   2 — added the `revisions` store and backfilled chapter/settings fields that
 *       version-1 rows may be missing.
 */
const DB_VERSION = 2

type StoreName = 'documents' | 'profiles' | 'settings' | 'generations' | 'revisions'

let dbPromise: Promise<IDBDatabase> | null = null

async function migrateLegacyDB(newDb: IDBDatabase): Promise<void> {
  if (typeof indexedDB === 'undefined' || !indexedDB.databases) return
  try {
    const dbs = await indexedDB.databases()
    if (!dbs.some((d) => d.name === LEGACY_DB_NAME)) return

    // Don't overwrite if newDb already has documents
    const docCount = await new Promise<number>((res) => {
      const tx = newDb.transaction('documents', 'readonly')
      const req = tx.objectStore('documents').count()
      req.onsuccess = () => res(req.result)
      req.onerror = () => res(0)
    })
    if (docCount > 0) return

    const legacyDb = await new Promise<IDBDatabase>((res, rej) => {
      const req = indexedDB.open(LEGACY_DB_NAME, 1)
      req.onsuccess = () => res(req.result)
      req.onerror = () => rej(req.error)
    })

    const stores: StoreName[] = ['documents', 'profiles', 'settings', 'generations']
    const available = stores.filter((s) => legacyDb.objectStoreNames.contains(s))
    if (available.length > 0) {
      const legacyTx = legacyDb.transaction(available, 'readonly')
      const newTx = newDb.transaction(stores, 'readwrite')

      for (const store of available) {
        const target = newTx.objectStore(store)
        if (store === 'settings') {
          const getReq = legacyTx.objectStore(store).get('app')
          getReq.onsuccess = () => {
            if (getReq.result !== undefined) target.put(getReq.result, 'app')
          }
        } else {
          const getReq = legacyTx.objectStore(store).getAll()
          getReq.onsuccess = () => {
            if (Array.isArray(getReq.result)) {
              for (const item of getReq.result) target.put(item)
            }
          }
        }
      }

      await new Promise<void>((res) => {
        newTx.oncomplete = () => res()
        newTx.onerror = () => res()
      })
    }
    legacyDb.close()
  } catch {
    // Non-fatal if legacy migration fails
  }
}

/**
 * v1 -> v2 data migration: backfill StoryDoc fields that documents written by
 * version 1 may be missing. The app tolerates absent fields at runtime, but
 * normalizing them here means persisted rows match the current schema and the
 * editor's `for (const n of doc.worldNotes)` loops can never hit undefined.
 * Runs inside onupgradeneeded on the versionchange transaction (never await).
 */
function backfillDocumentsV2(tx: IDBTransaction): void {
  const store = tx.objectStore('documents')
  const req = store.openCursor()
  req.onsuccess = () => {
    const cursor = req.result
    if (!cursor) return
    const doc = cursor.value as Record<string, unknown>
    let changed = false
    if (!Array.isArray(doc.worldNotes)) {
      doc.worldNotes = []
      changed = true
    }
    if (!Array.isArray(doc.characters)) {
      doc.characters = []
      changed = true
    }
    if (typeof doc.tone !== 'string') {
      doc.tone = ''
      changed = true
    }
    if (doc.contextOverride === undefined) {
      doc.contextOverride = null
      changed = true
    }
    if (doc.chapters === undefined) {
      doc.chapters = null
      changed = true
    }
    if (typeof doc.createdAt !== 'number') {
      doc.createdAt = Date.now()
      changed = true
    }
    if (typeof doc.updatedAt !== 'number') {
      doc.updatedAt = doc.createdAt as number
      changed = true
    }
    if (changed) cursor.update(doc)
    cursor.continue()
  }
}

/**
 * v1 -> v2 data migration: backfill AppSettings fields that a version-1 settings
 * row may be missing, mirroring the defaults in App.svelte.
 */
function backfillSettingsV2(tx: IDBTransaction): void {
  const store = tx.objectStore('settings')
  const req = store.get('app')
  req.onsuccess = () => {
    const saved = req.result as Record<string, unknown> | undefined
    if (!saved || typeof saved !== 'object') return
    let changed = false
    if (typeof saved.theme !== 'string') {
      saved.theme = 'abyss'
      changed = true
    }
    if (typeof saved.fontSize !== 'string') {
      saved.fontSize = 'md'
      changed = true
    }
    if (typeof saved.measure !== 'string') {
      saved.measure = 'normal'
      changed = true
    }
    if (typeof saved.fontFamily !== 'string') {
      saved.fontFamily = 'serif'
      changed = true
    }
    if (typeof saved.replyLength !== 'number') {
      saved.replyLength = 1024
      changed = true
    }
    if (typeof saved.rating !== 'number') {
      saved.rating = 0
      changed = true
    }
    if (saved.outlineOpen === undefined) {
      saved.outlineOpen = true
      changed = true
    }
    if (saved.outlineWidth === undefined) {
      saved.outlineWidth = 256
      changed = true
    }
    if (changed) store.put(saved, 'app')
  }
}

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = (event) => {
      const db = req.result
      const tx = req.transaction!
      const oldVersion = event.oldVersion

      // v0 -> v1: initial schema.
      if (oldVersion < 1) {
        db.createObjectStore('documents', { keyPath: 'id' })
        db.createObjectStore('profiles', { keyPath: 'id' })
        db.createObjectStore('settings')
        db.createObjectStore('generations', { keyPath: 'id' })
      }

      // v1 -> v2: revision-history logs (keyed out-of-line by scope
      // `${docId}:${chapterId ?? '_'}`) plus a one-time backfill of fields that
      // version-1 rows may be missing. The backfill is skipped on a fresh install
      // (oldVersion 0), where the stores are created empty just above.
      if (oldVersion < 2) {
        if (!db.objectStoreNames.contains('revisions')) db.createObjectStore('revisions')
        if (oldVersion >= 1) {
          backfillDocumentsV2(tx)
          backfillSettingsV2(tx)
        }
      }

      // Future versions: add another `if (oldVersion < N)` step here and bump
      // DB_VERSION. Schema changes go in the step; data changes belong in a
      // backfill helper run on the versionchange transaction (never await inside).
    }
    req.onsuccess = async () => {
      const db = req.result
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      try {
        await migrateLegacyDB(db)
      } catch {}
      resolve(db)
    }
    req.onerror = () => {
      dbPromise = null
      reject(req.error ?? new Error('Failed to open IndexedDB'))
    }
  })
  return dbPromise
}

export async function requestPersistentStorage(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist()
    }
  } catch {
    /* ignore */
  }
}

function run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode)
        const req = fn(t.objectStore(store))
        req.onsuccess = () => resolve(req.result as T)
        req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
      }),
  )
}

export function idbPut(store: StoreName, value: unknown, key?: IDBValidKey): Promise<IDBValidKey> {
  return run(store, 'readwrite', (s) => (key === undefined ? s.put(value) : s.put(value, key)))
}

export function idbPutMany(store: StoreName, items: unknown[]): Promise<void> {
  if (items.length === 0) return Promise.resolve()
  return openDB().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite')
        const s = tx.objectStore(store)
        for (const item of items) s.put(item)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB batch write failed'))
      }),
  )
}

export function idbDeleteMany(store: StoreName, keys: IDBValidKey[]): Promise<void> {
  if (keys.length === 0) return Promise.resolve()
  return openDB().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite')
        const s = tx.objectStore(store)
        for (const k of keys) s.delete(k)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB batch delete failed'))
      }),
  )
}

export function idbGetAll<T>(store: StoreName): Promise<T[]> {
  return run<T[]>(store, 'readonly', (s) => s.getAll())
}

export function idbGet<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
  return run<T | undefined>(store, 'readonly', (s) => s.get(key))
}

export function idbDelete(store: StoreName, key: IDBValidKey): Promise<undefined> {
  return run(store, 'readwrite', (s) => s.delete(key))
}

