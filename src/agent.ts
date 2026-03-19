import chalk from 'chalk'
import ora from 'ora'
import { ReceiptTracker } from './receipt.js'
import { searchWeb, deepSearch } from './services/search.js'
import { scrapeUrl } from './services/scrape.js'
import { summarize, generateReport } from './services/llm.js'

export interface AgentConfig {
  maxSearchResults: number
  maxScrapePages: number
  verbose: boolean
}

const defaultConfig: AgentConfig = {
  maxSearchResults: 5,
  maxScrapePages: 3,
  verbose: true,
}

/**
 * Run the autonomous research agent.
 *
 * Flow:
 * 1. Search the web for the query (paid via MPP)
 * 2. Scrape top results for detailed content (paid via MPP)
 * 3. Summarize each source (paid via MPP - LLM tokens)
 * 4. Synthesize into a final report (paid via MPP - LLM tokens)
 *
 * Every step is a real payment on Tempo. No API keys.
 */
export async function runResearch(
  query: string,
  receipt: ReceiptTracker,
  config: Partial<AgentConfig> = {}
): Promise<string> {
  const cfg = { ...defaultConfig, ...config }

  console.log()
  console.log(chalk.bold(`  🔍 Research Agent`))
  console.log(chalk.dim(`  Query: "${query}"`))
  console.log(chalk.dim(`  Every tool call below is a paid transaction on Tempo.\n`))

  // Step 1: Search
  const searchSpinner = ora({ text: 'Searching the web via Exa (MPP)...', indent: 2 }).start()
  let results
  try {
    results = await searchWeb(query, receipt, cfg.maxSearchResults)
    searchSpinner.succeed(`Found ${results.length} results`)
  } catch (err) {
    searchSpinner.fail('Search failed, trying deep search...')
    // Fallback to Parallel deep search
    const deepResult = await deepSearch(query, receipt)
    return deepResult
  }

  if (results.length === 0) {
    console.log(chalk.yellow('  No results found.'))
    return 'No results found for the given query.'
  }

  // Step 2: Scrape top pages
  const findings: string[] = []
  const pagesToScrape = results.slice(0, cfg.maxScrapePages)

  for (const result of pagesToScrape) {
    const spinner = ora({
      text: `Scraping ${chalk.cyan(new URL(result.url).hostname)} (MPP)...`,
      indent: 2,
    }).start()

    try {
      const content = await scrapeUrl(result.url, receipt)
      spinner.succeed(`Scraped ${new URL(result.url).hostname}`)

      // Step 3: Summarize each page (paid LLM call)
      const sumSpinner = ora({
        text: `Summarizing with Claude (MPP)...`,
        indent: 2,
      }).start()

      const summary = await summarize(
        content,
        `Summarize the key information from this page relevant to: "${query}"`,
        receipt
      )
      sumSpinner.succeed('Summarized')
      findings.push(`Source: ${result.title} (${result.url})\n${summary}`)
    } catch (err: any) {
      spinner.fail(`Failed to scrape ${result.url}: ${err.message?.slice(0, 60)}`)
      // Use the search snippet instead
      if (result.snippet) {
        findings.push(`Source: ${result.title} (${result.url})\n${result.snippet}`)
      }
    }
  }

  // Add remaining search snippets as supplementary sources
  for (const result of results.slice(cfg.maxScrapePages)) {
    if (result.snippet) {
      findings.push(`Source: ${result.title} (${result.url})\n${result.snippet}`)
    }
  }

  // Step 4: Generate final report (paid LLM call)
  const reportSpinner = ora({
    text: 'Generating final report with Claude (MPP)...',
    indent: 2,
  }).start()

  const report = await generateReport(query, findings, receipt)
  reportSpinner.succeed('Report generated')

  return report
}
