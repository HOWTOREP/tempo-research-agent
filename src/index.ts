#!/usr/bin/env node
import chalk from 'chalk'
import { getMppClient } from './mpp-client.js'
import { ReceiptTracker } from './receipt.js'
import { runResearch } from './agent.js'

const BANNER = `
${chalk.bold.cyan('╔══════════════════════════════════════════════════╗')}
${chalk.bold.cyan('║')}  ${chalk.bold('🔬 Tempo Research Agent')}                        ${chalk.bold.cyan('║')}
${chalk.bold.cyan('║')}  ${chalk.dim('Every tool call is a payment. No API keys.')}      ${chalk.bold.cyan('║')}
${chalk.bold.cyan('║')}  ${chalk.dim('Powered by MPP + Tempo')}                          ${chalk.bold.cyan('║')}
${chalk.bold.cyan('╚══════════════════════════════════════════════════╝')}
`

async function main() {
  console.log(BANNER)

  // Get query from args or prompt
  const query = process.argv.slice(2).join(' ')
  if (!query) {
    console.log(chalk.red('  Usage: npm run dev "Your research question here"'))
    console.log(chalk.dim('  Example: npm run dev "What are the top 5 competitors to Tempo?"'))
    process.exit(1)
  }

  // Load private key from env
  const privateKey = process.env.MPPX_PRIVATE_KEY
  if (!privateKey) {
    console.log(chalk.red('  Missing MPPX_PRIVATE_KEY environment variable.'))
    console.log(chalk.dim('  Run: npx mppx account create'))
    console.log(chalk.dim('  Then set MPPX_PRIVATE_KEY in your .env file.'))
    process.exit(1)
  }

  // Initialize MPP client (creates Tempo wallet session)
  console.log(chalk.dim('  Initializing MPP client...'))
  getMppClient(privateKey as `0x${string}`, process.env.MAX_DEPOSIT || '5')

  // Create receipt tracker
  const receipt = new ReceiptTracker()

  try {
    // Run the research agent
    const report = await runResearch(query, receipt)

    // Print the report
    console.log('\n')
    console.log(chalk.bold('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'))
    console.log(chalk.bold('  📋 RESEARCH REPORT'))
    console.log(chalk.bold('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'))
    console.log()
    console.log(report)

    // Print the payment receipt
    receipt.printReceipt()
  } catch (err: any) {
    console.error(chalk.red(`\n  Error: ${err.message}`))
    if (err.cause) console.error(chalk.dim(`  Cause: ${err.cause}`))

    // Still print receipt for partial runs
    if (receipt.getPayments().length > 0) {
      console.log(chalk.dim('\n  Partial receipt (agent failed mid-run):'))
      receipt.printReceipt()
    }
    process.exit(1)
  }
}

main()
