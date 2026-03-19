import { execSync } from 'child_process'

const TEMPO = `${process.env.HOME}/.tempo/bin/tempo`

/**
 * Execute a tempo request and return parsed JSON response.
 */
export function tempoRequest(
  method: string,
  url: string,
  body?: object,
  timeoutSec = 60
): any {
  const args = ['request', '-t']

  if (method !== 'GET') {
    args.push('-X', method)
  }

  if (body) {
    args.push('--json', JSON.stringify(body))
  }

  args.push(url)

  const cmd = `"${TEMPO}" ${args.map(a => a.includes(' ') || a.includes('{') ? `'${a}'` : a).join(' ')}`

  try {
    const output = execSync(cmd, {
      timeout: timeoutSec * 1000,
      encoding: 'utf-8',
      maxBuffer: 1024 * 1024 * 5,
    })
    // Try to parse as JSON first
    try {
      return JSON.parse(output)
    } catch {
      return output.trim()
    }
  } catch (err: any) {
    throw new Error(`Tempo request failed: ${err.stderr || err.message}`)
  }
}

/**
 * Get wallet info (balance, etc.)
 */
export function getWalletInfo(): any {
  const output = execSync(`"${TEMPO}" wallet -t whoami`, {
    encoding: 'utf-8',
    timeout: 15000,
  })
  return output.trim()
}
