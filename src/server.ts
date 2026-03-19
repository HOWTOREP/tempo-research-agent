#!/usr/bin/env node
/**
 * Tempo Research Agent - Web UI
 * Express server with SSE streaming for real-time progress.
 */
import { createServer } from 'http'
import { execFileSync } from 'child_process'
import { parse } from 'url'
import { readFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const TEMPO = `${process.env.HOME}/.tempo/bin/tempo`
const PORT = parseInt(process.env.PORT || '3000')

// ── Research Engine ──────────────────────────────────────────────────

interface Payment {
  service: string
  cost: number
  latencyMs: number
  description: string
  timestamp: string
}

function tempoExec(args: string[], timeoutSec = 120): string {
  return execFileSync(TEMPO, args, {
    timeout: timeoutSec * 1000,
    encoding: 'utf-8',
    maxBuffer: 10 * 1024 * 1024,
  }).trim()
}

function tempoRequest(method: string, url: string, body?: object): any {
  const args = ['request']
  if (method !== 'GET') args.push('-X', method)
  if (body) args.push('--json', JSON.stringify(body))
  args.push(url)
  const raw = tempoExec(args)
  try { return JSON.parse(raw) } catch { return raw }
}

function getWallet(): any {
  try {
    const raw = tempoExec(['wallet', '-t', 'whoami'])
    const balMatch = raw.match(/available:\s*"([\d.]+)"/)
    const addrMatch = raw.match(/wallet:\s*"(0x[a-f0-9]+)"/)
    return {
      address: addrMatch?.[1] || 'unknown',
      balance: balMatch?.[1] || '0',
    }
  } catch { return { address: 'not connected', balance: '0' } }
}

type SSESend = (event: string, data: any) => void

function runResearch(query: string, send: SSESend) {
  const payments: Payment[] = []
  const startTime = Date.now()

  function tracked<T>(service: string, description: string, fn: () => T): T {
    const start = Date.now()
    send('step', { type: 'start', service, description })
    try {
      const result = fn()
      const latency = Date.now() - start
      let cost = 0
      if (typeof result === 'object' && (result as any)?.costDollars?.total) {
        cost = (result as any).costDollars.total
      }
      const payment: Payment = {
        service, cost, latencyMs: latency, description,
        timestamp: new Date().toISOString(),
      }
      payments.push(payment)
      send('payment', payment)
      send('step', { type: 'done', service, description, latency })
      return result
    } catch (err: any) {
      send('step', { type: 'error', service, description, error: err.message?.slice(0, 100) })
      throw err
    }
  }

  // 1. Search
  send('phase', { name: 'Searching the web', service: 'Exa' })
  let searchResults: any
  try {
    searchResults = tracked('Exa Search', `"${query.slice(0, 50)}"`, () =>
      tempoRequest('POST', 'https://exa.mpp.tempo.xyz/search', {
        query, numResults: 5, type: 'neural',
        contents: { text: { maxCharacters: 1000 } },
      })
    )
  } catch (err: any) {
    send('error', { message: `Search failed: ${err.message}` })
    return
  }

  const results = searchResults?.results || []
  if (results.length === 0) {
    send('report', { content: 'No results found for this query. Try a broader search.' })
    send('receipt', { payments, totalTime: Date.now() - startTime })
    return
  }

  send('sources', results.map((r: any) => ({ title: r.title, url: r.url })))

  // 2. Scrape + Summarize top 3
  const findings: string[] = []
  const toScrape = results.slice(0, 3)

  for (const r of toScrape) {
    const hostname = new URL(r.url).hostname

    // Scrape
    send('phase', { name: `Scraping ${hostname}`, service: 'Firecrawl' })
    let content = r.text || ''
    try {
      const scraped = tracked('Firecrawl', hostname, () =>
        tempoRequest('POST', 'https://firecrawl.mpp.tempo.xyz/v1/scrape', {
          url: r.url, formats: ['markdown'],
        })
      )
      content = scraped?.data?.markdown || scraped?.data?.content || content
    } catch {
      // Use search snippet as fallback
    }

    // Summarize
    send('phase', { name: `Analyzing ${hostname}`, service: 'Claude' })
    try {
      const summary = tracked('Anthropic', `Summarize ${hostname}`, () =>
        tempoRequest('POST', 'https://anthropic.mpp.tempo.xyz/v1/chat/completions', {
          model: 'claude-sonnet-4-20250514',
          messages: [
            { role: 'system', content: 'You are a concise research analyst. Extract key facts and insights.' },
            { role: 'user', content: `Query: "${query}"\n\nSource: ${r.title} (${r.url})\n\n${content.slice(0, 6000)}` },
          ],
          max_tokens: 1024,
        })
      )
      const text = summary?.choices?.[0]?.message?.content || String(summary)
      findings.push(`[${r.title}](${r.url})\n${text}`)
    } catch {
      if (content) findings.push(`[${r.title}](${r.url})\n${content.slice(0, 500)}`)
    }
  }

  // Add remaining snippets
  for (const r of results.slice(3)) {
    if (r.text) findings.push(`[${r.title}](${r.url})\n${r.text}`)
  }

  // 3. Final report
  send('phase', { name: 'Generating final report', service: 'Claude' })
  try {
    const report = tracked('Anthropic', 'Final report', () =>
      tempoRequest('POST', 'https://anthropic.mpp.tempo.xyz/v1/chat/completions', {
        model: 'claude-sonnet-4-20250514',
        messages: [
          { role: 'system', content: 'You are an expert research analyst. Write a clear, well-structured research report with specific facts. Use markdown formatting.' },
          { role: 'user', content: `Research query: "${query}"\n\nSources:\n${findings.join('\n\n---\n\n')}\n\nWrite a comprehensive research report.` },
        ],
        max_tokens: 4096,
      })
    )
    const content = report?.choices?.[0]?.message?.content || String(report)
    send('report', { content })
  } catch (err: any) {
    send('report', { content: `Report generation failed. Here are the raw findings:\n\n${findings.join('\n\n---\n\n')}` })
  }

  // Wallet status
  const wallet = getWallet()
  send('receipt', {
    payments,
    totalTime: Date.now() - startTime,
    wallet,
  })
}

// ── HTML ─────────────────────────────────────────────────────────────

const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tempo Research Agent</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0a0a0f; color: #e0e0e0; min-height: 100vh; }
  
  .container { max-width: 900px; margin: 0 auto; padding: 2rem 1.5rem; }
  
  header { text-align: center; margin-bottom: 3rem; }
  header h1 { font-size: 2.2rem; font-weight: 700; margin-bottom: 0.5rem; }
  header h1 span { color: #6366f1; }
  header p { color: #888; font-size: 1rem; }
  header .tagline { color: #f59e0b; font-size: 0.85rem; margin-top: 0.5rem; font-weight: 500; }
  
  .search-box { display: flex; gap: 0.75rem; margin-bottom: 2rem; }
  .search-box input {
    flex: 1; padding: 0.9rem 1.2rem; border-radius: 12px; border: 1px solid #2a2a3a;
    background: #13131f; color: #fff; font-size: 1rem; outline: none;
    transition: border-color 0.2s;
  }
  .search-box input:focus { border-color: #6366f1; }
  .search-box button {
    padding: 0.9rem 2rem; border-radius: 12px; border: none;
    background: #6366f1; color: #fff; font-weight: 600; font-size: 1rem;
    cursor: pointer; transition: background 0.2s; white-space: nowrap;
  }
  .search-box button:hover { background: #4f46e5; }
  .search-box button:disabled { background: #333; cursor: not-allowed; }
  
  .wallet-bar {
    display: flex; justify-content: space-between; align-items: center;
    padding: 0.6rem 1rem; border-radius: 8px; background: #13131f;
    border: 1px solid #1e1e2e; margin-bottom: 2rem; font-size: 0.8rem; color: #888;
  }
  .wallet-bar .balance { color: #f59e0b; font-weight: 600; }
  
  #progress { margin-bottom: 1.5rem; }
  .step {
    display: flex; align-items: center; gap: 0.75rem;
    padding: 0.5rem 0; font-size: 0.9rem; color: #aaa;
    animation: fadeIn 0.3s ease;
  }
  @keyframes fadeIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
  .step .icon { width: 20px; text-align: center; }
  .step.active .icon { animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .step .service { color: #6366f1; font-weight: 500; min-width: 80px; }
  .step .cost { color: #f59e0b; font-size: 0.8rem; margin-left: auto; }
  
  #report {
    background: #13131f; border: 1px solid #1e1e2e; border-radius: 12px;
    padding: 2rem; margin-bottom: 2rem; display: none;
    line-height: 1.7; font-size: 0.95rem;
  }
  #report h1, #report h2, #report h3 { color: #fff; margin: 1.5rem 0 0.75rem; }
  #report h1 { font-size: 1.5rem; }
  #report h2 { font-size: 1.2rem; border-bottom: 1px solid #1e1e2e; padding-bottom: 0.5rem; }
  #report h3 { font-size: 1.05rem; }
  #report p { margin-bottom: 1rem; }
  #report ul, #report ol { margin: 0.5rem 0 1rem 1.5rem; }
  #report li { margin-bottom: 0.3rem; }
  #report strong { color: #fff; }
  #report table { width: 100%; border-collapse: collapse; margin: 1rem 0; font-size: 0.85rem; }
  #report th, #report td { padding: 0.5rem 0.75rem; border: 1px solid #2a2a3a; text-align: left; }
  #report th { background: #1a1a2e; color: #6366f1; }
  #report a { color: #6366f1; }
  
  #receipt {
    background: linear-gradient(135deg, #13131f 0%, #1a1a2e 100%);
    border: 1px solid #2a2a3a; border-radius: 12px; padding: 1.5rem;
    display: none;
  }
  #receipt h3 { font-size: 1rem; margin-bottom: 1rem; color: #f59e0b; }
  .receipt-row {
    display: flex; justify-content: space-between; padding: 0.4rem 0;
    font-size: 0.85rem; border-bottom: 1px solid #1e1e2e;
  }
  .receipt-row .svc { color: #6366f1; min-width: 100px; }
  .receipt-row .desc { color: #888; flex: 1; margin: 0 1rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .receipt-row .amt { color: #f59e0b; font-weight: 500; }
  .receipt-total {
    display: flex; justify-content: space-between; padding: 0.75rem 0 0;
    font-weight: 700; font-size: 0.95rem; border-top: 2px solid #2a2a3a; margin-top: 0.5rem;
  }
  .receipt-meta { color: #666; font-size: 0.8rem; margin-top: 0.75rem; }
  .receipt-footer { color: #555; font-size: 0.75rem; margin-top: 1rem; font-style: italic; text-align: center; }
  
  .examples { text-align: center; margin-top: 1rem; }
  .examples span { color: #555; font-size: 0.8rem; }
  .examples button {
    background: none; border: 1px solid #2a2a3a; color: #888; padding: 0.4rem 0.8rem;
    border-radius: 6px; cursor: pointer; font-size: 0.8rem; margin: 0.3rem;
    transition: all 0.2s;
  }
  .examples button:hover { border-color: #6366f1; color: #6366f1; }
</style>
</head>
<body>
<div class="container">
  <header>
    <h1>🔬 <span>Tempo</span> Research Agent</h1>
    <p>AI research where every tool call is a real payment on Tempo</p>
    <div class="tagline">No API keys. No billing accounts. Just a wallet and MPP.</div>
  </header>
  
  <div class="wallet-bar">
    <span>Wallet: <span id="wallet-addr">loading...</span></span>
    <span>Balance: <span id="wallet-bal" class="balance">...</span> USDC</span>
  </div>
  
  <div class="search-box">
    <input type="text" id="query" placeholder="Ask anything... every search, scrape, and LLM call is paid via MPP" />
    <button id="go" onclick="doSearch()">Research</button>
  </div>
  
  <div class="examples">
    <span>Try:</span>
    <button onclick="setQ('What are the latest breakthroughs in quantum computing 2026?')">Quantum computing</button>
    <button onclick="setQ('Compare the top 5 AI coding assistants and their pricing')">AI coding tools</button>
    <button onclick="setQ('How is agentic commerce changing payments in 2026?')">Agentic commerce</button>
  </div>
  
  <div id="progress"></div>
  <div id="report"></div>
  <div id="receipt"></div>
</div>

<script>
function setQ(q) { document.getElementById('query').value = q; }

function doSearch() {
  const q = document.getElementById('query').value.trim();
  if (!q) return;
  
  document.getElementById('go').disabled = true;
  document.getElementById('progress').innerHTML = '';
  document.getElementById('report').style.display = 'none';
  document.getElementById('report').innerHTML = '';
  document.getElementById('receipt').style.display = 'none';
  
  const es = new EventSource('/research?q=' + encodeURIComponent(q));
  
  es.addEventListener('phase', e => {
    const d = JSON.parse(e.data);
    addStep(d.name, d.service, 'active');
  });
  
  es.addEventListener('step', e => {
    const d = JSON.parse(e.data);
    if (d.type === 'done') updateLastStep('✔', d.latency + 'ms');
    else if (d.type === 'error') updateLastStep('✖', d.error);
  });
  
  es.addEventListener('payment', e => {
    const d = JSON.parse(e.data);
    const last = document.querySelector('#progress .step:last-child .cost');
    if (last) last.textContent = d.cost > 0 ? '$' + d.cost.toFixed(4) : 'paid';
  });
  
  es.addEventListener('sources', e => {
    const sources = JSON.parse(e.data);
    let html = '<div class="step"><span class="icon">📎</span><span>Found ' + sources.length + ' sources</span></div>';
    document.getElementById('progress').innerHTML += html;
  });
  
  es.addEventListener('report', e => {
    const d = JSON.parse(e.data);
    document.getElementById('report').innerHTML = markdownToHtml(d.content);
    document.getElementById('report').style.display = 'block';
  });
  
  es.addEventListener('receipt', e => {
    const d = JSON.parse(e.data);
    renderReceipt(d);
    document.getElementById('go').disabled = false;
    if (d.wallet) {
      document.getElementById('wallet-bal').textContent = d.wallet.balance;
    }
    es.close();
  });
  
  es.addEventListener('error_msg', e => {
    const d = JSON.parse(e.data);
    addStep('Error: ' + d.message, '', '');
    document.getElementById('go').disabled = false;
    es.close();
  });
  
  es.onerror = () => {
    document.getElementById('go').disabled = false;
    es.close();
  };
}

function addStep(text, service, cls) {
  const icon = cls === 'active' ? '⟳' : '•';
  document.getElementById('progress').innerHTML +=
    '<div class="step ' + cls + '"><span class="icon">' + icon + '</span><span class="service">' + service + '</span><span>' + text + '</span><span class="cost"></span></div>';
  window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
}

function updateLastStep(icon, info) {
  const steps = document.querySelectorAll('#progress .step');
  const last = steps[steps.length - 1];
  if (last) {
    last.classList.remove('active');
    last.querySelector('.icon').textContent = icon;
  }
}

function renderReceipt(d) {
  let html = '<h3>📜 Payment Receipt</h3>';
  let total = 0;
  for (const p of d.payments) {
    total += p.cost;
    html += '<div class="receipt-row"><span class="svc">' + p.service + '</span><span class="desc">' + p.description + '</span><span class="amt">' + (p.cost > 0 ? '$' + p.cost.toFixed(4) : 'paid') + '</span></div>';
  }
  html += '<div class="receipt-total"><span>TOTAL (' + d.payments.length + ' transactions)</span><span style="color:#f59e0b">$' + total.toFixed(4) + '+ fees</span></div>';
  html += '<div class="receipt-meta">Time: ' + (d.totalTime / 1000).toFixed(1) + 's | Settlement: Instant (Tempo)</div>';
  html += '<div class="receipt-footer">Every tool call was a real payment. No API keys. Just a wallet.</div>';
  
  document.getElementById('receipt').innerHTML = html;
  document.getElementById('receipt').style.display = 'block';
}

function markdownToHtml(md) {
  return md
    .replace(/^### (.*$)/gm, '<h3>$1</h3>')
    .replace(/^## (.*$)/gm, '<h2>$1</h2>')
    .replace(/^# (.*$)/gm, '<h1>$1</h1>')
    .replace(/\\*\\*(.*?)\\*\\*/g, '<strong>$1</strong>')
    .replace(/\\*(.*?)\\*/g, '<em>$1</em>')
    .replace(/^- (.*$)/gm, '<li>$1</li>')
    .replace(/(<li>.*<\\/li>)/s, '<ul>$1</ul>')
    .replace(/\\[(.*?)\\]\\((.*?)\\)/g, '<a href="$2" target="_blank">$1</a>')
    .replace(/\\n\\n/g, '</p><p>')
    .replace(/\\n/g, '<br>')
    .replace(/^(.+)$/gm, function(m) {
      if (m.startsWith('<')) return m;
      return '<p>' + m + '</p>';
    });
}

// Load wallet on start
fetch('/wallet').then(r => r.json()).then(w => {
  document.getElementById('wallet-addr').textContent = w.address?.slice(0,8) + '...' + w.address?.slice(-6);
  document.getElementById('wallet-bal').textContent = w.balance;
});

document.getElementById('query').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
</script>
</body>
</html>`

// ── Server ───────────────────────────────────────────────────────────

const server = createServer((req, res) => {
  const url = parse(req.url || '', true)

  if (url.pathname === '/' || url.pathname === '') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(HTML)
    return
  }

  if (url.pathname === '/wallet') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(getWallet()))
    return
  }

  if (url.pathname === '/research') {
    const query = (url.query?.q as string) || ''
    if (!query) {
      res.writeHead(400)
      res.end('Missing query')
      return
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    })

    const send: SSESend = (event, data) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    }

    // Run research in background
    setImmediate(() => {
      try {
        runResearch(query, send)
      } catch (err: any) {
        send('error_msg', { message: err.message })
      }
    })
    return
  }

  res.writeHead(404)
  res.end('Not found')
})

server.listen(PORT, () => {
  console.log(`\n  🔬 Tempo Research Agent`)
  console.log(`  http://localhost:${PORT}\n`)
  const wallet = getWallet()
  console.log(`  Wallet: ${wallet.address}`)
  console.log(`  Balance: ${wallet.balance} USDC\n`)
})
