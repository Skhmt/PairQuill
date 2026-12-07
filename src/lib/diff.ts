// Word-level diff (no external deps) used by the revision-history panel.
// Strategy: strip the common prefix/suffix, then LCS-diff the middle with a
// dynamic program; documents too large for the DP fall back to a plain
// delete+insert of the changed middle so the UI never freezes.

export type DiffKind = 'equal' | 'insert' | 'delete'

export interface DiffOp {
  kind: DiffKind
  /** Consecutive tokens of this kind (whitespace attached, so rendering can be verbatim). */
  text: string
}

/** Cap on DP cells (tokensA × tokensB); above this we skip the LCS and mark the middle as rewritten. */
const MAX_DIFF_CELLS = 1_000_000

/** Split into words with trailing whitespace attached, so joins reproduce the input exactly. */
function tokenize(text: string): string[] {
  return text.match(/\S+\s*/g) ?? []
}

function lcsOps(a: string[], b: string[]): DiffOp[] {
  const n = a.length
  const m = b.length
  // dp[i][j] = LCS length of a[i..] and b[j..], flattened row-major.
  const dp = new Uint32Array((n + 1) * (m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * (m + 1) + j] =
        a[i] === b[j]
          ? dp[(i + 1) * (m + 1) + j + 1] + 1
          : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1])
    }
  }
  const ops: DiffOp[] = []
  const push = (kind: DiffKind, text: string) => {
    if (!text) return
    const last = ops[ops.length - 1]
    if (last && last.kind === kind) last.text += text
    else ops.push({ kind, text })
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push('equal', a[i])
      i++
      j++
    } else if (dp[(i + 1) * (m + 1) + j] >= dp[i * (m + 1) + j + 1]) {
      push('delete', a[i])
      i++
    } else {
      push('insert', b[j])
      j++
    }
  }
  while (i < n) push('delete', a[i++])
  while (j < m) push('insert', b[j++])
  return ops
}

/**
 * Diff `oldText` → `newText` at word granularity. Deletions are tokens only in
 * the old text, insertions only in the new one; concatenating the delete+equal
 * runs reproduces the old text and the equal+insert runs the new one.
 */
export function diffWords(oldText: string, newText: string): DiffOp[] {
  const a = tokenize(oldText)
  const b = tokenize(newText)
  // Common prefix/suffix first — real edits touch a small region of a big doc.
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)

  const ops: DiffOp[] = []
  if (start > 0) ops.push({ kind: 'equal', text: a.slice(0, start).join('') })
  if (midA.length * midB.length > MAX_DIFF_CELLS) {
    // Too big for the DP — show the middle as a wholesale rewrite.
    if (midA.length > 0) ops.push({ kind: 'delete', text: midA.join('') })
    if (midB.length > 0) ops.push({ kind: 'insert', text: midB.join('') })
  } else {
    for (const op of lcsOps(midA, midB)) {
      const last = ops[ops.length - 1]
      if (last && last.kind === op.kind) last.text += op.text
      else ops.push(op)
    }
  }
  if (endA < a.length) {
    const tail = a.slice(endA).join('')
    const last = ops[ops.length - 1]
    if (last && last.kind === 'equal') last.text += tail
    else ops.push({ kind: 'equal', text: tail })
  }
  return ops
}