// OpenAI-compatible chat client: model listing + SSE streaming completions.
// Works with llama.cpp, LM Studio, KoboldCpp, Unsloth Desktop, vLLM, cloud APIs...

import type { ModelInfo, SamplingParams } from './types'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

interface StreamCallbacks {
  /** Called for each streamed content delta (already filtered to visible text). */
  onToken: (text: string) => void
  /** Some servers report usage in the final chunk. */
  onUsage?: (usage: { prompt_tokens?: number; completion_tokens?: number }) => void
}

function isLocalHost(hostAndPath: string): boolean {
  const authority = hostAndPath.split('/')[0].toLowerCase()
  const host = authority.startsWith('[')
    ? authority.slice(1, authority.indexOf(']') > 0 ? authority.indexOf(']') : undefined)
    : authority.split(':')[0]
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0' || host.endsWith('.local')) {
    return true
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host)
  if (!m) return false
  const a = Number(m[1])
  const b = Number(m[2])
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
}

function normalizeBaseUrl(base: string): string {
  let u = base.trim().replace(/\/+$/, '')
  if (!u) return ''
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(u)
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase()
    if (scheme !== 'http' && scheme !== 'https') {
      throw new Error(`Unsupported URL scheme "${scheme}://" — only http:// and https:// are allowed.`)
    }
  } else {
    u = `${isLocalHost(u) ? 'http' : 'https'}://${u}`
  }
  // The Base URL field implies a /v1 root (the input shows a "/v1" suffix), but
  // tolerate URLs that already include it.
  if (!u.toLowerCase().endsWith('/v1')) u += '/v1'
  return u
}

function authHeaders(apiKey: string): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey && apiKey.trim()) h.Authorization = `Bearer ${apiKey.trim()}`
  return h
}

/** True for user-driven cancellations (AbortController), which must propagate untouched. */
function isAbortError(err: unknown): boolean {
  return (
    (err instanceof Error || (typeof DOMException !== 'undefined' && err instanceof DOMException)) &&
    (err as { name?: string }).name === 'AbortError'
  )
}

/** Host portion of a URL for error messages ("" when unparseable). */
function urlHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

/**
 * Turn a raw fetch() rejection into an actionable message. Browsers deliberately
 * hide the underlying cause of network failures — a CORS block, a refused
 * connection and a DNS miss all surface as the same opaque "Failed to fetch"
 * TypeError — so we infer the likely causes from the URL and the page's origin.
 */
function friendlyNetworkError(err: unknown, url: string): Error {
  if (isAbortError(err)) return err as Error

  const raw = err instanceof Error ? err.message : String(err)
  if (/invalid url|failed to (parse|construct)/i.test(raw)) {
    return new Error(`"${url}" could not be parsed as a URL — check the Base URL for typos.`)
  }

  let host = urlHost(url)
  let protocol = ''
  try {
    protocol = new URL(url).protocol
  } catch {
    /* unparseable — fall through with the raw value */
  }
  if (!host) host = url

  const pageProtocol = typeof location !== 'undefined' ? location.protocol : ''
  const localTarget = protocol === 'http:' && isLocalHost(host)

  const lines = [
    `Could not reach ${host}.`,
    '',
    'The browser refused the request. Most likely causes:',
    '• The server is not running, or the address/port is wrong.',
    '• The server did not send CORS headers, so the browser blocked the response. Enable CORS in the server settings (for example OLLAMA_ORIGINS=* for Ollama), or serve the app from the same origin as the API.',
  ]
  if (pageProtocol === 'https:' && protocol === 'http:' && !localTarget) {
    lines.push('• Mixed content: an HTTPS page cannot call a plain-HTTP server.')
  }
  if (pageProtocol === 'file:') {
    lines.push(
      '• PairQuill was opened directly from disk (file://), which most servers reject. Serve it over http(s) instead.',
    )
  }
  return new Error(`${lines.join('\n')}\nBrowser reported: ${raw}`)
}

/** Format a non-2xx HTTP error, tolerating empty bodies. */
function httpErrorMessage(status: number, body: string): string {
  const text = body.trim()
  if (!text) return `HTTP ${status} — the server returned no error details.`
  return `HTTP ${status}: ${text.slice(0, 1000)}`
}

/**
 * fetch() that converts network-level failures (server down, CORS block, bad
 * URL) into actionable errors instead of the browser's opaque TypeError.
 */
async function apiFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (err) {
    throw friendlyNetworkError(err, url)
  }
}

export async function listModels(baseUrl: string, apiKey: string): Promise<ModelInfo[]> {
  const url = `${normalizeBaseUrl(baseUrl)}/models`
  const res = await apiFetch(url, {
    headers: authHeaders(apiKey),
    referrerPolicy: 'no-referrer',
  })
  if (!res.ok) throw new Error(httpErrorMessage(res.status, await safeText(res)))
  const text = await safeText(res)
  let json: { data?: Array<Record<string, unknown>> }
  try {
    json = JSON.parse(text)
  } catch {
    // A 200 with non-JSON usually means a web page, captive portal or proxy
    // answered instead of the API — point that out instead of crashing.
    throw new Error(
      `The response from ${urlHost(url) || url} was not valid JSON — the URL may point at a web page or proxy instead of the API. Received: ${text.slice(0, 160) || '(empty body)'}`,
    )
  }
  const data = Array.isArray(json.data) ? json.data : []
  return data.map((m) => ({
    id: String(m.id ?? ''),
    contextLength: typeof m.context_length === 'number' ? (m.context_length as number)
      : typeof m.max_context_length === 'number' ? (m.max_context_length as number)
      : undefined,
    loaded: m.loaded === true,
  })).filter((m) => m.id)
}

