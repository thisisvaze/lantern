import { useCallback, useMemo } from 'react'
import { Briefcase, Download, RefreshCw } from 'lucide-react'
import type { FinancePayload, IncomeLine, PlanSettings, Transaction, TxFilterJump, YearFilter } from '../types'
import { fmtMoney, fmtNumber } from '../format'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface Props {
  data: FinancePayload
  year: YearFilter
  txns: Transaction[]
  refreshing: boolean
  onRefresh: () => void
  onUpdatePlan: (patch: Partial<PlanSettings>) => void
  onJumpTx: (filter: TxFilterJump) => void
}

// Sales tax included in a home-currency charge; foreign charges carry none to claim back.
function salesTax(t: Transaction, rate: number): number {
  return t.foreign || rate <= 0 ? 0 : (t.amount * rate) / (1 + rate)
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'business'
}

export function PlanTab({ data, year, txns, refreshing, onRefresh, onUpdatePlan, onJumpTx }: Props) {
  const plan = data.settings.plan
  const home = data.profile.currency
  const business = data.business
  const taxRate = business.salesTaxLabel ? business.salesTaxRate : 0
  const showTax = taxRate > 0
  const fxRates = useMemo(() => plan.fxRates ?? {}, [plan.fxRates])

  const incomeLines = useMemo<IncomeLine[]>(
    () => (plan.income?.length ? plan.income : [{ label: 'Income', amount: 0, currency: home }]),
    [plan.income, home],
  )
  const foreignCurrencies = useMemo(
    () => Array.from(new Set(incomeLines.map((l) => l.currency).filter((c) => c !== home))),
    [incomeLines, home],
  )
  const rateOf = useCallback((cur: string) => (cur === home ? 1 : (fxRates[cur] ?? 1)), [fxRates, home])

  const updateIncome = (i: number, amount: number) =>
    onUpdatePlan({ income: incomeLines.map((l, j) => (j === i ? { ...l, amount } : l)) })

  const bizSummary = useMemo(() => {
    const items = txns.filter((t) => t.biz)
    let gross = 0
    let tax = 0
    for (const t of items) {
      gross += t.amount
      tax += salesTax(t, taxRate)
    }
    return {
      items,
      count: items.length,
      gross,
      tax,
      preTax: gross - tax,
    }
  }, [txns, taxRate])

  function exportBizCsv() {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`
    const header = ['Date', 'Merchant', 'Item', 'Account', 'Category', `Gross ${home}`]
    if (showTax) header.push(`Pre-Tax ${home}`, `Est ${business.salesTaxLabel}`)
    header.push('Foreign')
    const rows = [
      header,
      ...bizSummary.items.map((t) => {
        const tax = salesTax(t, taxRate)
        return [
          t.date,
          t.merchant,
          t.itemDetail || t.raw,
          t.account,
          t.category,
          t.amount.toFixed(2),
          ...(showTax ? [(t.amount - tax).toFixed(2), tax.toFixed(2)] : []),
          t.foreign || '',
        ]
      }),
    ]
    const csv = rows.map((r) => r.map(esc).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${slug(business.label)}-${year}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const calc = useMemo(() => {
    const gross = Math.round(incomeLines.reduce((s, l) => s + l.amount * rateOf(l.currency), 0))
    const investable = gross - plan.monthlyRent - plan.monthlyCardBudget - plan.monthlyTaxSetAside
    const savingsRate = gross > 0 ? Math.max(0, (investable / gross) * 100) : 0
    const pct = (n: number) => (gross > 0 ? Math.max(0, (n / gross) * 100) : 0)
    return {
      gross,
      investable,
      annualInvestable: investable * 12,
      savingsRate,
      rentPct: pct(plan.monthlyRent),
      spendPct: pct(plan.monthlyCardBudget),
      taxPct: pct(plan.monthlyTaxSetAside),
      investPct: pct(Math.max(0, investable)),
    }
  }, [plan, incomeLines, rateOf])

  const incomeBreakdown = useMemo(() => {
    if (foreignCurrencies.length === 1) {
      const cur = foreignCurrencies[0]
      const sumIn = (c: string) => incomeLines.filter((l) => l.currency === c).reduce((s, l) => s + l.amount, 0)
      const homeSum = sumIn(home)
      const homePart = homeSum ? ` + ${fmtMoney(homeSum)}` : ''
      const lines = incomeLines.filter((l) => l.currency === cur)
      if (lines.length <= 3) {
        try {
          // e.g. "US$6,000 + $75 Side gig × 1.39": the first line is the base, the rest are named
          const fmt = (n: number, display: 'symbol' | 'narrowSymbol') =>
            new Intl.NumberFormat(data.profile.locale, {
              style: 'currency',
              currency: cur,
              currencyDisplay: display,
              maximumFractionDigits: 0,
            }).format(n)
          const [first, ...rest] = lines
          const parts = [fmt(first.amount, 'symbol'), ...rest.map((l) => `${fmt(l.amount, 'narrowSymbol')} ${l.label}`)]
          return `${parts.join(' + ')} × ${rateOf(cur)}${homePart}`
        } catch {
          // invalid locale or currency: fall through to the plain version
        }
      }
      return `${cur} ${fmtNumber(sumIn(cur))} × ${rateOf(cur)}${homePart}`
    }
    if (incomeLines.length <= 2) return incomeLines.map((l) => l.label).join(' + ')
    return `${incomeLines.length} income lines`
  }, [foreignCurrencies, incomeLines, rateOf, home])

  const keyDates = data.keyDates.items
  const notes = data.notes.items
  const bothLists = keyDates.length > 0 && notes.length > 0

  const reconciled = data.reconciliations.length
  const badDiffs = data.reconciliations.filter((r) => Math.abs(r.diff) > 0.01).length

  return (
    <>
      <section className="stat-strip">
        <div className="stat-cell">
          <span className="stat-label">Monthly income ({home})</span>
          <span className="stat-value num">{fmtMoney(calc.gross)}</span>
          <span className="stat-sub num">{incomeBreakdown}</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Living (rent + card)</span>
          <span className="stat-value num">{fmtMoney(plan.monthlyRent + plan.monthlyCardBudget)}</span>
          <span className="stat-sub num">{fmtMoney(plan.monthlyRent)} rent · {fmtMoney(plan.monthlyCardBudget)} spend</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Tax set-aside</span>
          <span className="stat-value num">{fmtMoney(plan.monthlyTaxSetAside)}</span>
          <span className="stat-sub num">{fmtMoney(plan.monthlyTaxSetAside * 12)}/yr</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Monthly investable</span>
          <span className={`stat-value num ${calc.investable >= 0 ? 'green' : 'red'}`}>
            {fmtMoney(calc.investable)}
          </span>
          <span className="stat-sub num">
            {fmtMoney(calc.annualInvestable)}/yr · {calc.savingsRate.toFixed(0)}% of gross
          </span>
        </div>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Monthly cash flow model</CardTitle>
          <CardDescription>Adjust targets — saves automatically</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {incomeLines.map((line, i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <Label htmlFor={`plan-income-${i}`}>
                  {line.label} ({line.currency} / mo)
                </Label>
                <Input
                  id={`plan-income-${i}`}
                  type="number"
                  step={50}
                  className="h-[34px] bg-background num font-semibold text-[13.5px]"
                  value={line.amount}
                  onChange={(e) => updateIncome(i, Number(e.target.value) || 0)}
                />
              </div>
            ))}
            {foreignCurrencies.map((cur) => (
              <div key={cur} className="flex flex-col gap-1.5">
                <Label htmlFor={`plan-fx-${cur}`}>
                  {cur} → {home} rate
                </Label>
                <Input
                  id={`plan-fx-${cur}`}
                  type="number"
                  step={0.01}
                  className="h-[34px] bg-background num font-semibold text-[13.5px]"
                  value={rateOf(cur)}
                  onChange={(e) => onUpdatePlan({ fxRates: { ...fxRates, [cur]: Number(e.target.value) || 1 } })}
                />
              </div>
            ))}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="plan-rent">Rent ({home} / mo)</Label>
              <Input
                id="plan-rent"
                type="number"
                step={50}
                className="h-[34px] bg-background num font-semibold text-[13.5px]"
                value={plan.monthlyRent}
                onChange={(e) => onUpdatePlan({ monthlyRent: Number(e.target.value) || 0 })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="plan-spend">Card spend target</Label>
              <Input
                id="plan-spend"
                type="number"
                step={100}
                className="h-[34px] bg-background num font-semibold text-[13.5px]"
                value={plan.monthlyCardBudget}
                onChange={(e) => onUpdatePlan({ monthlyCardBudget: Number(e.target.value) || 0 })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="plan-tax">Tax set-aside</Label>
              <Input
                id="plan-tax"
                type="number"
                step={100}
                className="h-[34px] bg-background num font-semibold text-[13.5px]"
                value={plan.monthlyTaxSetAside}
                onChange={(e) => onUpdatePlan({ monthlyTaxSetAside: Number(e.target.value) || 0 })}
              />
            </div>
          </div>

          <div className="h-[9px] rounded-[2px] overflow-hidden flex bg-secondary mt-4 gap-0.5">
            <div className="h-full transition-[width] duration-200" style={{ width: `${calc.investPct}%`, background: 'var(--green)' }} />
            <div className="h-full transition-[width] duration-200" style={{ width: `${calc.taxPct}%`, background: 'var(--amber)' }} />
            <div className="h-full transition-[width] duration-200" style={{ width: `${calc.spendPct}%`, background: 'var(--bar)' }} />
            <div className="h-full transition-[width] duration-200" style={{ width: `${calc.rentPct}%`, background: 'var(--bar-muted)' }} />
          </div>

          <div className="flex flex-wrap gap-4 mt-2.5 text-[12px] text-muted-foreground num">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-[1px]" style={{ background: 'var(--green)' }} />
              Invest {fmtMoney(Math.max(0, calc.investable))} ({calc.investPct.toFixed(0)}%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-[1px]" style={{ background: 'var(--amber)' }} />
              Tax {fmtMoney(plan.monthlyTaxSetAside)} ({calc.taxPct.toFixed(0)}%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-[1px]" style={{ background: 'var(--bar)' }} />
              Spend {fmtMoney(plan.monthlyCardBudget)} ({calc.spendPct.toFixed(0)}%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-[1px]" style={{ background: 'var(--bar-muted)' }} />
              Rent {fmtMoney(plan.monthlyRent)} ({calc.rentPct.toFixed(0)}%)
            </span>
          </div>
        </CardContent>
      </Card>

      {(keyDates.length > 0 || notes.length > 0) && (
        <section className={`grid grid-cols-1 ${bothLists ? 'md:grid-cols-2' : ''} gap-4 items-start`}>
          {keyDates.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>{data.keyDates.title}</CardTitle>
                {data.keyDates.subtitle && <CardDescription>{data.keyDates.subtitle}</CardDescription>}
              </CardHeader>
              <div className="divide-y divide-[var(--border-subtle)]">
                {keyDates.map((item, i) => (
                  <div key={`${item.date}-${i}`} className="flex items-baseline justify-between gap-3 px-[18px] py-2.5">
                    <span className="text-[12px] font-semibold text-muted-foreground min-w-[64px] shrink-0 whitespace-nowrap num">
                      {item.date}
                    </span>
                    <span className="text-[13px] text-foreground flex-1">{item.text}</span>
                    {item.value && (
                      <span className="text-[12.5px] font-semibold text-muted-foreground whitespace-nowrap num">
                        {item.value}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {notes.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>{data.notes.title}</CardTitle>
                {data.notes.subtitle && <CardDescription>{data.notes.subtitle}</CardDescription>}
              </CardHeader>
              <div className="divide-y divide-[var(--border-subtle)]">
                {notes.map((row, i) => (
                  <div key={`${row.label}-${i}`} className="flex items-baseline justify-between gap-3 px-[18px] py-2.5">
                    <span className="text-[13px] text-muted-foreground flex-1">{row.label}</span>
                    <span className="text-[13px] font-semibold text-foreground whitespace-nowrap num">
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </section>
      )}

      {business.enabled && (
        <Card>
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <Briefcase className="h-3.5 w-3.5 text-muted-foreground" />
              <span>{business.title || business.label} ({year === 'all' ? 'All' : year})</span>
            </CardTitle>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="xs" onClick={() => onJumpTx({ scope: 'biz' })}>
                View ({bizSummary.count})
              </Button>
              <Button
                variant="outline"
                size="xs"
                onClick={exportBizCsv}
                disabled={bizSummary.count === 0}
              >
                <Download className="h-3 w-3" />
                CSV
              </Button>
            </div>
          </CardHeader>
          <div
            className={`grid grid-cols-1 ${showTax ? 'md:grid-cols-3' : ''} divide-y md:divide-y-0 md:divide-x divide-[var(--border-subtle)] cursor-pointer hover:bg-[var(--hover)] transition-colors`}
            onClick={() => onJumpTx({ scope: 'biz' })}
            role="button"
            tabIndex={0}
          >
            <div className="px-[18px] py-3.5 flex flex-col gap-1">
              <span className="stat-label">Tagged</span>
              <span className="text-[20px] font-extrabold tracking-[-0.02em] font-display num">
                {fmtMoney(bizSummary.gross, 2)}
              </span>
            </div>
            {showTax && (
              <>
                <div className="px-[18px] py-3.5 flex flex-col gap-1">
                  <span className="stat-label">Pre-tax deduction</span>
                  <span className="text-[20px] font-extrabold tracking-[-0.02em] font-display num">
                    {fmtMoney(bizSummary.preTax, 2)}
                  </span>
                </div>
                <div className="px-[18px] py-3.5 flex flex-col gap-1">
                  <span className="stat-label">
                    Est. {Math.round(taxRate * 100)}% {business.salesTaxLabel}
                  </span>
                  <span className="text-[20px] font-extrabold tracking-[-0.02em] font-display num green">
                    {fmtMoney(bizSummary.tax, 2)}
                  </span>
                </div>
              </>
            )}
          </div>
        </Card>
      )}

      <Card>
        <CardContent className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="font-bold text-[13px] text-foreground">Data</div>
            <div className="font-mono text-[11.5px] text-muted-foreground mt-0.5 break-all">{data.dataDir}</div>
            {data.sources.length > 0 && (
              <div className="flex flex-col gap-0.5 mt-2 text-[12.5px] text-muted-foreground num">
                {data.sources.map((s) => (
                  <div key={s.id}>
                    <span className="font-semibold text-foreground">{s.account ?? s.id}</span> · {s.importer} ·{' '}
                    {s.files} {s.files === 1 ? 'file' : 'files'} · {s.transactions} txns
                    {s.error && <span className="red"> · {s.error}</span>}
                  </div>
                ))}
              </div>
            )}
            <div className="text-[12.5px] text-muted-foreground mt-2">
              Add new statements to the data folder, then press Refresh (or ask your agent to set up a new bank).
            </div>
          </div>
          <div className="flex items-center gap-2">
            {reconciled > 0 && (
              <Badge variant={badDiffs === 0 ? 'success' : 'warning'} className="num">
                {reconciled - badDiffs}/{reconciled} statements match · {badDiffs} {badDiffs === 1 ? 'diff' : 'diffs'}
              </Badge>
            )}
            <Button variant="outline" size="xs" onClick={onRefresh} disabled={refreshing}>
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Scanning…' : 'Refresh now'}
            </Button>
          </div>
        </CardContent>
      </Card>
    </>
  )
}
