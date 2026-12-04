import { useMemo, useState } from 'react'
import { ArrowRight, X } from 'lucide-react'
import type { FinancePayload, Transaction, TxFilterJump, YearFilter } from '../types'
import { fmtCompact, fmtMoney, monthLabel, monthYearLabel } from '../format'
import { CategoryBadge, CategoryIcon, getCategoryColor, MerchantMark } from './Icons'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

interface Props {
  data: FinancePayload
  year: YearFilter
  txns: Transaction[]
  openSavings: { amount: number; count: number }
  /** Month and category picked on this page; kept in the URL by App. */
  selection: { category?: string; month?: string }
  onSelect: (next: { category?: string; month?: string }) => void
  onJumpTx: (filter: TxFilterJump) => void
  onOpenSave: () => void
}

const MONTHS_12 = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']

function onActivateKey(fn: () => void) {
  return (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      fn()
    }
  }
}

export function OverviewTab({
  data,
  year,
  txns,
  openSavings,
  selection,
  onSelect,
  onJumpTx,
  onOpenSave,
}: Props) {
  const [excludeTravel, setExcludeTravel] = useState(false)
  const hasFx = data.fxConversions.length > 0

  const activeMonth = useMemo(() => {
    const m = selection.month
    return m && txns.some((t) => t.month === m) ? m : null
  }, [selection.month, txns])

  const activeCategory =
    selection.category && data.categories.includes(selection.category) ? selection.category : null

  const select = (patch: { category?: string | null; month?: string | null }) => {
    const next = { category: activeCategory, month: activeMonth, ...patch }
    onSelect({ category: next.category || undefined, month: next.month || undefined })
  }

  // The category list stays whole (it is the picker); the chart and merchants follow the pick.
  const monthTxns = useMemo(
    () => (activeMonth ? txns.filter((t) => t.month === activeMonth) : txns),
    [txns, activeMonth],
  )

  const scopedTxns = useMemo(
    () => (activeCategory ? monthTxns.filter((t) => t.category === activeCategory) : monthTxns),
    [monthTxns, activeCategory],
  )

  const stats = useMemo(() => {
    const total = txns.reduce((s, t) => s + t.amount, 0)
    const refundTotal = txns.filter((t) => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0)
    const refundCount = txns.filter((t) => t.amount < 0).length
    const exTravel = txns.filter((t) => t.category !== 'Travel').reduce((s, t) => s + t.amount, 0)
    const activeMonths = new Set(txns.map((t) => t.month))
    const currentMonth = data.today.slice(0, 7)
    const fullMonthCount = Math.max(
      1,
      Array.from(activeMonths).filter((m) => m !== currentMonth).length || activeMonths.size,
    )
    const avgMonthly = total / fullMonthCount
    const avgExTravel = exTravel / fullMonthCount

    const fxYear = data.fxConversions
      .filter((x) => year === 'all' || String(x.year) === year)
      .reduce((s, x) => s + x.estimatedFee, 0)
    const feeTxns = txns.filter((t) => t.category === 'Fees & Banking')
    const bankFees = feeTxns.reduce((s, t) => s + t.amount, 0)

    let yoyDelta: number | null = null
    if (year !== 'all') {
      const prevYear = Number(year) - 1
      const prevTxns = data.transactions.filter((t) => t.year === prevYear)
      const prevTotal = prevTxns.reduce((s, t) => s + t.amount, 0)
      // A part year would make the % meaningless
      const prevMonths = new Set(prevTxns.map((t) => t.month)).size
      if (prevTotal > 0 && prevMonths >= 10) yoyDelta = ((total - prevTotal) / prevTotal) * 100
    }

    return {
      total,
      refundTotal,
      refundCount,
      exTravel,
      avgMonthly,
      avgExTravel,
      fullMonthCount,
      feesTotal: fxYear + bankFees,
      fxYear,
      bankFees,
      bankFeeCount: feeTxns.length,
      yoyDelta,
    }
  }, [txns, data, year])

  const monthlySeries = useMemo(() => {
    const filteredForChart = activeCategory
      ? txns.filter((t) => t.category === activeCategory)
      : excludeTravel
        ? txns.filter((t) => t.category !== 'Travel')
        : txns
    const byMonth = new Map<string, number>()
    for (const t of filteredForChart) {
      byMonth.set(t.month, (byMonth.get(t.month) || 0) + t.amount)
    }

    const keys =
      year !== 'all'
        ? MONTHS_12.map((m) => `${year}-${m}`)
        : Array.from(new Set(txns.map((t) => t.month))).sort().slice(-12)
    return keys.map((ym) => {
      const net = byMonth.get(ym) || 0
      return { ym, label: monthLabel(ym), net, total: Math.max(0, net) }
    })
  }, [txns, year, excludeTravel, activeCategory])

  const maxBar = useMemo(() => {
    const peak = Math.max(...monthlySeries.map((b) => b.total), 1)
    if (activeCategory) return peak
    const target = excludeTravel ? data.settings.monthlySpendTarget : data.settings.monthlySpendTarget + 600
    return Math.max(target * 1.15, peak, 100)
  }, [monthlySeries, excludeTravel, activeCategory, data.settings.monthlySpendTarget])

  const targetLineVal = excludeTravel && !activeCategory ? data.settings.monthlySpendTarget : 0

  const chartTint = useMemo(() => {
    if (!activeCategory) return undefined
    const color = getCategoryColor(activeCategory)
    return {
      '--bar-muted': `color-mix(in srgb, ${color} 42%, transparent)`,
      '--bar': color,
      '--bar-active': color,
    } as React.CSSProperties
  }, [activeCategory])

  const categories = useMemo(() => {
    const map = new Map<string, { total: number; count: number }>()
    for (const t of monthTxns) {
      const cur = map.get(t.category) || { total: 0, count: 0 }
      cur.total += t.amount
      cur.count += 1
      map.set(t.category, cur)
    }
    const rows = Array.from(map.entries())
      .map(([name, v]) => ({ name, total: v.total, count: v.count }))
      .filter((r) => Math.abs(r.total) >= 0.5)
      .sort((a, b) => b.total - a.total)
    const grand = rows.reduce((s, r) => s + Math.max(0, r.total), 0) || 1
    return rows.map((r) => ({ ...r, pct: (Math.max(0, r.total) / grand) * 100 }))
  }, [monthTxns])

  const topMerchants = useMemo(() => {
    const map = new Map<string, { total: number; count: number; category: string }>()
    for (const t of scopedTxns) {
      const cur = map.get(t.merchant) || { total: 0, count: 0, category: t.category }
      cur.total += t.amount
      cur.count += 1
      map.set(t.merchant, cur)
    }
    return Array.from(map.entries())
      .map(([merchant, v]) => ({ merchant, ...v }))
      .filter((m) => m.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 11)
  }, [scopedTxns])

  const monthTotal = useMemo(() => monthTxns.reduce((s, t) => s + t.amount, 0), [monthTxns])

  const toggleExTravel = () => {
    if (activeCategory) {
      select({ category: null })
      setExcludeTravel(true)
    } else {
      setExcludeTravel((v) => !v)
    }
  }

  return (
    <>
      <section className="stat-strip">
        <div
          className="stat-cell clickable"
          onClick={() => onJumpTx({})}
          onKeyDown={onActivateKey(() => onJumpTx({}))}
          role="button"
          tabIndex={0}
          title="View all transactions"
        >
          <span className="stat-label">Card spend ({year === 'all' ? 'All' : year})</span>
          <span className="stat-value num">{fmtMoney(stats.total)}</span>
          <span className="stat-sub num">
            {fmtMoney(stats.avgMonthly)}/mo
            {stats.yoyDelta !== null && (
              <> · {stats.yoyDelta <= 0 ? `${stats.yoyDelta.toFixed(1)}%` : `+${stats.yoyDelta.toFixed(1)}%`}</>
            )}
            {stats.refundTotal > 0 && (
              <>
                {' '}·{' '}
                <Button
                  variant="link"
                  className="text-[11.5px] font-semibold text-[var(--green)]"
                  onClick={(e) => {
                    e.stopPropagation()
                    onJumpTx({ scope: 'refunds' })
                  }}
                >
                  -{fmtMoney(stats.refundTotal)} ({stats.refundCount})
                </Button>
              </>
            )}
          </span>
        </div>

        <div
          className="stat-cell clickable"
          onClick={toggleExTravel}
          onKeyDown={onActivateKey(toggleExTravel)}
          role="button"
          tabIndex={0}
          title="Toggle Ex-travel on Monthly Spend chart"
        >
          <span className="stat-label">Excluding travel</span>
          <span className="stat-value num">{fmtMoney(stats.avgExTravel)}/mo</span>
          <span className="stat-sub num">{fmtMoney(stats.exTravel)} total · +{fmtMoney(data.settings.monthlyRent)}/mo rent</span>
        </div>

        <div
          className="stat-cell clickable"
          onClick={onOpenSave}
          onKeyDown={onActivateKey(onOpenSave)}
          role="button"
          tabIndex={0}
          title="Open savings checklist"
        >
          <span className="stat-label">Open savings</span>
          <span className="stat-value num green">+{fmtMoney(openSavings.amount)}/yr</span>
          <span className="stat-sub num">
            {openSavings.count} to do · {fmtMoney(openSavings.amount / 12)}/mo
          </span>
        </div>

        <div
          className="stat-cell clickable"
          onClick={() => onJumpTx({ category: 'Fees & Banking' })}
          onKeyDown={onActivateKey(() => onJumpTx({ category: 'Fees & Banking' }))}
          role="button"
          tabIndex={0}
          title="View Fees & Banking transactions"
        >
          <span className="stat-label">{hasFx ? <>FX &amp; bank fees</> : 'Bank fees'}</span>
          <span className="stat-value num amber">{fmtMoney(stats.feesTotal)}</span>
          <span className="stat-sub num">
            {hasFx
              ? `${fmtMoney(stats.fxYear)} FX fees · ${fmtMoney(stats.bankFees)} bank fees`
              : `${stats.bankFeeCount} ${stats.bankFeeCount === 1 ? 'charge' : 'charges'}`}
          </span>
        </div>
      </section>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <CardTitle>Monthly spend</CardTitle>
            {activeCategory && (
              <Button variant="outline" size="xs" onClick={() => select({ category: null })}>
                <CategoryIcon category={activeCategory} size={12} colored />
                {activeCategory}
                <X className="h-3 w-3" />
              </Button>
            )}
            {activeMonth && (
              <Button variant="outline" size="xs" onClick={() => select({ month: null })}>
                {monthYearLabel(activeMonth)}
                <X className="h-3 w-3" />
              </Button>
            )}
            {(activeCategory || activeMonth) && (
              <Button
                variant="link"
                className="text-[12px]"
                onClick={() =>
                  onJumpTx({ category: activeCategory || undefined, month: activeMonth || undefined })
                }
              >
                View txns →
              </Button>
            )}
          </div>
          <Tabs
            value={excludeTravel ? 'ex' : 'all'}
            onValueChange={(v) => setExcludeTravel(v === 'ex')}
            className={activeCategory ? 'invisible' : undefined}
          >
            <TabsList>
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="ex">Ex-travel</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>

        <CardContent className="pt-4 pb-3">
          <div className="chart-bars" style={chartTint}>
            {targetLineVal > 0 && (
              <div className="target-overlay">
                <div
                  className="target-line"
                  style={{ bottom: `${Math.min(100, (targetLineVal / maxBar) * 100)}%` }}
                >
                  <span className="target-tag num">{fmtMoney(targetLineVal)} target</span>
                </div>
              </div>
            )}

            {monthlySeries.map((b) => {
              const pct = Math.max(0, Math.min(100, (b.total / maxBar) * 100))
              const isSelected = activeMonth === b.ym
              const isOver = targetLineVal > 0 && b.total > targetLineVal
              return (
                <Tooltip key={b.ym}>
                  <TooltipTrigger
                    className={`chart-col ${isSelected ? 'selected' : ''} ${isOver ? 'over' : ''}`}
                    onClick={() => select({ month: isSelected ? null : b.ym })}
                  >
                    <span className={`chart-amt num ${b.net < -0.5 ? 'green' : ''}`}>
                      {Math.abs(b.net) >= 0.5 ? fmtCompact(b.net) : ''}
                    </span>
                    <div className="chart-bar-track">
                      <div className="chart-bar" style={{ height: `${b.total > 0 ? Math.max(pct, 3) : 0}%` }} />
                    </div>
                    <span className="chart-label">{b.label}</span>
                  </TooltipTrigger>
                  <TooltipContent className="num">
                    {activeCategory ? `${activeCategory} · ` : ''}
                    {monthYearLabel(b.ym)}: {fmtMoney(b.net, 2)}
                  </TooltipContent>
                </Tooltip>
              )
            })}
          </div>
        </CardContent>
      </Card>

      <section className="grid grid-cols-1 md:grid-cols-[1.35fr_1fr] gap-4 items-start">
        <Card>
          <CardHeader>
            <CardTitle>
              Categories {activeMonth ? `· ${monthYearLabel(activeMonth)}` : ''}
            </CardTitle>
            <CardDescription className="num">{fmtMoney(monthTotal)}</CardDescription>
          </CardHeader>
          <div className="divide-y divide-[var(--border-subtle)]">
            {categories.map((cat) => {
              const isPicked = activeCategory === cat.name
              const pick = () => select({ category: isPicked ? null : cat.name })
              return (
                <div
                  key={cat.name}
                  className={`cat-row ${isPicked ? 'picked' : activeCategory ? 'dimmed' : ''}`}
                  onClick={pick}
                  onKeyDown={onActivateKey(pick)}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isPicked}
                >
                  <span className="inline-flex items-center gap-2.5 text-[13px] font-[640] text-foreground truncate">
                    <CategoryBadge category={cat.name} size={24} />
                    <span className="truncate">{cat.name}</span>
                  </span>
                  <Progress
                    value={Math.max(2, cat.pct)}
                    indicatorStyle={{ background: getCategoryColor(cat.name) }}
                  />
                  <span className="text-[12px] text-muted-foreground text-right num">
                    {cat.pct.toFixed(0)}%
                  </span>
                  <button
                    className="cat-open num"
                    title={`View ${cat.name} transactions`}
                    onClick={(e) => {
                      e.stopPropagation()
                      onJumpTx({ category: cat.name, month: activeMonth || undefined })
                    }}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    {fmtMoney(cat.total)}
                    <ArrowRight size={12} />
                  </button>
                </div>
              )
            })}
          </div>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Top merchants</CardTitle>
            <CardDescription className="num">{scopedTxns.length} txns</CardDescription>
          </CardHeader>
          <div className="divide-y divide-[var(--border-subtle)]">
            {topMerchants.map((m) => (
              <div
                key={m.merchant}
                className="flex items-center justify-between gap-3 px-[18px] py-2.5 cursor-pointer hover:bg-[var(--hover)] transition-colors"
                onClick={() => onJumpTx({ merchant: m.merchant, month: activeMonth || undefined })}
                onKeyDown={onActivateKey(() => onJumpTx({ merchant: m.merchant, month: activeMonth || undefined }))}
                role="button"
                tabIndex={0}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <MerchantMark merchant={m.merchant} category={m.category} size={26} />
                  <div className="min-w-0">
                    <div className="font-semibold text-[13px] text-foreground truncate">{m.merchant}</div>
                    <div className="text-[11.5px] text-muted-foreground num">
                      {m.count} {m.count === 1 ? 'visit' : 'visits'} · {m.category}
                    </div>
                  </div>
                </div>
                <span className="font-[680] text-[13px] num shrink-0">{fmtMoney(m.total)}</span>
              </div>
            ))}
          </div>
        </Card>
      </section>
    </>
  )
}
