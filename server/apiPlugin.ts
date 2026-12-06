import type { Plugin } from 'vite'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const APP_DIR = path.resolve(__dirname, '..')

// Same order as engine/config.py: LANTERN_DATA_DIR, then lantern.local.json, then ~/Lantern
function resolveDataDir(): string {
  const expand = (p: string) => (p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p)
  if (process.env.LANTERN_DATA_DIR) return path.resolve(expand(process.env.LANTERN_DATA_DIR))
  const local = path.join(APP_DIR, 'lantern.local.json')
  if (fs.existsSync(local)) {
    try {
      const dir = JSON.parse(fs.readFileSync(local, 'utf-8')).dataDir
      if (dir) return path.resolve(APP_DIR, expand(dir))
    } catch {
      // fall through to the default
    }
  }
  return path.join(os.homedir(), 'Lantern')
}

const DATA_DIR = resolveDataDir()
const STATE_DIR = path.join(DATA_DIR, '.lantern')
const CACHE_PATH = path.join(STATE_DIR, 'cache.json')
const SETTINGS_PATH = path.join(STATE_DIR, 'settings.json')
const RECEIPTS_DIR = path.join(DATA_DIR, 'receipts')

function runEngine(): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'python3',
      ['-m', 'engine', 'build'],
      { cwd: APP_DIR, env: { ...process.env, LANTERN_DATA_DIR: DATA_DIR }, maxBuffer: 20 * 1024 * 1024 },
      (err, _stdout, stderr) => {
        if (err) {
          reject(new Error(stderr || err.message))
          return
        }
        resolve()
      },
    )
  })
}

const MAX_BODY = 5 * 1024 * 1024

function readBody(req: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > MAX_BODY) reject(new Error('Request body too large'))
    })
    req.on('end', () => resolve(body))
    req.on('error', reject)
  })
}

// Only answer requests addressed to this machine by IP or localhost, so a web page on another
// domain can't reach the API through DNS rebinding, and only accept writes from the app itself.
function hostAllowed(host: string | undefined): boolean {
  if (!host) return false
  const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase()
  return (
    name === 'localhost' ||
    name.endsWith('.localhost') ||
    name === os.hostname().toLowerCase() ||
    name === `${os.hostname().toLowerCase()}.local` ||
    /^[\d.]+$/.test(name) ||
    name.includes(':')
  )
}

function originAllowed(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

function assertInside(dir: string, file: string): void {
  const real = fs.existsSync(file) ? fs.realpathSync(file) : path.join(fs.realpathSync(path.dirname(file)), path.basename(file))
  if (!real.startsWith(fs.realpathSync(dir) + path.sep)) throw new Error(`Refusing to write outside ${dir}`)
}

function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text, 'utf-8')
  fs.renameSync(tmp, file)
}

let building: Promise<void> | null = null
function buildOnce(): Promise<void> {
  building ??= runEngine().finally(() => {
    building = null
  })
  return building
}

