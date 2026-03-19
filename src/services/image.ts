import { mppFetch } from '../mpp-client.js'
import { ReceiptTracker } from '../receipt.js'

const FAL_URL = 'https://fal.mpp.tempo.xyz'

/**
 * Generate an image via fal.ai (MPP-enabled).
 * Pays per generation.
 */
export async function generateImage(
  prompt: string,
  receipt: ReceiptTracker,
  options: { model?: string; size?: string } = {}
): Promise<string> {
  const { model = 'fal-ai/flux/schnell', size = '1024x1024' } = options
  const start = Date.now()

  const res = await mppFetch(`${FAL_URL}/${model}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      image_size: size,
      num_images: 1,
    }),
  })

  const latency = Date.now() - start

  if (!res.ok) {
    throw new Error(`Image generation failed: ${res.status}`)
  }

  const data = await res.json() as any
  const imageUrl = data.images?.[0]?.url || data.output?.url || ''

  receipt.record({
    service: 'fal.ai',
    endpoint: `${FAL_URL}/${model}`,
    amount: '0.0100',
    currency: 'USDC',
    timestamp: Date.now(),
    latencyMs: latency,
    description: `Generated image: "${prompt.slice(0, 30)}..."`,
  })

  return imageUrl
}
