import { Mppx, tempo } from 'mppx/client'
import { privateKeyToAccount } from 'viem/accounts'

let mppxInstance: any = null

export function getMppClient(privateKey: `0x${string}`, maxDeposit = '5'): any {
  if (!mppxInstance) {
    const account = privateKeyToAccount(privateKey)
    mppxInstance = Mppx.create({
      methods: [
        tempo({
          account,
          maxDeposit, // Max pathUSD locked per session channel
        }),
      ],
    })
    console.log(`  🔑 Wallet: ${account.address.slice(0, 8)}...${account.address.slice(-6)}`)
  }
  return mppxInstance
}

/**
 * Make a paid fetch request via MPP.
 * The mppx client automatically handles:
 * 1. Initial request -> 402 Payment Required
 * 2. Payment negotiation (Tempo session/charge)
 * 3. Retry with payment credential
 * 4. Receipt verification
 */
export async function mppFetch(
  url: string,
  options?: RequestInit
): Promise<Response> {
  // mppx polyfills global fetch to handle 402 automatically
  return fetch(url, options)
}
