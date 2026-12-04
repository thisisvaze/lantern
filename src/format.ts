let moneyCurrency = 'USD'
let moneyLocale = 'en-US'
const formatters = new Map<number, Intl.NumberFormat>()

/** Set the home currency and locale used by every money formatter. Call once the payload loads. */
export function setMoneyFormat(currency: string, locale: string) {
  moneyCurrency = currency || 'USD'
  moneyLocale = locale || 'en-US'
  formatters.clear()
}

function moneyFormatter(decimals: number): Intl.NumberFormat {
  let f = formatters.get(decimals)
  if (!f) {
    const opts: Intl.NumberFormatOptions = {
      style: 'currency',
      currency: moneyCurrency,
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }
    try {
      f = new Intl.NumberFormat(moneyLocale, opts)
    } catch {
      f = new Intl.NumberFormat('en-US', { ...opts, currency: 'USD' })
    }
    formatters.set(decimals, f)
  }
  return f
}

export function fmtMoney(n: number, decimals = 0): string {
  const s = moneyFormatter(decimals).format(Math.abs(n))
  return n < 0 ? `-${s}` : s
}

export function fmtSigned(n: number, decimals = 2): string {
  return fmtMoney(n, decimals)
}

/** Puts the currency symbol around already-formatted number text, e.g. "1.5k" -> "$1.5k" or "1.5k €". */
export function withCurrency(text: string): string {
  let out = ''
  let placed = false
  for (const p of moneyFormatter(0).formatToParts(1)) {
    if (p.type === 'integer' || p.type === 'group' || p.type === 'decimal' || p.type === 'fraction') {
      if (!placed) out += text
      placed = true
    } else {
      out += p.value
    }
  }
  return out
}

export function fmtNumber(n: number, maxDecimals = 2): string {
  try {
    return n.toLocaleString(moneyLocale, { maximumFractionDigits: maxDecimals })
  } catch {
    return n.toLocaleString('en-US', { maximumFractionDigits: maxDecimals })
  }
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function monthLabel(ym: string): string {
  const parts = ym.split('-')
  const m = Number(parts[1]) - 1
  if (m < 0 || m > 11) return ym
  return SHORT_MONTHS[m]
}

export function monthYearLabel(ym: string): string {
  const parts = ym.split('-')
  const m = Number(parts[1]) - 1
  if (m < 0 || m > 11) return ym
  return `${SHORT_MONTHS[m]} ${parts[0]}`
}

export function fmtCompact(n: number): string {
  const abs = Math.abs(n)
  const s =
    abs >= 9950 ? `${Math.round(abs / 1000)}k` : abs >= 999.5 ? `${(abs / 1000).toFixed(1)}k` : `${Math.round(abs)}`
  return n < 0 ? `-${s}` : s
}

export function dayLabel(date: string, withYear = false): string {
  const [y, m, d] = date.split('-')
  const mi = Number(m) - 1
  if (mi < 0 || mi > 11) return date
  return `${SHORT_MONTHS[mi]} ${Number(d)}${withYear ? `, ${y}` : ''}`
}
