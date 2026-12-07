<script lang="ts">
// Revision-history panel (opened from the top-bar menu): lists automatic text
// snapshots for the active story/chapter, shows a word-level diff of what each
// one changed, and can restore any of them back into the editor.

import { diffWords } from '../lib/diff'
import { clearRevisionLog, loadRevisionLog, type RevisionLog } from '../lib/revisions'

let {
  open,
  onClose,
  /** IndexedDB scope key of the revision log to show; null = nothing tracked right now. */
  scope,
  /** Hand the selected revision's text back to App, which routes it to the editor. */
  onRestore,
}: {
  open: boolean
  onClose: () => void
  scope: string | null
  onRestore: (text: string) => void
} = $props()

let dlg: HTMLDialogElement | undefined = $state()
$effect(() => {
  // showModal()/close() (not the `open` property) so Escape closes it natively.
  if (dlg && dlg.open !== open) (open ? dlg.showModal() : dlg.close())
})

let log = $state<RevisionLog | null>(null)
let selectedId = $state<string | null>(null)
let confirmingClear = $state(false)

$effect(() => {
  if (!open) return
  confirmingClear = false
  void reload()
})

async function reload() {
  if (!scope) {
    log = null
    selectedId = null
    return
  }
  log = await loadRevisionLog(scope)
  // Keep the current selection when it still exists, else jump to the newest revision.
  if (log && log.revisions.length > 0 && !log.revisions.some((r) => r.id === selectedId)) {
    selectedId = log.revisions[0].id
  }
}

const revisions = $derived(log?.revisions ?? [])
const selectedIdx = $derived(selectedId ? revisions.findIndex((r) => r.id === selectedId) : -1)
const selected = $derived(selectedIdx >= 0 ? revisions[selectedIdx] : null)
/** The revision directly older than the selected one — the diff baseline. */
const older = $derived(
  selectedIdx >= 0 && selectedIdx < revisions.length - 1 ? revisions[selectedIdx + 1] : null,
)
/** Word-level changes the selected revision introduced on top of the older one. */
const diffOps = $derived(selected ? diffWords(older?.content ?? '', selected.content) : [])

function fmtTime(ts: number): string {
  const d = new Date(ts)
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function deltaWords(idx: number): number {
  const rev = revisions[idx]
  const prev = revisions[idx + 1]
  return rev.words - (prev?.words ?? 0)
}

function labelIcon(label: string): string {
  if (label === 'Restore') return 'fa-clock-rotate-left'
  if (label === 'Manual edit') return 'fa-pen'
  return 'fa-wand-magic-sparkles'
}

async function clearAll() {
  if (!scope) return
  await clearRevisionLog(scope)
  log = null
  selectedId = null
  confirmingClear = false
}
</script>

<dialog class="modal" bind:this={dlg} onclose={onClose}>
  <div class="modal-box flex max-h-[85dvh] w-full max-w-4xl flex-col overflow-hidden p-0">
    <div class="flex shrink-0 items-center gap-2 border-b border-base-300 px-4 py-3">
      <h3 class="text-lg font-bold"><i class="fa-solid fa-clock-rotate-left mr-2 text-primary"></i>Revision history</h3>
      <span class="ml-1 text-[11px] opacity-50 max-sm:hidden">Snapshots are taken automatically while you write.</span>
      <span class="flex-1"></span>
      {#if revisions.length > 0}
        {#if confirmingClear}
          <button class="btn btn-xs btn-error" onclick={() => void clearAll()}>Clear all — sure?</button>
          <button class="btn btn-xs btn-ghost" onclick={() => (confirmingClear = false)}>Cancel</button>
        {:else}
          <button
            class="btn btn-ghost btn-xs opacity-60 hover:opacity-100"
            title="Delete all revisions for this story/chapter"
            onclick={() => (confirmingClear = true)}
          >
            <i class="fa-solid fa-trash-can"></i>
          </button>
        {/if}
      {/if}
      <button class="btn btn-ghost btn-sm btn-circle" title="Close" onclick={onClose}>
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
    <div class="flex min-h-0 flex-1 max-sm:flex-col">
      <!-- Revision list -->
      <div class="w-full shrink-0 overflow-y-auto border-base-300 max-sm:max-h-44 max-sm:border-b sm:w-72 sm:border-r">
        {#if revisions.length === 0}
          <p class="p-4 text-sm leading-relaxed opacity-60">
            No revisions yet. PairQuill snapshots the text automatically — pause writing for a few seconds (or finish a generation) and a checkpoint will appear here.
          </p>
        {:else}
          <ul>
            {#each revisions as rev, i (rev.id)}
              <li>
                <button
                  class="flex w-full items-start gap-2.5 px-3 py-2 text-left text-sm hover:bg-base-200 {rev.id === selectedId ? 'bg-base-200' : ''}"
                  onclick={() => (selectedId = rev.id)}
                >
                  <i class="fa-solid {labelIcon(rev.label)} mt-0.5 w-4 shrink-0 text-center opacity-60"></i>
                  <span class="min-w-0 flex-1">
                    <span class="block truncate font-medium">{rev.label}</span>
                    <span class="block text-xs opacity-60">{fmtTime(rev.ts)}</span>
                  </span>
                  <span class="shrink-0 text-xs tabular-nums opacity-60" title="Words added/removed by this revision">
                    {#if deltaWords(i) > 0}+{deltaWords(i).toLocaleString()}{:else if deltaWords(i) < 0}{deltaWords(i).toLocaleString()}{:else}±0{/if}
                  </span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </div>

      <!-- Diff of the selected revision -->
      <div class="flex min-h-0 flex-1 flex-col">
        {#if selected}
          <div class="flex shrink-0 items-center gap-2 border-b border-base-300 px-4 py-2">
            <span class="text-xs opacity-70">
              {fmtTime(selected.ts)} · {selected.words.toLocaleString()} words
            </span>
            <span class="flex-1"></span>
            <span class="text-[11px] opacity-40 max-lg:hidden">Restoring is undoable with Ctrl+Z</span>
            <button class="btn btn-primary btn-sm" onclick={() => onRestore(selected.content)}>
              <i class="fa-solid fa-clock-rotate-left mr-1"></i>Restore
            </button>
          </div>
          <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            <p class="mb-2 text-[11px] opacity-50">
              {#if older}
                Changes from the previous version ({fmtTime(older.ts)})
              {:else}
                First recorded version — everything below counts as added
              {/if}
            </p>
            <div class="editor-serif whitespace-pre-wrap break-words text-sm leading-relaxed">
              {#each diffOps as op}
                {#if op.kind === 'equal'}
                  <span>{op.text}</span>
                {:else if op.kind === 'delete'}
                  <span class="rounded-sm bg-error/15 text-error line-through decoration-error/60">{op.text}</span>
                {:else}
                  <span class="rounded-sm bg-success/15">{op.text}</span>
                {/if}
              {/each}
            </div>
          </div>
        {:else}
          <p class="m-4 text-sm opacity-60">Select a revision on the left to see what it changed.</p>
        {/if}
      </div>
    </div>
  </div>
</dialog>