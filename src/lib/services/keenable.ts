// Singleton service wrapping the Keenable search + fetch REST API.
//
// Auth: with KEENABLE_API_KEY, requests go to `/v1/search` and `/v1/fetch`
// with an `X-API-Key` header. Without a key the keyless `/public` endpoints are
// used ONLY when the user opted in with KEENABLE_KEYLESS=1 (or `true`); they
// need an `X-Keenable-Title` header naming the app. Keyless is never a silent
// fallback.
//
// Keenable logs search queries, fetched URLs and results on its default data
// policy, keyed or keyless alike (only Enterprise zero-data-retention differs):
// https://docs.keenable.ai/data-privacy

const BASE_URL = 'https://api.keenable.ai'
const APP_TITLE = 'YALC'
const TIMEOUT_MS = 20_000

export interface KeenableSearchResult {
  url: string
  title: string
  content: string
}

function apiKey(): string {
  return (process.env.KEENABLE_API_KEY ?? '').trim()
}

function keylessOptedIn(): boolean {
  const flag = (process.env.KEENABLE_KEYLESS ?? '').trim().toLowerCase()
  return flag === '1' || flag === 'true'
}

export class KeenableService {
  /** True when a key is set, or the user explicitly opted in to keyless use. */
  isAvailable(): boolean {
    return apiKey() !== '' || keylessOptedIn()
  }

  private async post(path: string, body: Record<string, unknown>): Promise<unknown> {
    const key = apiKey()
    if (key === '' && !keylessOptedIn()) {
      throw new Error('KEENABLE_API_KEY is not set (set KEENABLE_KEYLESS=1 to opt in to keyless use)')
    }
    const url = key !== '' ? `${BASE_URL}${path}` : `${BASE_URL}${path}/public`
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (key !== '') headers['X-API-Key'] = key
    else headers['X-Keenable-Title'] = APP_TITLE
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    return res.json()
  }

  async search(query: string, limit = 10): Promise<KeenableSearchResult[]> {
    let data: unknown
    try {
      data = await this.post('/v1/search', { query, max_results: limit })
    } catch (err) {
      throw new Error(`Keenable search failed: ${err instanceof Error ? err.message : String(err)}`)
    }
    const results = (data as { results?: unknown } | null)?.results
    if (!Array.isArray(results)) return []
    return results.map((item) => {
      const r = item as { url?: unknown; title?: unknown; snippet?: unknown }
      return {
        url: String(r.url ?? ''),
        title: String(r.title ?? ''),
        content: String(r.snippet ?? ''),
      }
    })
  }

  /**
   * Read one page as markdown. A page that can't be read still comes back as
   * HTTP 200 with `results[0].error`, so that is checked explicitly.
   */
  async scrape(url: string): Promise<string> {
    let data: unknown
    try {
      data = await this.post('/v1/fetch', { urls: [url] })
    } catch (err) {
      throw new Error(`Keenable fetch failed: ${err instanceof Error ? err.message : String(err)}`)
    }
    const first = (data as { results?: unknown[] } | null)?.results?.[0] as
      | { content?: unknown; error?: { code?: unknown; message?: unknown } }
      | undefined
    if (!first) {
      throw new Error('Keenable fetch failed: empty response')
    }
    if (first.error) {
      const code = first.error.code ? String(first.error.code) : 'error'
      const message = first.error.message ? `: ${String(first.error.message)}` : ''
      throw new Error(`Keenable fetch failed (${code})${message}`)
    }
    return typeof first.content === 'string' ? first.content : ''
  }
}

export const keenableService = new KeenableService()
