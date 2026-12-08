// End-to-end verification for the IndexedDB upgrade path:
// seeds a version-1 database (old schema, rows missing the v2-era fields), loads
// the app, and confirms it upgrades in place to version 2 — creating the
// `revisions` store, backfilling the missing fields, and preserving existing data.

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const results = []
const pageErrors = []
const check = (name, ok, extra = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`)
}

const hardStop = setTimeout(() => {
  console.error('GLOBAL TIMEOUT')
  process.exit(3)
}, 60_000)

try {
  const browser = await chromium.launch({ channel: 'msedge' })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => {
    // Ignore ServiceWorker registration failures — the PWA plugin injects registerSW.js
    // which cannot register under file:// (origin is null). Not a real app error.
    if (/Failed to register a ServiceWorker/i.test(e.message)) return
    pageErrors.push(e.message)
    console.error('[pageerror]', e.message)
  })

  // Seed a version-1 database before the app bundle runs, simulating a workspace
  // written by an older PairQuill: only the four base stores, and a story/settings
  // row that is missing the fields version 2 relies on. addInitScript awaits the
  // returned promise, so the seed is committed before the app opens the database.
  await page.addInitScript(() => {
    return new Promise((resolve) => {
      const r = indexedDB.open('pairquill', 1)
      r.onupgradeneeded = () => {
        const d = r.result
        for (const [name, keyPath] of [
          ['documents', 'id'],
          ['profiles', 'id'],
          ['settings', null],
          ['generations', 'id'],
        ]) {
          if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, keyPath ? { keyPath } : {})
        }
      }
      r.onsuccess = () => {
        const db = r.result
        const tx = db.transaction(['documents', 'settings'], 'readwrite')
        tx.objectStore('documents').put({
          id: 'old-doc',
          title: 'Old Story',
          content: 'Body written by version 1.',
          // intentionally missing: worldNotes, characters, tone, contextOverride, chapters
        })
        tx.objectStore('settings').put(
          {
            theme: 'abyss',
            activeProfileId: null,
            activeDocId: 'old-doc',
            fontSize: 'md',
            measure: 'normal',
            fontFamily: 'serif',
            // intentionally missing: replyLength, rating, outlineOpen, outlineWidth
          },
          'app',
        )
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => {
          db.close()
          resolve()
        }
      }
      r.onerror = () => resolve()
    })
  })

  await page.goto('file:///' + path.join(root, 'dist', 'index.html').replace(/\\/g, '/'))
  await page.waitForSelector('footer')
  await page.waitForTimeout(800)

  // The app should have loaded the upgraded doc and rendered its content.
  const ta = page.locator('textarea[placeholder^="Start writing"]')
  const editorText = (await ta.count()) > 0 ? await ta.first().inputValue() : ''
  check(
    '1. Upgrade: app loads and renders the version-1 story after upgrading',
    editorText.includes('Body written by version 1.'),
    JSON.stringify(editorText.slice(0, 80)),
  )

  // Inspect the database the app just upgraded. Opening without a version reads the
  // current schema without firing onupgradeneeded.
  const dbState = await page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('pairquill')
      r.onsuccess = () => res(r.result)
      r.onerror = () => rej(r.error)
    })
    const version = db.version
    const hasRevisions = db.objectStoreNames.contains('revisions')
    const doc = await new Promise((res) => {
      const tx = db.transaction('documents', 'readonly')
      const req = tx.objectStore('documents').get('old-doc')
      req.onsuccess = () => res(req.result)
      req.onerror = () => res(null)
    })
    const settings = await new Promise((res) => {
      const tx = db.transaction('settings', 'readonly')
      const req = tx.objectStore('settings').get('app')
      req.onsuccess = () => res(req.result)
      req.onerror = () => res(null)
    })
    db.close()
    return { version, hasRevisions, doc, settings }
  })

  check('2. Upgrade: database version bumped to 2', dbState.version === 2, `version=${dbState.version}`)
  check('3. Upgrade: revisions store created', dbState.hasRevisions === true)
  check(
    '4. Upgrade: version-1 story preserved',
    dbState.doc != null && dbState.doc.content === 'Body written by version 1.',
    JSON.stringify(dbState.doc?.content),
  )
  check(
    '5. Upgrade: story fields backfilled',
    dbState.doc != null &&
      Array.isArray(dbState.doc.worldNotes) &&
      Array.isArray(dbState.doc.characters) &&
      typeof dbState.doc.tone === 'string' &&
      dbState.doc.contextOverride === null &&
      dbState.doc.chapters === null &&
      typeof dbState.doc.createdAt === 'number' &&
      typeof dbState.doc.updatedAt === 'number',
    JSON.stringify(dbState.doc),
  )
  check(
    '6. Upgrade: settings fields backfilled',
    dbState.settings != null &&
      typeof dbState.settings.replyLength === 'number' &&
      typeof dbState.settings.rating === 'number' &&
      typeof dbState.settings.outlineOpen === 'boolean' &&
      typeof dbState.settings.outlineWidth === 'number',
    JSON.stringify(dbState.settings),
  )
  check('No uncaught pageerrors', pageErrors.length === 0, pageErrors.join('; '))

  await browser.close()
} finally {
  clearTimeout(hardStop)
}

const failed = results.filter((r) => !r.ok)
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length === 0 ? 0 : 1)