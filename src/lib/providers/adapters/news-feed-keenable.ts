import type { CapabilityAdapter } from '../capabilities.js'
import { keenableService } from '../../services/keenable.js'
import { MissingApiKeyError, ProviderApiError } from './index.js'

interface NewsFeedInput {
  companyDomain?: string
  lastCheckDate?: string
  query?: string
  limit?: number
  /** Snake-case aliases. */
  company_domain?: string
  last_check_date?: string
}

interface NewsItem {
  url: string
  title: string
  snippet: string
}

/**
 * Keenable news-feed adapter.
 *
 * Runs a Keenable web search scoped to a company domain (or free-form query)
 * and returns the top N results in the same shape as the Firecrawl adapter.
 * Date filtering stays downstream, as with Firecrawl. Registered after
 * Firecrawl in the capability's default priority, so it never takes over from
 * a configured Firecrawl.
 */
export const newsFeedKeenableAdapter: CapabilityAdapter = {
  capabilityId: 'news-feed',
  providerId: 'keenable',
  isAvailable: () => keenableService.isAvailable(),
  async execute(input) {
    if (!keenableService.isAvailable()) {
      throw new MissingApiKeyError('keenable', 'KEENABLE_API_KEY')
    }
    const raw = (input ?? {}) as NewsFeedInput
    const companyDomain = raw.companyDomain ?? raw.company_domain ?? ''
    const explicitQuery = raw.query
    const query = explicitQuery && explicitQuery.length > 0
      ? explicitQuery
      : companyDomain
        ? `news ${companyDomain}`
        : ''
    if (query === '') {
      throw new ProviderApiError(
        'keenable',
        'query or companyDomain (company_domain) is required',
      )
    }
    try {
      const results = await keenableService.search(query, raw.limit ?? 10)
      const items: NewsItem[] = results.map((r) => ({
        url: r.url,
        title: r.title,
        snippet: r.content.slice(0, 500),
      }))
      return { items, query, companyDomain, lastCheckDate: raw.lastCheckDate ?? raw.last_check_date }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new ProviderApiError('keenable', message)
    }
  },
}
