import chalk from 'chalk'

export interface PaymentRecord {
  service: string
  endpoint: string
  amount: string
  currency: string
  timestamp: number
  latencyMs: number
  description: string
}

export class ReceiptTracker {
  private payments: PaymentRecord[] = []
  private startTime: number

  constructor() {
    this.startTime = Date.now()
  }

  record(payment: PaymentRecord) {
    this.payments.push(payment)
    console.log(
      chalk.dim(`  💰 Paid ${chalk.yellow(payment.amount)} ${payment.currency} → ${chalk.cyan(payment.service)} (${payment.latencyMs}ms)`)
    )
  }

  getPayments(): PaymentRecord[] {
    return [...this.payments]
  }

  printReceipt() {
    const totalTime = ((Date.now() - this.startTime) / 1000).toFixed(1)
    const totalPayments = this.payments.length

    console.log('\n')
    console.log(chalk.bold('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'))
    console.log(chalk.bold('  📜 TEMPO PAYMENT RECEIPT'))
    console.log(chalk.bold('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'))
    console.log()

    for (const p of this.payments) {
      const time = new Date(p.timestamp).toISOString().slice(11, 19)
      console.log(`  ${chalk.dim(time)}  ${chalk.cyan(p.service.padEnd(12))}  ${chalk.yellow(p.amount.padStart(8))} ${p.currency.padEnd(6)}  ${chalk.dim(p.description)}`)
    }

    console.log()
    console.log(chalk.dim('  ─────────────────────────────────────────────────'))

    // Sum payments (simplified - assumes same currency)
    const total = this.payments.reduce((sum, p) => sum + parseFloat(p.amount), 0)
    console.log(`  ${chalk.bold('TOTAL')}${' '.repeat(20)}${chalk.bold.yellow(total.toFixed(4))} USDC`)
    console.log(`  ${chalk.dim('Transactions:')} ${totalPayments}`)
    console.log(`  ${chalk.dim('Total time:')} ${totalTime}s`)
    console.log(`  ${chalk.dim('Settlement:')} Instant (Tempo)`)
    console.log()
    console.log(chalk.bold('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'))
    console.log(chalk.dim('  Every tool call was a real payment. No API keys. Just a wallet.'))
    console.log()
  }
}