interface StreamResult {
  text: string
  promptTokens?: number
  completionTokens?: number
}

/**
 * Stream a chat completion. Returns the full generated text.
 * Throws on HTTP errors, network failures (server down, CORS block) or a lost
 * connection; aborts reject with an AbortError.
 */
export async function chatStream(
  baseUrl: string,
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  params: SamplingParams,
  signal: AbortSignal,
  cb: StreamCallbacks,
): Promise<StreamResult> {
  const body: Record<string, unknown> = { model, messages, stream: true }
  if (typeof params.temperature === 'number' && Number.isFinite(params.temperature)) body.temperature = params.temperature
  if (typeof params.topP === 'number' && Number.isFinite(params.topP)) body.top_p = params.topP
  if (params.maxTokens > 0) body.max_tokens = params.maxTokens
  // Guard: profiles saved by older app versions may lack stopSequences.
  const stops = Array.isArray(params.stopSequences) ? params.stopSequences : []
  if (stops.length > 0) body.stop = stops

  const endpoint = `${normalizeBaseUrl(baseUrl)}/chat/completions`
  if (import.meta.env.DEV) {
    console.groupCollapsed(`[LLM] → Request (${model})`)
    console.log('Endpoint:', endpoint)
    console.log('Payload:', body)
    console.groupEnd()
  }

  const res = await apiFetch(endpoint, {
    method: 'POST',
    headers: authHeaders(apiKey),
    referrerPolicy: 'no-referrer',
    body: JSON.stringify(body),
    signal,
  })

  if (!res.ok || !res.body) {
    // Keep a generous slice of the server's error body — rate-limit and quota
    // messages are long, and the UI now shows them in a wrapping box.
    const errText = await safeText(res)
    if (import.meta.env.DEV) {
      console.error(`[LLM] ← Error (${model}): HTTP ${res.status}`, errText)
    }
    throw new Error(httpErrorMessage(res.status, errText))
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let full = ''
  let reasoning = ''
  let finishReason: string | undefined
  let promptTokens: number | undefined
  let completionTokens: number | undefined

  const handleLine = (raw: string): boolean => {
    const line = raw.trim()
    if (!line || line.startsWith(':')) return false // keep-alive / comment
    if (!line.startsWith('data:')) return false
    const payload = line.slice(5).trim()
    if (payload === '[DONE]') return true
    try {
      const json = JSON.parse(payload) as {
        choices?: Array<{
          delta?: { content?: unknown; reasoning_content?: unknown }
          finish_reason?: unknown
        }>
        usage?: { prompt_tokens?: number; completion_tokens?: number }
      }
      const choice = json.choices?.[0]
      // Only visible text goes into the document — thinking models may also stream
      // `reasoning_content`, which we log to the console for debugging.
      const delta = choice?.delta?.content
      if (typeof delta === 'string' && delta.length > 0) {
        full += delta
        cb.onToken(delta)
      }
      if (import.meta.env.DEV) {
        const rc = choice?.delta?.reasoning_content
        if (typeof rc === 'string' && rc.length > 0) {
          reasoning += rc
        }
        if (typeof choice?.finish_reason === 'string' && choice.finish_reason) {
          finishReason = choice.finish_reason
        }
      }
      if (json.usage) {
        promptTokens = json.usage.prompt_tokens ?? promptTokens
        completionTokens = json.usage.completion_tokens ?? completionTokens
        cb.onUsage?.(json.usage)
      }
    } catch {
      // partial or non-JSON line — ignore
    }
    return false
  }

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        if (handleLine(line)) return { text: full, promptTokens, completionTokens }
      }
    }
    // stream closed without [DONE] — flush any trailing line
    if (buf.trim()) handleLine(buf)
    return { text: full, promptTokens, completionTokens }
  } catch (err) {
    // User-initiated stops must keep propagating as AbortError (callers stay silent on those).
    if (isAbortError(err)) throw err
    // The connection dropped mid-response — say so instead of leaking a raw TypeError.
    if (import.meta.env.DEV) {
      console.error(`[LLM] ← Stream error (${model}):`, err)
    }
    throw new Error(
      `The connection to ${urlHost(endpoint) || endpoint} was lost during generation. ` +
        `Check that the server is still running and the network is stable.`,
    )
  } finally {
    if (import.meta.env.DEV) {
      console.groupCollapsed(`[LLM] ← Response (${model})`)
      console.log('Text:', full)
      if (reasoning) console.log('Reasoning:', reasoning)
      if (finishReason) console.log('Finish reason:', finishReason)
      if (promptTokens !== undefined || completionTokens !== undefined) {
        console.log('Usage:', { promptTokens, completionTokens })
      }
      console.groupEnd()
    }
    try {
      reader.releaseLock()
    } catch {
      /* ignore */
    }
  }
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text()
  } catch {
    return ''
  }
}
