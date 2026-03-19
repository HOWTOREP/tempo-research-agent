#!/usr/bin/env node
/**
 * Tempo Research Agent - uses tempo CLI for all paid requests.
 * Every tool call is a real payment on Tempo via MPP.
 */
import { execFileSync } from 'child_process'
import chalk from 'chalk'
import ora from 'ora'

const TEMPO = `${process.env.HOME}/.tempo/bin/tempo`

// ── Helpers ──────────────────────────────────────────────────────────

interface Payment {
  service: string
  cost: number
  latencyMs: number
  description: string
}

const payments: Payment[] = []
const startTime = Date.now()

function tempo(method: string, url: string, body?: object, timeoutSec = 120): string {
  const args = ['request']
  if (method !== 'GET') args.push('-X', method)
  if (body) args.push('--json', JSON.stringify(body))
  args.push(url)

  const result = execFileSync(TEMPO, args, {
    timeout: timeoutSec * 1000,
    encoding: 'utf-8',
    maxBuffer: 10 * 1024 * 1024,
  })
  return result.trim()
}

function tempoJson(method: string, url: string, body?: object): any {
  const raw = tempo(method, url, body)
  try { return JSON.parse(raw) } catch { return raw }
}

function tracked(service: string, description: string, fn: () => any): any {
  const start = Date.now()
  const result = fn()
  const latency = Date.now() - start

  // Try to extract cost from result
  let cost = 0
  if (typeof result === 'object' && result?.costDollars?.total) {
    cost = result.costDollars.total
  }

  payments.push({ service, cost, latencyMs: latency, description })
  console.log(
    chalk.dim(`  💰 ${chalk.yellow(cost > 0 ? `$${cost.toFixed(4)}` : 'paid')} → ${chalk.cyan(service)} (${latency}ms) ${description}`)
  )
  return result
}

// ── Services ─────────────────────────────────────────────────────────

function searchWeb(query: string, numResults = 5): any {
  return tracked('Exa Search', `"${query.slice(0, 40)}..."`, () =>
    tempoJson('POST', 'https://exa.mpp.tempo.xyz/search', {
      query,
      numResults,
      type: 'neural',
      contents: { text: { maxCharacters: 1000 } },
    })
  )
}

function scrapeUrl(url: string): any {
  return tracked('Firecrawl', `${new URL(url).hostname}`, () =>
    tempoJson('POST', 'https://firecrawl.mpp.tempo.xyz/v1/scrape', {
      url,
      formats: ['markdown'],
    })
  )
}

function llmComplete(messages: Array<{role: string, content: string}>, description: string, maxTokens = 2048): string {
  const result = tracked('Anthropic', description, () =>
    tempoJson('POST', 'https://anthropic.mpp.tempo.xyz/v1/chat/completions', {
      model: 'claude-sonnet-4-20250514',
      messages,
      max_tokens: maxTokens,
    })
  )
  return result?.choices?.[0]?.message?.content || String(result)
}

// ── Agent Flow ───────────────────────────────────────────────────────