export function financeApiPlugin(): Plugin {
  return {
    name: 'finance-api-plugin',
    configureServer(server) {
      server.config.logger.info(`  Lantern data folder: ${DATA_DIR}`)
      server.middlewares.use(async (req, res, next) => {
        const url = req.url || ''
        if (!url.startsWith('/api/')) {
          next()
          return
        }

        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-store')

        if (!hostAllowed(req.headers.host) || !originAllowed(req.headers.origin, req.headers.host)) {
          res.statusCode = 403
          res.end(JSON.stringify({ error: 'Forbidden' }))
          return
        }
        if (req.method === 'POST' && !(req.headers['content-type'] || '').includes('application/json')) {
          res.statusCode = 415
          res.end(JSON.stringify({ error: 'Send JSON' }))
          return
        }

        try {
          if (req.method === 'GET' && url.startsWith('/api/finance')) {
            if (!fs.existsSync(DATA_DIR)) {
              res.statusCode = 404
              res.end(
                JSON.stringify({
                  error: `No data folder at ${DATA_DIR}. Run: python3 -m engine init --data "${DATA_DIR}" (or set LANTERN_DATA_DIR).`,
                }),
              )
              return
            }
            const refresh = url.includes('refresh=1')
            if (refresh || !fs.existsSync(CACHE_PATH)) {
              await buildOnce()
            }
            res.end(fs.readFileSync(CACHE_PATH, 'utf-8'))
            return
          }

          if (req.method === 'POST' && url === '/api/refresh') {
            await buildOnce()
            res.end(fs.readFileSync(CACHE_PATH, 'utf-8'))
            return
          }

          // Agents can post Amazon orders or Apple receipts gathered from email or a browser
          if (req.method === 'POST' && url === '/api/enrichment') {
            const parsed = JSON.parse((await readBody(req)) || '{}')
            const names: Record<string, string> = { receipts: 'apple-receipts.json', orders: 'amazon-orders.json' }
            if (!names[parsed.kind] || !Array.isArray(parsed.data)) {
              res.statusCode = 400
              res.end(JSON.stringify({ error: 'Expected {kind: "orders" | "receipts", data: [...]}' }))
              return
            }
            fs.mkdirSync(RECEIPTS_DIR, { recursive: true })
            const target = path.join(RECEIPTS_DIR, names[parsed.kind])
            assertInside(DATA_DIR, target)
            writeAtomic(target, JSON.stringify(parsed.data, null, 2))
            await buildOnce()
            res.end(JSON.stringify({ ok: true, saved: path.basename(target) }))
            return
          }

          if (req.method === 'POST' && url === '/api/settings') {
            const patch = JSON.parse((await readBody(req)) || '{}')
            if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
              res.statusCode = 400
              res.end(JSON.stringify({ error: 'Expected a JSON object' }))
              return
            }
            fs.mkdirSync(STATE_DIR, { recursive: true })
            assertInside(DATA_DIR, SETTINGS_PATH)
            let existing: Record<string, unknown> = {}
            if (fs.existsSync(SETTINGS_PATH)) {
              try {
                existing = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8'))
              } catch {
                existing = {}
              }
            }
            const merged = { ...existing, ...patch }
            writeAtomic(SETTINGS_PATH, JSON.stringify(merged, null, 2))

            // Update the cache in place so category overrides show at once, without re-reading statements
            if (fs.existsSync(CACHE_PATH)) {
              const cache = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf-8'))
              cache.settings = { ...(cache.settings || {}), ...merged }
              if (patch.merchantCategories || patch.txCategories) {
                const mOv = (cache.settings.merchantCategories || {}) as Record<string, string>
                const tOv = (cache.settings.txCategories || {}) as Record<string, string>
                for (const tx of cache.transactions || []) {
                  if (tOv[tx.id]) tx.category = tOv[tx.id]
                  else if (mOv[tx.merchant]) tx.category = mOv[tx.merchant]
                }
              }
              if (patch.business && typeof patch.business === 'object' && !Array.isArray(patch.business)) {
                const cur = (cache.business || {}) as Record<string, unknown>
                const next = { ...cur, ...patch.business }
                const lbl =
                  typeof next.label === 'string' && next.label.trim() ? next.label.trim() : 'Business'
                const tLbl =
                  typeof next.salesTaxLabel === 'string' && next.salesTaxLabel.trim()
                    ? next.salesTaxLabel.trim()
                    : null
                const tRate = Math.max(0, Number(next.salesTaxRate) || 0)
                cache.business = {
                  enabled: Boolean(next.enabled),
                  label: lbl,
                  title: next.title ?? null,
                  salesTaxLabel: tLbl,
                  salesTaxRate: tRate,
                }
              }
              if (patch.bizOverrides) {
                const bOv = (cache.settings.bizOverrides || {}) as Record<string, boolean>
                for (const tx of cache.transactions || []) {
                  if (Object.prototype.hasOwnProperty.call(bOv, tx.id)) {
                    tx.biz = Boolean(bOv[tx.id])
                  }
                }
              }
              if (patch.txShares) {
                const sOv = (cache.settings.txShares || {}) as Record<string, number>
                for (const tx of cache.transactions || []) {
                  const base = tx.baseSpend ?? tx.spend ?? tx.amount
                  if (tx.returned || base <= 0) continue
                  if (Object.prototype.hasOwnProperty.call(sOv, tx.id)) {
                    const share = Math.max(0, Math.min(1, Number(sOv[tx.id])))
                    if (!Number.isNaN(share) && share < 0.9999) {
                      tx.baseSpend = base
                      tx.share = share
                      tx.spend = Math.round(base * share * 100) / 100
                      continue
                    }
                  }
                  if (tx.baseSpend !== undefined) {
                    tx.spend = tx.baseSpend
                    delete tx.baseSpend
                    delete tx.share
                  }
                }
              }
              if (patch.txTrips) {
                const trips = new Set(((cache.trips || []) as { id: string }[]).map((t) => t.id))
                const tOv = (cache.settings.txTrips || {}) as Record<string, string>
                for (const tx of cache.transactions || []) {
                  const target = tOv[tx.id]
                  if (target === 'none') {
                    delete tx.trip
                    delete tx.tripPart
                  } else if (target && trips.has(target)) {
                    tx.trip = target
                    tx.tripPart = tx.tripPart || 'away'
                  }
                }
              }
              writeAtomic(CACHE_PATH, JSON.stringify(cache))
              res.end(JSON.stringify({ ok: true, settings: cache.settings }))
              return
            }

            res.end(JSON.stringify({ ok: true, settings: merged }))
            return
          }

          res.statusCode = 404
          res.end(JSON.stringify({ error: 'Not found' }))
        } catch (err) {
          res.statusCode = 500
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
        }
      })
    },
  }
}
