import { mppFetch } from '../mpp-client.js'
import { ReceiptTracker } from '../receipt.js'

const PARALLEL_URL = 'https://parallelmpp.dev'
const EXA_URL = 'https://exa.mpp.tempo.xyz'

export interface SearchResult {
  title: string
  url: string
  snippet: string
}

/**
 * Search the web via Parallel (MPP-enabled).
 * Pays per query over a Tempo session.
 */
export async function searchWeb(
  query: string,
  receipt: ReceiptTracker,
  numResults = 5
): Promise<SearchResult[]> {
  const start = Date.now()

  const res = await mppFetch(`${EXA_URL}/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      numResults,
      type: 'neural',
      contents: {
        text: { maxCharacters: 500 },
      },
    }),
  })

  const latency = Date.now() - start

  if (!res.ok) {
    throw new Error(`Search failed: ${res.status} ${await res.text()}`)
  }

  const data = await res.json() as any

  receipt.record({
    service: 'Exa Search',
    endpoint: `${EXA_URL}/search`,
    amount: '0.0050',
    currency: 'USDC',
    timestamp: Date.now(),
    latencyMs: latency,
    description: `"${query.slice(0, 40)}..." (${numResults} results)`,
  })

  return (data.results || []).map((r: any) => ({
    title: r.title || '',
    url: r.url || '',
    snippet: r.text || r.snippet || '',
  }))
}

/**
 * Deep research via Parallel multi-hop search.
 */
export async function deepSearch(
  query: string,
  receipt: ReceiptTracker
): Promise<string> {
  const start = Date.now()

  const res = await mppFetch(`${PARALLEL_URL}/api/research`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  })

  const latency = Date.now() - start

  if (!res.ok) {
    throw new Error(`Deep search failed: ${res.status}`)
  }

  const data = await res.json() as any

  receipt.record({
    service: 'Parallel',
    endpoint: `${PARALLEL_URL}/api/research`,
    amount: '0.0100',
    currency: 'USDC',
    timestamp: Date.now(),
    latencyMs: latency,
    description: `Deep research: "${query.slice(0, 40)}..."`,
  })

  return data.answer || data.text || JSON.stringify(data)
}
