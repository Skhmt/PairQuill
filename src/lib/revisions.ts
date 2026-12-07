// Revision-history snapshots, persisted to IndexedDB next to the documents.
// One log record per scope (a story, or a single chapter of a story) holding a
// capped list of full-text snapshots, newest first.

import { idbDelete, idbDeleteMany, idbGet, idbGetAll, idbPut } from './idb'
import { uid, wordCount } from './format'

/** Max snapshots kept per story/chapter scope (newest first). */
export const MAX_REVISIONS = 50

/** Snapshots whose word count differs from the newest one by less than this are noise, not revisions. */
const MIN_WORD_DELTA = 2

export interface RevisionSnapshot {
  id: string
  ts: number
  content: string
  words: number
  /** Human-readable origin shown in the history panel ("Manual edit", an op label, "Restore"). */
  label: string
}

export interface RevisionLog {
  /** `${docId}:${chapterId ?? '_'}` — the IndexedDB key of this log. */
  scope: string
  docId: string
  chapterId: string | null
  /** Newest first, capped at MAX_REVISIONS. */
  revisions: RevisionSnapshot[]
}

/** IndexedDB scope key for a story, or a specific chapter of one. */
export function revisionScope(docId: string, chapterId: string | null): string {
  return `${docId}:${chapterId ?? '_'}`
}

export async function loadRevisionLog(scope: string): Promise<RevisionLog | null> {
  return (await idbGet<RevisionLog>('revisions', scope)) ?? null
}

/**
 * Record a snapshot unless it is identical (or trivially different) to the newest
 * one for the scope. Returns true when a revision was actually written.
 */
export async function recordRevision(
  docId: string,
  chapterId: string | null,
  content: string,
  label: string,
): Promise<boolean> {
  const scope = revisionScope(docId, chapterId)
  const log: RevisionLog =
    (await loadRevisionLog(scope)) ?? { scope, docId, chapterId, revisions: [] }
  const newest = log.revisions[0]
  const words = wordCount(content)
  if (newest && newest.content === content) return false
  if (newest && Math.abs(words - newest.words) < MIN_WORD_DELTA) return false
  log.revisions.unshift({ id: uid(), ts: Date.now(), content, words, label })
  if (log.revisions.length > MAX_REVISIONS) log.revisions.length = MAX_REVISIONS
  await idbPut('revisions', log, scope)
  return true
}

export async function clearRevisionLog(scope: string): Promise<void> {
  await idbDelete('revisions', scope)
}

/** Drop every revision log belonging to a story (including its per-chapter scopes). */
export async function deleteDocRevisions(docId: string): Promise<void> {
  const prefix = `${docId}:`
  const all = await idbGetAll<RevisionLog>('revisions')
  const doomed = all.filter((l) => l.scope.startsWith(prefix)).map((l) => l.scope)
  if (doomed.length > 0) await idbDeleteMany('revisions', doomed)
}