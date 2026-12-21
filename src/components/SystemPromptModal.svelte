<script lang="ts">
import type { ContentRating, ServerProfile, StoryDoc } from '../lib/types'
import { DEFAULT_SYSTEM_TEMPLATE, buildChapterContext, renderSystemPrompt } from '../lib/prompts'
import { estimateTokens } from '../lib/tokens'

let {
  open,
  onClose,
  template,
  doc,
  profile,
  rating,
  onSave,
}: {
  open: boolean
  onClose: () => void
  /** Currently saved app-level system prompt template ('' = built-in default). */
  template: string
  doc: StoryDoc | null
  profile: ServerProfile | null
  rating: ContentRating
  /** Persist the normalized template ('' resets to built-in default). */
  onSave: (tpl: string) => void
} = $props()

const PLACEHOLDERS: { token: string; desc: string }[] = [
  { token: '{world_notes}', desc: 'World notes for the active story' },
  { token: '{characters}', desc: 'Character cards for the active story' },
  { token: '{tone}', desc: 'Tone and style notes for the active story' },
  { token: '{rating}', desc: 'Content rating guidance (auto-appended if omitted)' },
  { token: '{chapters}', desc: 'Other chapter summaries when enabled (auto-appended if omitted)' },
]

const EMPTY_DOC: StoryDoc = {
  id: '',
  title: '',
  content: '',
  createdAt: 0,
  updatedAt: 0,
  worldNotes: [],
  characters: [],
  tone: '',
  contextOverride: null,
}

let dlg: HTMLDialogElement | undefined = $state()
let textareaEl: HTMLTextAreaElement | undefined = $state()
let activeTab = $state<'edit' | 'preview'>('edit')
let draft = $state('')

$effect(() => {
  // showModal()/close() (not the `open` property) so Escape closes it natively.
  if (dlg && dlg.open !== open) {
    if (open) {
      draft = template.trim() ? template : (profile?.systemPromptTemplate.trim() || DEFAULT_SYSTEM_TEMPLATE)
      activeTab = 'edit'
      dlg.showModal()
    } else {
      dlg.close()
    }
  }
})

const isDefault = $derived(!draft.trim() || draft.trim() === DEFAULT_SYSTEM_TEMPLATE.trim())

const previewText = $derived.by(() => {
  const targetDoc = doc ?? EMPTY_DOC
  const chapterCtx = doc ? buildChapterContext(doc) : undefined
  return renderSystemPrompt(profile, targetDoc, rating, chapterCtx, draft)
})

const previewTokens = $derived(estimateTokens(previewText))

function insertPlaceholder(token: string) {
  const el = textareaEl
  if (!el) {
    draft += (draft && !draft.endsWith('\n') && !draft.endsWith(' ') ? ' ' : '') + token
    return
  }
  const start = el.selectionStart ?? draft.length
  const end = el.selectionEnd ?? start
  draft = draft.slice(0, start) + token + draft.slice(end)
  requestAnimationFrame(() => {
    el.focus()
    const pos = start + token.length
    el.setSelectionRange(pos, pos)
  })
}

function resetToDefault() {
  draft = DEFAULT_SYSTEM_TEMPLATE
  activeTab = 'edit'
}

function handleSave() {
  const normalized = !draft.trim() || draft.trim() === DEFAULT_SYSTEM_TEMPLATE.trim() ? '' : draft
  onSave(normalized)
}
</script>

<dialog class="modal" aria-label="System prompt" bind:this={dlg} onclose={onClose}>
  <div class="modal-box flex max-h-[85dvh] min-h-[min(460px,68dvh)] w-full max-w-3xl flex-col overflow-hidden">
    <div class="mb-1 flex shrink-0 items-center gap-2">
      <h3 class="text-lg font-bold"><i class="fa-solid fa-scroll mr-2 text-primary"></i>System prompt</h3>
      <span class={`badge badge-xs ${isDefault ? 'badge-ghost' : 'badge-primary badge-outline'}`}>
        {isDefault ? 'Default' : 'Custom'}
      </span>
      <span class="flex-1"></span>
      <button type="button" class="btn btn-ghost btn-sm" title="Close (Esc)" onclick={onClose}>
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>

    <p class="mb-3 shrink-0 text-xs opacity-60">
      App preference shared across all stories — not saved inside individual story files.
    </p>

    <div class="tabs tabs-box mb-3 shrink-0" role="tablist">
      <button type="button" class="tab" role="tab" aria-selected={activeTab === 'edit'} onclick={() => (activeTab = 'edit')}>
        Edit
      </button>
      <button type="button" class="tab" role="tab" aria-selected={activeTab === 'preview'} onclick={() => (activeTab = 'preview')}>
        Preview
      </button>
    </div>

    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto pr-1" role="tabpanel">
      {#if activeTab === 'edit'}
        <textarea
          bind:this={textareaEl}
          class="editor-mono textarea textarea-bordered min-h-[220px] w-full flex-1 resize-y text-sm leading-relaxed"
          aria-label="System prompt template"
          placeholder={DEFAULT_SYSTEM_TEMPLATE}
          value={draft}
          oninput={(e) => (draft = (e.target as HTMLTextAreaElement).value)}
        ></textarea>

        <div class="mt-3 shrink-0 space-y-2">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="mr-1 text-[11px] font-medium opacity-60">Placeholders:</span>
            {#each PLACEHOLDERS as p (p.token)}
              <button
                type="button"
                class="btn btn-ghost btn-xs h-auto min-h-0 border border-base-300 bg-base-200 px-2 py-0.5 font-mono text-[11px] font-normal hover:border-primary/50"
                title={p.desc}
                onclick={() => insertPlaceholder(p.token)}
              >
                {p.token}
              </button>
            {/each}
          </div>
          <p class="text-[11px] leading-relaxed opacity-50">
            Click a placeholder to insert it at the cursor. <code class="rounded bg-base-300 px-1">{'{rating}'}</code> is always appended if omitted, <code class="rounded bg-base-300 px-1">{'{chapters}'}</code> is appended when chapter summaries are enabled, and an anti-echo directive is appended when story notes are present.
          </p>
        </div>
      {:else}
        <div class="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs opacity-60">
          <span>
            {#if doc}
              Rendered for <strong class="font-medium text-base-content">{doc.title || 'Untitled story'}</strong>
            {:else}
              No story open — showing preview with empty story notes.
            {/if}
          </span>
          <span class="tabular-nums">~{previewTokens.toLocaleString()} tokens</span>
        </div>
        <pre class="editor-mono min-h-[220px] flex-1 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-base-300 bg-base-200/60 p-3 text-sm leading-relaxed">{previewText}</pre>
      {/if}
    </div>

    <div class="modal-action mt-3 shrink-0 flex-wrap items-center justify-between gap-2">
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        disabled={isDefault}
        onclick={resetToDefault}
      >
        <i class="fa-solid fa-rotate-left mr-1"></i>Reset to default
      </button>
      <div class="flex items-center gap-2">
        <button type="button" class="btn btn-ghost" onclick={onClose}>Cancel</button>
        <button type="button" class="btn btn-primary" onclick={handleSave}>Save</button>
      </div>
    </div>
  </div>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <form method="dialog" class="modal-backdrop" onclick={onClose}><button>close</button></form>
</dialog>
