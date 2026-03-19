import { mppFetch } from '../mpp-client.js'
import { ReceiptTracker } from '../receipt.js'

const ANTHROPIC_URL = 'https://anthropic.mpp.tempo.xyz'
const OPENAI_URL = 'https://openai.mpp.tempo.xyz'

interface Message {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/**
 * Chat completion via Anthropic Claude (MPP-enabled).
 * Pays per token over a Tempo session.
 */
export async function chatCompletion(
  messages: Message[],
  receipt: ReceiptTracker,
  options: {
    model?: string
    maxTokens?: number
    description?: string
    provider?: 'anthropic' | 'openai'
  } = {}
): Promise<string> {
  const {
    model = 'claude-sonnet-4-20250514',
    maxTokens = 2048,
    description = 'Chat completion',
    provider = 'anthropic',
  } = options

  const start = Date.now()
  const baseUrl = provider === 'openai' ? OPENAI_URL : ANTHROPIC_URL

  // Use OpenAI-compatible API format (supported by both endpoints)
  const res = await mppFetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: maxTokens,
    }),
  })

  const latency = Date.now() - start

  if (!res.ok) {
    throw new Error(`LLM call failed: ${res.status} ${await res.text()}`)
  }

  const data = await res.json() as any
  const content = data.choices?.[0]?.message?.content || ''
  const usage = data.usage || {}

  // Estimate cost from token usage
  const inputTokens = usage.prompt_tokens || 0
  const outputTokens = usage.completion_tokens || 0
  const estimatedCost = ((inputTokens * 0.003 + outputTokens * 0.015) / 1000).toFixed(4)

  receipt.record({
    service: provider === 'openai' ? 'OpenAI' : 'Anthropic',
    endpoint: `${baseUrl}/v1/chat/completions`,
    amount: estimatedCost,
    currency: 'USDC',
    timestamp: Date.now(),
    latencyMs: latency,
    description: `${description} (${inputTokens}+${outputTokens} tokens)`,
  })

  return content
}

/**
 * Summarize a chunk of text using the LLM.
 */
export async function summarize(
  text: string,
  instruction: string,
  receipt: ReceiptTracker
): Promise<string> {
  return chatCompletion(
    [
      { role: 'system', content: 'You are a concise research analyst. Extract key facts and insights.' },
      { role: 'user', content: `${instruction}\n\n---\n\n${text.slice(0, 8000)}` },
    ],
    receipt,
    { description: 'Summarize content', maxTokens: 1024 }
  )
}

/**
 * Generate the final research report.
 */
export async function generateReport(
  query: string,
  findings: string[],
  receipt: ReceiptTracker
): Promise<string> {
  const context = findings.map((f, i) => `[Source ${i + 1}]\n${f}`).join('\n\n')

  return chatCompletion(
    [
      {
        role: 'system',
        content: `You are an expert research analyst. Synthesize the provided sources into a clear, well-structured research report. Include specific facts, numbers, and comparisons. Be thorough but concise.`,
      },
      {
        role: 'user',
        content: `Research query: "${query}"\n\nSources:\n${context}\n\nWrite a comprehensive research report answering the query. Use markdown formatting.`,
      },
    ],
    receipt,
    { description: 'Final report', maxTokens: 4096 }
  )
}