function runResearch(query: string): string {
  console.log()
  console.log(chalk.bold.cyan('╔══════════════════════════════════════════════════╗'))
  console.log(chalk.bold.cyan('║') + chalk.bold('  🔬 Tempo Research Agent') + ' '.repeat(24) + chalk.bold.cyan('║'))
  console.log(chalk.bold.cyan('║') + chalk.dim('  Every tool call is a payment. No API keys.') + ' '.repeat(4) + chalk.bold.cyan('║'))
  console.log(chalk.bold.cyan('╚══════════════════════════════════════════════════╝'))
  console.log()
  console.log(chalk.dim(`  Query: "${query}"`))
  console.log(chalk.dim('  All requests below are paid via MPP on Tempo.\n'))

  // 1. Search
  const searchSpinner = ora({ text: 'Searching via Exa (MPP)...', indent: 2 }).start()
  let searchResults: any
  try {
    searchResults = searchWeb(query)
    const count = searchResults?.results?.length || 0
    searchSpinner.succeed(`Found ${count} results`)
  } catch (err: any) {
    searchSpinner.fail(`Search failed: ${err.message?.slice(0, 80)}`)
    return `Search failed: ${err.message}`
  }

  const results = searchResults?.results || []
  if (results.length === 0) return 'No results found.'

  // 2. Scrape top 3
  const findings: string[] = []
  const toScrape = results.slice(0, 3)

  for (const r of toScrape) {
    const spinner = ora({ text: `Scraping ${chalk.cyan(new URL(r.url).hostname)} (MPP)...`, indent: 2 }).start()
    try {
      const scraped = scrapeUrl(r.url)
      const content = scraped?.data?.markdown || scraped?.data?.content || r.text || ''
      spinner.succeed(`Scraped ${new URL(r.url).hostname}`)

      // 3. Summarize each
      const sumSpinner = ora({ text: 'Summarizing with Claude (MPP)...', indent: 2 }).start()
      const summary = llmComplete(
        [
          { role: 'system', content: 'You are a concise research analyst. Extract key facts and insights relevant to the query.' },
          { role: 'user', content: `Query: "${query}"\n\nSource: ${r.title} (${r.url})\n\n${content.slice(0, 6000)}` },
        ],
        `Summarize ${new URL(r.url).hostname}`,
        1024
      )
      sumSpinner.succeed('Summarized')
      findings.push(`[${r.title}](${r.url})\n${summary}`)
    } catch (err: any) {
      spinner.fail(`Failed: ${err.message?.slice(0, 60)}`)
      if (r.text) findings.push(`[${r.title}](${r.url})\n${r.text}`)
    }
  }

  // Add remaining snippets
  for (const r of results.slice(3)) {
    if (r.text) findings.push(`[${r.title}](${r.url})\n${r.text}`)
  }

  // 4. Final report
  const reportSpinner = ora({ text: 'Generating final report with Claude (MPP)...', indent: 2 }).start()
  const report = llmComplete(
    [
      { role: 'system', content: 'You are an expert research analyst. Write a clear, well-structured research report with specific facts and comparisons. Use markdown.' },
      { role: 'user', content: `Research query: "${query}"\n\nSources:\n${findings.join('\n\n---\n\n')}\n\nWrite a comprehensive research report.` },
    ],
    'Final report',
    4096
  )
  reportSpinner.succeed('Report generated')

  return report
}

// ── Receipt ──────────────────────────────────────────────────────────

function printReceipt() {
  const totalTime = ((Date.now() - startTime) / 1000).toFixed(1)
  const totalCost = payments.reduce((s, p) => s + p.cost, 0)

  console.log('\n')
  console.log(chalk.bold('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'))
  console.log(chalk.bold('  📜 TEMPO PAYMENT RECEIPT'))
  console.log(chalk.bold('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'))
  console.log()

  for (const p of payments) {
    console.log(`  ${chalk.cyan(p.service.padEnd(14))} ${chalk.yellow(p.cost > 0 ? `$${p.cost.toFixed(4)}`.padStart(8) : '   paid ')}  ${chalk.dim(`${p.latencyMs}ms`).padEnd(12)} ${chalk.dim(p.description)}`)
  }

  console.log()
  console.log(chalk.dim('  ─────────────────────────────────────────────────'))
  console.log(`  ${chalk.bold('TOTAL')}${' '.repeat(14)}${chalk.bold.yellow(`$${totalCost.toFixed(4)}`)}`)
  console.log(`  ${chalk.dim('Transactions:')} ${payments.length}`)
  console.log(`  ${chalk.dim('Total time:')} ${totalTime}s`)
  console.log(`  ${chalk.dim('Settlement:')} Instant (Tempo)`)
  console.log()
  console.log(chalk.bold('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'))
  console.log(chalk.dim('  Every tool call was a real payment. No API keys. Just a wallet.'))
  console.log()
}

// ── Main ─────────────────────────────────────────────────────────────

const query = process.argv.slice(2).join(' ')
if (!query) {
  console.log('Usage: npx tsx src/run.ts "Your research question"')
  process.exit(1)
}

try {
  const report = runResearch(query)

  console.log('\n')
  console.log(chalk.bold('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'))
  console.log(chalk.bold('  📋 RESEARCH REPORT'))
  console.log(chalk.bold('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'))
  console.log()
  console.log(report)

  printReceipt()

  // Check remaining balance
  try {
    const wallet = execFileSync(TEMPO, ['wallet', '-t', 'whoami'], { encoding: 'utf-8' })
    const balMatch = wallet.match(/available:\s*"([\d.]+)"/)
    if (balMatch) {
      console.log(chalk.dim(`  Remaining balance: $${balMatch[1]} USDC`))
    }
  } catch {}
} catch (err: any) {
  console.error(chalk.red(`\nError: ${err.message}`))
  if (payments.length > 0) printReceipt()
  process.exit(1)
}
