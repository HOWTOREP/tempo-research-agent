import { mppFetch } from '../mpp-client.js'
import { ReceiptTracker } from '../receipt.js'

const FIRECRAWL_URL = 'https://firecrawl.mpp.tempo.xyz'

/**
 * Scrape a URL and extract clean content via Firecrawl (MPP-enabled).
 * Pays per scrape request.
 */
export async function scrapeUrl(
  url: string,
  receipt: ReceiptTracker
): Promise<string> {
  const start = Date.now()

  const res = await mppFetch(`${FIRECRAWL_URL}/v1/scrape`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url,
      formats: ['markdown'],
    }),
  })

  const latency = Date.now() - start

  if (!res.ok) {
    throw new Error(`Scrape failed: ${res.status} ${await res.text()}`)
  }

  const data = await res.json() as any

  receipt.record({
    service: 'Firecrawl',
    endpoint: `${FIRECRAWL_URL}/v1/scrape`,
    amount: '0.0030',
    currency: 'USDC',
    timestamp: Date.now(),
    latencyMs: latency,
    description: `Scraped: ${new URL(url).hostname}`,
  })

  return data.data?.markdown || data.data?.content || ''
}
