import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

/**
 * Keenable service + news-feed / web-fetch adapters. `fetch` is stubbed; no network.
 */

const ctx = { executor: null, registry: null as never }
const ENV = ['KEENABLE_API_KEY', 'KEENABLE_KEYLESS', 'FIRECRAWL_API_KEY'] as const

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

let saved: Record<string, string | undefined>

beforeEach(() => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]))
  for (const k of ENV) delete process.env[k]
})
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('keenable service availability', () => {
  it('is off with no key, even though keyless exists', async () => {
    const { keenableService } = await import('../lib/services/keenable')
    expect(keenableService.isAvailable()).toBe(false)
  })

  it('turns on with a key, or with an explicit keyless opt-in only', async () => {
    const { keenableService } = await import('../lib/services/keenable')
    process.env.KEENABLE_API_KEY = 'keen_test_key_123'
    expect(keenableService.isAvailable()).toBe(true)
    delete process.env.KEENABLE_API_KEY
    for (const v of ['0', 'no', 'yes', '']) {
      process.env.KEENABLE_KEYLESS = v
      expect(keenableService.isAvailable()).toBe(false)
    }
    for (const v of ['1', 'true', 'TRUE']) {
      process.env.KEENABLE_KEYLESS = v
      expect(keenableService.isAvailable()).toBe(true)
    }
  })

  it('refuses to call out without a key or opt-in', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { keenableService } = await import('../lib/services/keenable')
    await expect(keenableService.search('q')).rejects.toThrow(/KEENABLE_API_KEY/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('keenable service requests', () => {
  it('keyed search: /v1/search, X-API-Key, max_results', async () => {
    process.env.KEENABLE_API_KEY = 'keen_test_key_123'
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ results: [{ title: 'T', url: 'https://a.test', snippet: 'S' }] }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const { keenableService } = await import('../lib/services/keenable')
    const out = await keenableService.search('acme news', 3)
    expect(out).toEqual([{ url: 'https://a.test', title: 'T', content: 'S' }])
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.keenable.ai/v1/search')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ 'X-API-Key': 'keen_test_key_123' })
    expect(init.headers).not.toHaveProperty('X-Keenable-Title')
    expect(JSON.parse(init.body as string)).toEqual({ query: 'acme news', max_results: 3 })
  })

  it('keyless (opt-in): /v1/search/public with X-Keenable-Title and no key', async () => {
    process.env.KEENABLE_KEYLESS = '1'
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ results: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const { keenableService } = await import('../lib/services/keenable')
    await keenableService.search('q', 2)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.keenable.ai/v1/search/public')
    expect(init.headers).toMatchObject({ 'X-Keenable-Title': 'YALC' })
    expect(init.headers).not.toHaveProperty('X-API-Key')
  })

  it('a key wins over the keyless opt-in', async () => {
    process.env.KEENABLE_KEYLESS = '1'
    process.env.KEENABLE_API_KEY = 'keen_test_key_123'
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ results: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const { keenableService } = await import('../lib/services/keenable')
    await keenableService.search('q')
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe('https://api.keenable.ai/v1/search')
  })

  it('fetch posts {"urls":[...]} and returns results[0].content', async () => {
    process.env.KEENABLE_API_KEY = 'keen_test_key_123'
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ results: [{ url: 'https://acme.test', content: '# Acme' }] }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const { keenableService } = await import('../lib/services/keenable')
    expect(await keenableService.scrape('https://acme.test')).toBe('# Acme')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.keenable.ai/v1/fetch')
    expect(JSON.parse(init.body as string)).toEqual({ urls: ['https://acme.test'] })
  })

  it('a per-page error on HTTP 200 is an error, not empty markdown', async () => {
    process.env.KEENABLE_API_KEY = 'keen_test_key_123'
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({
          results: [{ url: 'https://p.test', error: { status: 422, code: 'target_paywalled', message: 'paywalled' } }],
        }),
      ),
    )
    const { keenableService } = await import('../lib/services/keenable')
    await expect(keenableService.scrape('https://p.test')).rejects.toThrow(/target_paywalled/)
  })

  it('HTTP errors and empty fetch responses throw', async () => {
    process.env.KEENABLE_API_KEY = 'keen_test_key_123'
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { keenableService } = await import('../lib/services/keenable')
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 402))
    await expect(keenableService.search('q')).rejects.toThrow(/HTTP 402/)
    fetchMock.mockResolvedValueOnce(jsonResponse({ results: [] }))
    await expect(keenableService.scrape('https://x.test')).rejects.toThrow(/empty response/)
  })
})

