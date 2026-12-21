// Core data types for PairQuill. Everything is persisted to IndexedDB (see idb.ts).

export interface WorldNote {
  id: string
  title: string
  content: string
}

export interface CharacterCard {
  id: string
  name: string
  description: string
}

export interface SamplingParams {
  temperature: number
  topP: number
  maxTokens: number
  stopSequences: string[]
}

/** Content rating for generated prose, set by the top-bar slider: 0 = SFW, 1 = romance/softcore, 2 = explicit/hardcore. */
export type ContentRating = 0 | 1 | 2

/** The three content-rating stops of the top-bar slider, in order. */
export const RATING_LEVELS: { id: ContentRating; label: string }[] = [
  { id: 0, label: 'Safe' },
  { id: 1, label: 'Suggestive' },
  { id: 2, label: 'Explicit' },
]

/** Clamp an arbitrary number to a valid content rating (guards hand-edited settings). */
export function clampRating(v: number): ContentRating {
  return v <= 0 ? 0 : v >= 2 ? 2 : 1
}

/** A saved LLM endpoint (llama.cpp, LM Studio, KoboldCpp, Unsloth Desktop, cloud OpenAI-compatible...). */
export interface ServerProfile {
  id: string
  name: string
  /** OpenAI-compatible API root, e.g. http://127.0.0.1:8888 (a trailing /v1 is appended if missing) */
  baseUrl: string
  apiKey: string
  modelId: string
  systemPromptTemplate: string
  params: SamplingParams
}

export interface ModelInfo {
  id: string
  contextLength?: number
  loaded?: boolean
}

/** Outcome of a model-list refresh — lets callers show inline feedback (App toasts errors itself). */
export type RefreshResult = { ok: true; count: number } | { ok: false; message: string }

/** One chapter of a story. Identity is `id`; `title` and the display number are cosmetic. */
export interface Chapter {
  id: string
  title: string
  content: string
  summary?: string
  summaryUpdatedAt?: number
  summarySource?: 'auto' | 'manual'
  summaryStale?: boolean
}

/** A story document with its per-document side-channel data. */
export interface StoryDoc {
  id: string
  title: string
  content: string
  createdAt: number
  updatedAt: number
  worldNotes: WorldNote[]
  characters: CharacterCard[]
  tone: string
  /** Manual override of the model's reported context length (tokens). null = auto. */
  contextOverride: number | null
  /** Optional chapter list; absent/null means legacy single-content story. */
  chapters?: Chapter[] | null
  /** Currently selected chapter id when chaptered. */
  activeChapterId?: string | null
  /** View mode when chaptered ('chapter' = edit active chapter, 'story' = read-only full story). */
  viewMode?: 'chapter' | 'story'
  /** Whether summaries of non-current chapters are injected into the system prompt. */
  includeChapterSummaries?: boolean
}

export type OpKind = 'expand' | 'condense' | 'grammar' | 'custom' | 'continue' | 'instruct' | 'retry'

export interface GenerationRecord {
  id: string
  ts: number
  docId: string
  model: string
  op: OpKind
  instruction: string
  params: SamplingParams
  systemPrompt: string
  output: string
  promptTokens?: number
  completionTokens?: number
  chapterId?: string
  chapterTitle?: string
}

/** DaisyUI preset themes offered by the top-bar Theme picker (kept in sync with app.css). */
export const THEMES = ['abyss', 'dim', 'caramellatte', 'corporate', 'retro', 'silk', 'valentine'] as const
export type ThemeName = (typeof THEMES)[number]

export interface AppSettings {
  theme: ThemeName
  activeProfileId: string | null
  activeDocId: string | null
  fontSize: 'sm' | 'md' | 'lg'
  measure: 'narrow' | 'normal' | 'wide'
  /** Editor font family (persisted). */
  fontFamily: 'serif' | 'sans' | 'mono'
  /** Max length of a generated reply in tokens — top-bar slider (persisted). */
  replyLength: number
  /** Content rating for generated prose — top-bar slider (persisted; legacy saves fall back to the SFW default). */
  rating: ContentRating
  /** Whether the chapter outline sidebar is open (persisted, default true). */
  outlineOpen?: boolean
  /** Width of the chapter outline sidebar in pixels (persisted, default 256). */
  outlineWidth?: number
  /** App-wide custom system prompt template; empty/absent uses DEFAULT_SYSTEM_TEMPLATE. */
  systemPromptTemplate?: string
  /**
   * App-wide post-prompt directive reminding the model not to repeat story notes verbatim.
   * undefined = built-in default, '' = disabled/omitted, non-empty = custom text.
   */
  notesDirective?: string
}

/** Commands the editor executes (insert text / run an op / open a dialog / stop). */
export type EditorCommand =
  | { kind: 'op'; op: OpKind; customInstruction?: string }
  | { kind: 'insert'; text: string }
  | { kind: 'restore'; text: string }
  | { kind: 'stop' }
  | { kind: 'open-custom' }
  | { kind: 'open-instruct' }

export interface GenStats {
  active: boolean
  promptTokens: number
  completionTokens: number
  /** Label of the running op (e.g. "Expand selection"), shown in the top bar. */
  label?: string
  /** Live generation speed in tokens/second (0 until measurable; shown in the status bar). */
  tokPerSec?: number
  /** True when tokPerSec is based on provider-reported usage instead of a local estimate. */
  tokPerSecExact?: boolean
}

/** Per-section token estimates shown in the Context tab (see tokens.ts computeBudget). */
export interface BudgetBreakdown {
  systemTokens: number
  worldTokens: number
  characterTokens: number
  summaryTokens: number
  storyTokens: number
  reserveTokens: number
  storyTrimmed: boolean
}
