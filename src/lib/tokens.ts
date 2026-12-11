// Local token estimation fallback (used when the service doesn't report counts)
// plus context budget computation for the visualization bar.

import { wordCount } from './format'

/** Rough heuristic: ~4 chars/token, floored by a word-based estimate (~1.3 tokens/word). */
export function estimateTokens(text: string): number {
  if (!text) return 0
  const words = wordCount(text)
  return Math.max(Math.ceil(text.length / 4), Math.round(words * 1.3))
}

interface ContextBudget {
  max: number
  systemTokens: number
  worldTokens: number
  characterTokens: number
  summaryTokens: number
  storyTokens: number
  reserveTokens: number
  used: number
  /** How many characters of the story tail fit in the remaining window. */
  fitsStoryChars: number
}

export function computeBudget(opts: {
  maxContext: number
  systemPrompt: string
  worldText: string
  characterText: string
  toneText: string
  summaryText?: string
  storyContent: string
  reserveTokens: number
}): ContextBudget {
  const max = Math.max(1, opts.maxContext)
  const systemTokens = estimateTokens(opts.systemPrompt)
  const worldTokens = estimateTokens(opts.worldText + '\n' + opts.toneText)
  const characterTokens = estimateTokens(opts.characterText)
  const summaryTokens = opts.summaryText ? estimateTokens(opts.summaryText) : 0

  const available = Math.max(0, max - systemTokens - worldTokens - characterTokens - summaryTokens - opts.reserveTokens)
  // ~4 chars per token for the tail slice; then re-estimate precisely from the end.
  let fitsStoryChars = Math.floor(available * 4)
  const full = opts.storyContent
  let storyTokens = 0
  if (full.length > fitsStoryChars) {
    const tail = full.slice(full.length - fitsStoryChars)
    storyTokens = estimateTokens(tail)
    // one correction pass: trim a bit more if we overshot
    if (storyTokens > available) {
      fitsStoryChars = Math.floor(fitsStoryChars * (available / Math.max(1, storyTokens)))
      storyTokens = estimateTokens(full.slice(full.length - fitsStoryChars))
    }
  } else {
    storyTokens = estimateTokens(full)
    fitsStoryChars = full.length
  }

  return {
    max,
    systemTokens,
    worldTokens,
    characterTokens,
    summaryTokens,
    storyTokens,
    reserveTokens: opts.reserveTokens,
    used: systemTokens + worldTokens + characterTokens + summaryTokens + storyTokens,
    fitsStoryChars,
  }
}

/**
 * Live generation speed meter (tokens/second). Time is measured from the first
 * streamed token, so prompt-processing latency is excluded; the rate stays 0
 * until enough time has elapsed to be meaningful. Provider-reported usage can
 * override the local token estimate for accuracy.
 */
export interface SpeedMeter {
  /** Record a streamed text delta; returns the current rate. */
  push(text: string): number
  /** Override the accumulated token count with a provider-reported total. */
  setUsage(completionTokens: number): void
  /** Current rate in tokens/second (0 before generation becomes measurable). */
  rate(): number
  /** True once provider-reported usage has replaced the local token estimate. */
  exact(): boolean
}

/** Don't report a rate until at least this much time has elapsed since the first token. */
const RATE_MIN_ELAPSED_MS = 250

export function createSpeedMeter(): SpeedMeter {
  let start = 0
  let tokens = 0
  let rate = 0
  let exact = false
  return {
    push(text: string): number {
      const now = performance.now()
      if (!start) start = now
      tokens += estimateTokens(text)
      const elapsed = now - start
      if (elapsed >= RATE_MIN_ELAPSED_MS) rate = tokens / (elapsed / 1000)
      return rate
    },
    setUsage(completionTokens: number): void {
      if (completionTokens <= 0 || !start) return
      tokens = completionTokens
      exact = true
      const elapsed = performance.now() - start
      if (elapsed >= RATE_MIN_ELAPSED_MS) rate = completionTokens / (elapsed / 1000)
    },
    rate(): number {
      return rate
    },
    exact(): boolean {
      return exact
    },
  }
}

/** The tail of the story that fits in the budget (from the end). */
export function storyTail(content: string, maxChars: number): string {
  if (content.length <= maxChars) return content
  return content.slice(content.length - maxChars)
}