describe('news-feed keenable adapter', () => {
  it('throws without a key or opt-in', async () => {
    const { newsFeedKeenableAdapter } = await import('../lib/providers/adapters/news-feed-keenable')
    expect(newsFeedKeenableAdapter.isAvailable?.()).toBe(false)
    await expect(newsFeedKeenableAdapter.execute({ companyDomain: 'acme.com' }, ctx)).rejects.toThrow(
      /KEENABLE_API_KEY/,
    )
  })

  it('returns items in the same shape as the Firecrawl adapter', async () => {
    process.env.KEENABLE_API_KEY = 'keen_test_key_123'
    const { keenableService } = await import('../lib/services/keenable')
    const search = vi.spyOn(keenableService, 'search').mockResolvedValue([
      { url: 'https://acme.com/blog/launch', title: 'Acme launches X', content: 'x'.repeat(900) },
    ])
    const { newsFeedKeenableAdapter } = await import('../lib/providers/adapters/news-feed-keenable')
    const out = (await newsFeedKeenableAdapter.execute({ companyDomain: 'acme.com', limit: 5 }, ctx)) as {
      items: Array<{ url: string; title: string; snippet: string }>
      query: string
    }
    expect(search).toHaveBeenCalledWith('news acme.com', 5)
    expect(out.query).toBe('news acme.com')
    expect(out.items).toHaveLength(1)
    expect(out.items[0].snippet.length).toBe(500)
  })

  it('requires a query or a company domain', async () => {
    process.env.KEENABLE_API_KEY = 'keen_test_key_123'
    const { newsFeedKeenableAdapter } = await import('../lib/providers/adapters/news-feed-keenable')
    await expect(newsFeedKeenableAdapter.execute({}, ctx)).rejects.toThrow(/query or companyDomain/)
  })
})

describe('web-fetch keenable adapter', () => {
  it('single-URL mode returns { url, markdown }', async () => {
    process.env.KEENABLE_API_KEY = 'keen_test_key_123'
    const { keenableService } = await import('../lib/services/keenable')
    vi.spyOn(keenableService, 'scrape').mockResolvedValue('# Acme\n\nWelcome.')
    const { webFetchKeenableAdapter } = await import('../lib/providers/adapters/web-fetch-keenable')
    const out = (await webFetchKeenableAdapter.execute({ url: 'https://acme.com' }, ctx)) as {
      url: string
      markdown: string
    }
    expect(out).toEqual({ url: 'https://acme.com', markdown: '# Acme\n\nWelcome.' })
  })

  it('search mode returns ranked results capped at 1000 chars', async () => {
    process.env.KEENABLE_API_KEY = 'keen_test_key_123'
    const { keenableService } = await import('../lib/services/keenable')
    vi.spyOn(keenableService, 'search').mockResolvedValue([
      { url: 'https://r.test/x', title: 'X', content: 'body '.repeat(400) },
    ])
    const { webFetchKeenableAdapter } = await import('../lib/providers/adapters/web-fetch-keenable')
    const out = (await webFetchKeenableAdapter.execute({ query: 'saas pain', limit: 1 }, ctx)) as {
      results: Array<{ snippet: string }>
    }
    expect(out.results).toHaveLength(1)
    expect(out.results[0].snippet.length).toBeLessThanOrEqual(1000)
  })

  it('wraps a failed page read as a provider error', async () => {
    process.env.KEENABLE_API_KEY = 'keen_test_key_123'
    const { keenableService } = await import('../lib/services/keenable')
    vi.spyOn(keenableService, 'scrape').mockRejectedValue(new Error('Keenable fetch failed (target_paywalled)'))
    const { webFetchKeenableAdapter } = await import('../lib/providers/adapters/web-fetch-keenable')
    await expect(webFetchKeenableAdapter.execute({ url: 'https://p.test' }, ctx)).rejects.toThrow(
      /\[keenable\].*target_paywalled/,
    )
  })

  it('throws when neither url nor query is provided', async () => {
    process.env.KEENABLE_API_KEY = 'keen_test_key_123'
    const { webFetchKeenableAdapter } = await import('../lib/providers/adapters/web-fetch-keenable')
    await expect(webFetchKeenableAdapter.execute({}, ctx)).rejects.toThrow(/url.*or.*query/)
  })
})

describe('capability priority', () => {
  it('Keenable is registered after Firecrawl for both capabilities', async () => {
    const { NEWS_FEED_CAPABILITY, WEB_FETCH_CAPABILITY } = await import('../lib/providers/adapters/index')
    expect(NEWS_FEED_CAPABILITY.defaultPriority).toEqual(['firecrawl', 'keenable'])
    expect(WEB_FETCH_CAPABILITY.defaultPriority).toEqual(['firecrawl', 'keenable'])
  })
})
