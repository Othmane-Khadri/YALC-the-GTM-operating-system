import type { CapabilityAdapter } from '../capabilities.js'
import { keenableService } from '../../services/keenable.js'
import { MissingApiKeyError, ProviderApiError } from './index.js'

interface WebFetchInput {
  /** Single URL to read (the common case). */
  url?: string
  /** Free-text search query — when set, runs a search instead of a fetch. */
  query?: string
  /** Result cap when running in search mode. */
  limit?: number
  /** Snake-case aliases. */
  company_url?: string
}

/**
 * Keenable web-fetch adapter.
 *
 * Same two modes and output shapes as the Firecrawl adapter:
 * 1. `url` / `company_url`: read one page as markdown (`{ url, markdown }`).
 *    A page Keenable cannot read comes back as HTTP 200 with a per-page error;
 *    the service surfaces that as a provider error.
 * 2. `query`: run a search and return ranked URL + snippet rows.
 */
export const webFetchKeenableAdapter: CapabilityAdapter = {
  capabilityId: 'web-fetch',
  providerId: 'keenable',
  isAvailable: () => keenableService.isAvailable(),
  async execute(input) {
    if (!keenableService.isAvailable()) {
      throw new MissingApiKeyError('keenable', 'KEENABLE_API_KEY')
    }
    const raw = (input ?? {}) as WebFetchInput
    const url = raw.url ?? raw.company_url
    const query = raw.query

    if (url) {
      try {
        const markdown = await keenableService.scrape(url)
        return { url, markdown }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        throw new ProviderApiError('keenable', message)
      }
    }

    if (query && query.trim() !== '') {
      try {
        const results = await keenableService.search(query, raw.limit ?? 10)
        return {
          query,
          results: results.map((r) => ({
            url: r.url,
            title: r.title,
            snippet: r.content.slice(0, 1000),
          })),
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        throw new ProviderApiError('keenable', message)
      }
    }

    throw new ProviderApiError(
      'keenable',
      'web-fetch requires either `url` (or `company_url`) for single-page fetch, or `query` for search',
    )
  },
}
