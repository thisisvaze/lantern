import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, X } from 'lucide-react'
import type { FinancePayload, ShareScope, Transaction, TxFilterJump, YearFilter } from '../types'
import { dayLabel, fmtCompact, fmtMoney, monthLabel, monthYearLabel } from '../format'
import { ASKS } from '../prompts'
import { AskAgent } from './AskAgent'
import { CategoryBadge, CategoryIcon, getCategoryColor, MerchantMark } from './Icons'
import { ShareCell } from './ShareCell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Toggle } from '@/components/ui/toggle'

export type SpendingView = 'list' | 'table'

/** What Spending shows; App keeps it in the URL. */
export interface SpendingState {
  /** Filters the bars and merchants; the number on top stays whole. */
  category?: string
  merchant?: string
  month?: string
  view: SpendingView
}

interface Props {
  data: FinancePayload
  year: YearFilter
  txns: Transaction[]
  state: SpendingState
  onChange: (next: SpendingState) => void
  onSelectYear: (year: YearFilter) => void
  onJumpTx: (filter: TxFilterJump) => void
  onRecategorize: (merchant: string, txId: string, category: string, applyToMerchant: boolean) => void
  onToggleBiz: (txId: string) => void
  onSetShare: (txId: string, share: number | null, scope?: ShareScope) => void
}

/** The year on screen and, when there is enough data, the year before it cut at the same day. */
interface Span {
  cur: number
  prev: number | null
  cutoff: string
  cutoffDay: number
  partial: boolean
}

interface Readout {
  label: string
  col: string
  name: string
  value: number
}

const MAX_MERCHANTS = 11
/** Merchants whose charges can show what was bought, once their orders or receipts are matched */
const RECEIPT_MERCHANTS = new Set(['Amazon', 'Apple.com/Bill'])
const MONTHS_12 = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']

// Day-of-year on a leap calendar, so both years are cut at the same day.
const MONTH_OFFSETS = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335]

function dayIndex(date: string): number {
  return MONTH_OFFSETS[Number(date.slice(5, 7)) - 1] + Number(date.slice(8, 10)) - 1
}

function dayIndexLabel(i: number): string {
  let m = 11
  while (m > 0 && MONTH_OFFSETS[m] > i) m -= 1
  return dayLabel(`2024-${MONTHS_12[m]}-${String(i - MONTH_OFFSETS[m] + 1).padStart(2, '0')}`)
}

function onActivateKey(fn: () => void) {
  return (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      fn()
    }
  }
}

export function SpendingTab({
  data,
  year,
  txns,
  state,
  onChange,
  onSelectYear,
  onJumpTx,
  onRecategorize,
  onToggleBiz,
  onSetShare,
}: Props) {
  const { view } = state
  const activeCategory =
    state.category && data.categories.includes(state.category) ? state.category : null

  const activeMerchant = useMemo(() => {
    const m = state.merchant
    if (!m) return null
    return txns.some((t) => t.merchant === m && (!activeCategory || t.category === activeCategory)) ? m : null
  }, [state.merchant, txns, activeCategory])

  const activeMonth = useMemo(() => {
    const m = state.month
    return m && txns.some((t) => t.month === m) ? m : null
  }, [state.month, txns])

  const update = (patch: Partial<SpendingState>) =>
    onChange({
      category: activeCategory || undefined,
      merchant: activeMerchant || undefined,
      month: activeMonth || undefined,
      view,
      ...patch,
    })
  const pickCategory = (c: string | null) =>
    update({ category: c || undefined, ...(c ? { merchant: undefined } : {}) })
  const pickMerchant = (m: string | null) => update({ merchant: m || undefined })
  const selectMonth = (m: string | null) => update({ month: m || undefined })

  // The list stays whole (it is the picker); the bars and merchants follow the pick.
  const monthTxns = useMemo(
    () => (activeMonth ? txns.filter((t) => t.month === activeMonth) : txns),
    [txns, activeMonth],
  )

  const range = useMemo(() => {
    let first = ''
    let last = ''
    for (const t of data.transactions) {
      if (!first || t.date < first) first = t.date
      if (t.date > last) last = t.date
    }
    return { first, last }
  }, [data.transactions])

  const span = useMemo<Span | null>(() => {
    if (year === 'all') return null
    const cur = Number(year)
    const prevMonths = new Set<string>()
    let last = ''
    for (const t of data.transactions) {
      if (t.year === cur && t.date > last) last = t.date
      else if (t.year === cur - 1) prevMonths.add(t.month)
    }
    if (!last) return null
    return {
      cur,
      prev: prevMonths.size >= 3 ? cur - 1 : null,
      cutoff: last.slice(5),
      cutoffDay: dayIndex(last),
      partial: last.slice(5) !== '12-31',
    }
  }, [data.transactions, year])

  // Per full month: the month still in progress is left out
  const averages = useMemo(() => {
    const active = new Set(txns.map((t) => t.month))
    const current = data.today.slice(0, 7)
    const fullMonths = Math.max(1, Array.from(active).filter((m) => m !== current).length || active.size)
    let total = 0
    let travel = 0
    for (const t of txns) {
      total += t.amount
      if (t.category === 'Travel') travel += t.amount
    }
    return {
      all: total / fullMonths,
      // Shown only when travel would change it
      withoutTravel: Math.abs(travel) >= 0.5 ? (total - travel) / fullMonths : null,
    }
  }, [txns, data.today])

  // A line to say to the agent about what is on screen: nothing filed, or charges with no items in them
  const ask = useMemo(() => {
    if (!activeMerchant) return activeCategory === 'Other' ? ASKS.sort : null
    if (txns.some((t) => t.merchant === activeMerchant && t.itemDetail)) return null
    if (RECEIPT_MERCHANTS.has(activeMerchant)) return ASKS.receipts
    if (activeMerchant === 'Costco' && data.profile.country === 'CA') return ASKS.costco
    return null
  }, [txns, activeCategory, activeMerchant, data.profile.country])

  if (!range.first || (year !== 'all' && !span)) {
    return (
      <Card>
        <CardContent className="text-[12.5px] text-muted-foreground">Nothing here yet.</CardContent>
      </Card>
    )
  }

  return (
    <>
      <Hero
        txns={data.transactions}
        span={span}
        first={range.first}
        averages={averages}
        target={data.settings.monthlySpendTarget}
      />
      <MonthlyBars
        year={year}
        txns={txns}
        activeCategory={activeCategory}
        activeMerchant={activeMerchant}
        activeMonth={activeMonth}
        onPickCategory={pickCategory}
        onPickMerchant={pickMerchant}
        onSelectMonth={selectMonth}
        onJumpTx={onJumpTx}
      />
      {/* Side by side, the two cards are one height: see .pair in styles.css */}
      <section
        className={`grid grid-cols-1 gap-4 ${view === 'list' ? 'md:grid-cols-[1.35fr_1fr] pair' : 'items-start'}`}
      >
        <div className={`min-w-0 ${view === 'list' ? 'pair-fill' : ''}`}>
          <Breakdown
            year={year}
            txns={txns}
            monthTxns={monthTxns}
            activeCategory={activeCategory}
            activeMonth={activeMonth}
            view={view}
            onChangeView={(v) => update({ view: v })}
            onPickCategory={pickCategory}
            onSelectYear={onSelectYear}
            onJumpTx={onJumpTx}
          />
        </div>
        <div className={`min-w-0 ${view === 'list' ? 'pair-scroll' : ''}`}>
          <TopMerchants
            year={year}
            txns={activeCategory ? monthTxns.filter((t) => t.category === activeCategory) : monthTxns}
            allTxns={txns}
            categories={data.categories}
            business={data.business}
            settings={data.settings}
            activeCategory={activeCategory}
            activeMerchant={activeMerchant}
            activeMonth={activeMonth}
            onPickMerchant={pickMerchant}
            onSearchPick={(m) => update({ merchant: m, category: undefined, month: undefined })}
            onSelectMonth={selectMonth}
            onJumpTx={onJumpTx}
            onRecategorize={onRecategorize}
            onToggleBiz={onToggleBiz}
            onSetShare={onSetShare}
          />
        </div>
      </section>
      {ask && <AskAgent ask={ask} />}
    </>
  )
}

/* ---------- One number: spent so far, against the same point last year. ---------- */

function Hero({
  txns,
  span,
  first,
  averages,
  target,
}: {
  txns: Transaction[]
  span: Span | null
  first: string
  averages: { all: number; withoutTravel: number | null }
  target: number
}) {
  const { value, before } = useMemo(() => {
    if (!span) return { value: txns.reduce((s, t) => s + t.amount, 0), before: null }
    let cur = 0
    let prev = 0
    for (const t of txns) {
      if (dayIndex(t.date) > span.cutoffDay) continue
      if (t.year === span.cur) cur += t.amount
      else if (t.year === span.prev) prev += t.amount
    }
    return { value: cur, before: span.prev !== null ? prev : null }
  }, [txns, span])
  const delta = before === null ? null : value - before

  return (
    <Card>
      <div className="hero">
        <div className="hero-label">
          {span ? `Spent in ${span.cur}` : `Spent since ${monthYearLabel(first.slice(0, 7))}`}
        </div>
        <div className="hero-value num">{fmtMoney(value)}</div>
        <div className="hero-sub num">
          {fmtMoney(averages.all)}/mo
          {averages.withoutTravel !== null && ` · ${fmtMoney(averages.withoutTravel)}/mo without travel`}
          {/* The target is for spending without travel */}
          {target > 0 && `, target ${fmtMoney(target)}`}
          {span && delta !== null && before !== null && (
            <>
              {' · '}
              <span className={delta < -0.5 ? 'green' : undefined}>
                {Math.abs(delta) < 0.5 ? (
                  'Same as'
                ) : (
                  <>
                    {delta > 0 ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
                    {fmtMoney(Math.abs(delta))}
                    {before >= 0.5 && ` (${Math.abs((delta / before) * 100).toFixed(0)}%)`}
                    {delta > 0 ? ' more than' : ' less than'}
                  </>
                )}{' '}
                {span.partial ? `by ${dayIndexLabel(span.cutoffDay)}, ${span.prev}` : `in ${span.prev}`}
              </span>
            </>
          )}
        </div>
      </div>
    </Card>
  )
}

/* ---------- One chart: each month, narrowed to the picked category or merchant. ---------- */

function MonthlyBars({
  year,
  txns,
  activeCategory,
  activeMerchant,
  activeMonth,
  onPickCategory,
  onPickMerchant,
  onSelectMonth,
  onJumpTx,
}: {
  year: YearFilter
  txns: Transaction[]
  activeCategory: string | null
  activeMerchant: string | null
  activeMonth: string | null
  onPickCategory: (category: string | null) => void
  onPickMerchant: (merchant: string | null) => void
  onSelectMonth: (month: string | null) => void
  onJumpTx: (filter: TxFilterJump) => void
}) {
  // Hovered bar is read out in the card header, so nothing floats over the chart.
  const [hover, setHover] = useState<{ ym: string; net: number } | null>(null)

  const series = useMemo(() => {
    const byMonth = new Map<string, number>()
    for (const t of txns) {
      if (activeCategory && t.category !== activeCategory) continue
      if (activeMerchant && t.merchant !== activeMerchant) continue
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
  }, [txns, year, activeCategory, activeMerchant])

  const maxBar = Math.max(...series.map((b) => b.total), 1)

  const merchantCategory = useMemo(() => {
    if (!activeMerchant) return null
    const counts = new Map<string, number>()
    for (const t of txns) {
      if (t.merchant !== activeMerchant) continue
      if (activeCategory && t.category !== activeCategory) continue
      counts.set(t.category, (counts.get(t.category) || 0) + Math.abs(t.amount))
    }
    let best: string | null = null
    let bestAmt = -1
    for (const [cat, amt] of counts) {
      if (amt > bestAmt) {
        best = cat
        bestAmt = amt
      }
    }
    return best
  }, [txns, activeMerchant, activeCategory])

  const tintCategory = activeCategory || merchantCategory
  const chartTint = useMemo(() => {
    if (!tintCategory) return undefined
    const color = getCategoryColor(tintCategory)
    return {
      '--bar-muted': `color-mix(in srgb, ${color} 42%, transparent)`,
      '--bar': color,
      '--bar-active': color,
    } as React.CSSProperties
  }, [tintCategory])

  const hoverPrefix = [activeCategory, activeMerchant].filter(Boolean).join(' · ')

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <CardTitle className="shrink-0">Monthly spend</CardTitle>
          {activeCategory && (
            <Button variant="outline" size="xs" onClick={() => onPickCategory(null)}>
              <CategoryIcon category={activeCategory} size={12} colored />
              {activeCategory}
              <X className="h-3 w-3" />
            </Button>
          )}
          {activeMerchant && (
            <Button variant="outline" size="xs" onClick={() => onPickMerchant(null)}>
              <MerchantMark
                key={activeMerchant}
                merchant={activeMerchant}
                category={merchantCategory || 'Other'}
                size={16}
              />
              <span className="truncate max-w-[160px]">{activeMerchant}</span>
              <X className="h-3 w-3 shrink-0" />
            </Button>
          )}
          {activeMonth && (
            <Button variant="outline" size="xs" onClick={() => onSelectMonth(null)}>
              {monthYearLabel(activeMonth)}
              <X className="h-3 w-3" />
            </Button>
          )}
          {(activeCategory || activeMerchant || activeMonth) && (
            <Button
              variant="link"
              className="text-[12px]"
              onClick={() =>
                onJumpTx({
                  category: activeCategory || undefined,
                  merchant: activeMerchant || undefined,
                  month: activeMonth || undefined,
                })
              }
            >
              View txns →
            </Button>
          )}
        </div>
        <CardDescription className="num truncate">
          {hover && (
            <>
              {hoverPrefix ? `${hoverPrefix} · ` : ''}
              {monthYearLabel(hover.ym)}{' '}
              <strong className={`font-[680] ${hover.net < 0 ? 'green' : 'text-foreground'}`}>
                {fmtMoney(hover.net, 2)}
              </strong>
            </>
          )}
        </CardDescription>
      </CardHeader>

      <CardContent className="pt-4 pb-3">
        <div className="chart-bars" style={chartTint} onMouseLeave={() => setHover(null)}>
          {series.map((b) => {
            const pct = Math.max(0, Math.min(100, (b.total / maxBar) * 100))
            const isSelected = activeMonth === b.ym
            const read = () => setHover({ ym: b.ym, net: b.net })
            return (
              <button
                key={b.ym}
                className={`chart-col ${isSelected ? 'selected' : ''}`}
                onClick={() => onSelectMonth(isSelected ? null : b.ym)}
                onMouseEnter={read}
                onFocus={read}
                onBlur={() => setHover(null)}
              >
                <span className={`chart-amt num ${b.net < -0.5 ? 'green' : ''}`}>
                  {Math.abs(b.net) >= 0.5 ? fmtCompact(b.net) : ''}
                </span>
                <div className="chart-bar-track">
                  <div className="chart-bar" style={{ height: `${b.total > 0 ? Math.max(pct, 3) : 0}%` }} />
                </div>
                <span className="chart-label">{b.label}</span>
              </button>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}

/* ---------- Where it went: categories as a list, or month by month (year by year for All). ---------- */

function Breakdown({
  year,
  txns,
  monthTxns,
  activeCategory,
  activeMonth,
  view,
  onChangeView,
  onPickCategory,
  onSelectYear,
  onJumpTx,
}: {
  year: YearFilter
  txns: Transaction[]
  monthTxns: Transaction[]
  activeCategory: string | null
  activeMonth: string | null
  view: SpendingView
  onChangeView: (view: SpendingView) => void
  onPickCategory: (category: string | null) => void
  onSelectYear: (year: YearFilter) => void
  onJumpTx: (filter: TxFilterJump) => void
}) {
  const [hoverCell, setHoverCell] = useState<Readout | null>(null)
  const monthTotal = useMemo(() => monthTxns.reduce((s, t) => s + t.amount, 0), [monthTxns])

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2.5 min-w-0">
          <CardTitle className="shrink-0">
            Categories
            {view === 'list' && activeMonth ? ` · ${monthYearLabel(activeMonth)}` : ''}
          </CardTitle>
          <CardDescription className="num truncate">
            {view === 'table'
              ? hoverCell && (
                  <>
                    {hoverCell.label} · {hoverCell.name}{' '}
                    <strong className={`font-[680] ${hoverCell.value < 0 ? 'green' : 'text-foreground'}`}>
                      {fmtMoney(hoverCell.value, 2)}
                    </strong>
                  </>
                )
              : activeMonth && fmtMoney(monthTotal)}
          </CardDescription>
        </div>
        <Tabs value={view} onValueChange={(v) => onChangeView(v as SpendingView)}>
          <TabsList>
            <TabsTrigger value="list">List</TabsTrigger>
            <TabsTrigger value="table">{year === 'all' ? 'By year' : 'By month'}</TabsTrigger>
          </TabsList>
        </Tabs>
      </CardHeader>

      {view === 'list' ? (
        <CategoryList
          txns={monthTxns}
          activeCategory={activeCategory}
          activeMonth={activeMonth}
          onPickCategory={onPickCategory}
          onJumpTx={onJumpTx}
        />
      ) : (
        <MonthGrid
          year={year}
          txns={txns}
          activeCategory={activeCategory}
          activeMonth={activeMonth}
          hoverCell={hoverCell}
          onHover={setHoverCell}
          onPickCategory={onPickCategory}
          onSelectYear={onSelectYear}
          onJumpTx={onJumpTx}
        />
      )}
    </Card>
  )
}

function CategoryList({
  txns,
  activeCategory,
  activeMonth,
  onPickCategory,
  onJumpTx,
}: {
  txns: Transaction[]
  activeCategory: string | null
  activeMonth: string | null
  onPickCategory: (category: string | null) => void
  onJumpTx: (filter: TxFilterJump) => void
}) {
  const categories = useMemo(() => {
    const map = new Map<string, number>()
    for (const t of txns) map.set(t.category, (map.get(t.category) || 0) + t.amount)
    const rows = Array.from(map.entries())
      .map(([name, total]) => ({ name, total }))
      .filter((r) => Math.abs(r.total) >= 0.5)
      .sort((a, b) => b.total - a.total)
    const grand = rows.reduce((s, r) => s + Math.max(0, r.total), 0) || 1
    return rows.map((r) => ({ ...r, pct: (Math.max(0, r.total) / grand) * 100 }))
  }, [txns])

  if (categories.length === 0) {
    return <CardContent className="text-[12.5px] text-muted-foreground">Nothing here yet.</CardContent>
  }

  return (
    <div className="divide-y divide-[var(--border-subtle)]">
      {categories.map((cat) => {
        const isPicked = activeCategory === cat.name
        const pick = () => onPickCategory(isPicked ? null : cat.name)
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
            <Progress value={Math.max(2, cat.pct)} indicatorStyle={{ background: getCategoryColor(cat.name) }} />
            <span className="text-[12px] text-muted-foreground text-right num">{cat.pct.toFixed(0)}%</span>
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
  )
}

interface Col {
  key: string
  label: string
  name: string
}

interface GridRow {
  category: string
  cells: number[]
  total: number
}

function MonthGrid({
  year,
  txns,
  activeCategory,
  activeMonth,
  hoverCell,
  onHover,
  onPickCategory,
  onSelectYear,
  onJumpTx,
}: {
  year: YearFilter
  txns: Transaction[]
  activeCategory: string | null
  activeMonth: string | null
  hoverCell: Readout | null
  onHover: (cell: Readout | null) => void
  onPickCategory: (category: string | null) => void
  onSelectYear: (year: YearFilter) => void
  onJumpTx: (filter: TxFilterJump) => void
}) {
  const byYear = year === 'all'

  const cols = useMemo<Col[]>(() => {
    if (!byYear) {
      return MONTHS_12.map((m) => {
        const ym = `${year}-${m}`
        return { key: ym, label: monthLabel(ym), name: monthYearLabel(ym) }
      })
    }
    return Array.from(new Set(txns.map((t) => String(t.year))))
      .sort()
      .map((y) => ({ key: y, label: y, name: y }))
  }, [txns, year, byYear])

  const grid = useMemo(() => {
    const col = new Map(cols.map((c, i) => [c.key, i]))
    const map = new Map<string, GridRow>()
    for (const t of txns) {
      const i = col.get(byYear ? String(t.year) : t.month)
      if (i === undefined) continue
      let row = map.get(t.category)
      if (!row) {
        row = { category: t.category, cells: cols.map(() => 0), total: 0 }
        map.set(t.category, row)
      }
      row.cells[i] += t.amount
      row.total += t.amount
    }
    // Totals count every row, so they match the headline even when a row rounds to nothing
    const all = Array.from(map.values())
    const colTotals = cols.map((_, i) => all.reduce((s, r) => s + r.cells[i], 0))
    const rows = all.filter((r) => r.cells.some((v) => Math.abs(v) >= 0.5)).sort((a, b) => b.total - a.total)
    return {
      rows,
      colTotals,
      peak: Math.max(1, ...rows.flatMap((r) => r.cells)),
      total: colTotals.reduce((s, v) => s + v, 0),
    }
  }, [txns, cols, byYear])

  // Months open their transactions; years switch the whole page to that year.
  const openCell = (category: string | null, c: Col) => {
    if (byYear) onSelectYear(c.key)
    else onJumpTx({ category: category || activeCategory || undefined, month: c.key })
  }

  const cellText = (v: number) => (byYear ? fmtMoney(v) : fmtCompact(v))

  if (grid.rows.length === 0) {
    return <CardContent className="text-[12.5px] text-muted-foreground">Nothing here yet.</CardContent>
  }

  return (
    <div className="overflow-x-auto">
      <div
        className="mx num"
        style={{
          gridTemplateColumns: byYear
            ? `minmax(178px, 1fr) repeat(${cols.length}, 104px) 84px`
            : `178px repeat(${cols.length}, minmax(0, 1fr)) 84px`,
        }}
        onMouseOver={(e) => {
          if (!(e.target as HTMLElement).closest('button.mx-cell')) onHover(null)
        }}
        onMouseLeave={() => onHover(null)}
      >
        <span />
        {cols.map((c) => (
          <button
            key={c.key}
            className={`mx-head ${hoverCell?.col === c.key || activeMonth === c.key ? 'on' : ''}`}
            onClick={() => openCell(null, c)}
            title={byYear ? `See ${c.name}` : `View ${c.name} transactions`}
          >
            {c.label}
          </button>
        ))}
        <span className="mx-head mx-end">Total</span>

        {grid.rows.map((row) => {
          const tint = getCategoryColor(row.category)
          const isPicked = activeCategory === row.category
          return (
            <div key={row.category} className={`mx-row ${isPicked ? 'picked' : activeCategory ? 'dimmed' : ''}`}>
              <button
                className="mx-label clickable"
                onClick={() => onPickCategory(isPicked ? null : row.category)}
                aria-pressed={isPicked}
              >
                <CategoryBadge category={row.category} size={22} />
                <span className="truncate">{row.category}</span>
              </button>
              {row.cells.map((v, i) => {
                const c = cols[i]
                if (Math.abs(v) < 0.5) {
                  return <span key={c.key} className="mx-cell empty" />
                }
                const heat = v > 0 ? Math.sqrt(Math.min(1, v / grid.peak)) : 0
                const read = () => onHover({ label: row.category, col: c.key, name: c.name, value: v })
                return (
                  <button
                    key={c.key}
                    className={`mx-cell ${v < 0 ? 'green' : ''}`}
                    style={
                      v > 0
                        ? { background: `color-mix(in srgb, ${tint} ${Math.round(7 + heat * 45)}%, transparent)` }
                        : undefined
                    }
                    onMouseEnter={read}
                    onFocus={read}
                    onBlur={() => onHover(null)}
                    onClick={() => openCell(row.category, c)}
                  >
                    {cellText(v)}
                  </button>
                )
              })}
              <span className="mx-end mx-total">
                <button
                  className="cat-open"
                  title={`View ${row.category} transactions`}
                  onClick={() => onJumpTx({ category: row.category })}
                >
                  {fmtMoney(row.total)}
                  <ArrowRight size={12} />
                </button>
              </span>
            </div>
          )
        })}

        <span className="mx-label mx-foot text-muted-foreground">Total</span>
        {grid.colTotals.map((v, i) => (
          <span key={cols[i].key} className="mx-cell mx-foot">
            {Math.abs(v) >= 0.5 ? cellText(v) : ''}
          </span>
        ))}
        <span className="mx-end mx-total mx-foot">{fmtMoney(grid.total)}</span>
      </div>
    </div>
  )
}

/* ---------- The biggest merchants for the picked category and month, and a search for any other. ---------- */

const TX_PREVIEW = 15

function rankMerchants(txns: Transaction[]) {
  const map = new Map<string, { total: number; count: number; category: string }>()
  for (const t of txns) {
    const cur = map.get(t.merchant) || { total: 0, count: 0, category: t.category }
    cur.total += t.amount
    cur.count += 1
    map.set(t.merchant, cur)
  }
  return Array.from(map.entries())
    .map(([merchant, v]) => ({ merchant, ...v }))
    .filter((m) => m.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, MAX_MERCHANTS)
}

function TopMerchants({
  year,
  txns,
  allTxns,
  categories,
  business,
  settings,
  activeCategory,
  activeMerchant,
  activeMonth,
  onPickMerchant,
  onSearchPick,
  onSelectMonth,
  onJumpTx,
  onRecategorize,
  onToggleBiz,
  onSetShare,
}: {
  year: YearFilter
  txns: Transaction[]
  /** The whole year, for the search: it finds a merchant whatever category or month is picked. */
  allTxns: Transaction[]
  categories: string[]
  business: FinancePayload['business']
  settings: FinancePayload['settings']
  activeCategory: string | null
  activeMerchant: string | null
  activeMonth: string | null
  onPickMerchant: (merchant: string | null) => void
  /** Picks a merchant found by search and drops the category and month, so its charges all show. */
  onSearchPick: (merchant: string) => void
  onSelectMonth: (month: string | null) => void
  onJumpTx: (filter: TxFilterJump) => void
  onRecategorize: (merchant: string, txId: string, category: string, applyToMerchant: boolean) => void
  onToggleBiz: (txId: string) => void
  onSetShare: (txId: string, share: number | null, scope?: ShareScope) => void
}) {
  const [mode, setMode] = useState<'txns' | 'merchants'>('txns')
  const [showAll, setShowAll] = useState(false)
  const [openShareId, setOpenShareId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const searching = query.trim().length > 0

  const hasFilter = Boolean(activeCategory || activeMonth)

  useEffect(() => {
    setShowAll(false)
    setOpenShareId(null)
  }, [activeCategory, activeMerchant, activeMonth, mode])

  useEffect(() => {
    if (!hasFilter && !activeMerchant) setMode('txns')
  }, [hasFilter, activeMerchant])

  const showTxns = !searching && (Boolean(activeMerchant) || (hasFilter && mode === 'txns'))

  const merchants = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rankMerchants(q ? allTxns.filter((t) => t.merchant.toLowerCase().includes(q)) : txns)
  }, [txns, allTxns, query])

  const pickFound = (merchant: string) => {
    setQuery('')
    onSearchPick(merchant)
  }

  const filteredTxns = useMemo(() => {
    if (!showTxns) return []
    const list = activeMerchant ? txns.filter((t) => t.merchant === activeMerchant) : txns
    return [...list].sort(
      (a, b) => b.date.localeCompare(a.date) || Math.abs(b.amount) - Math.abs(a.amount),
    )
  }, [txns, showTxns, activeMerchant])

  const filteredTotal = useMemo(
    () => filteredTxns.reduce((s, t) => s + t.amount, 0),
    [filteredTxns],
  )

  const merchantCategory = filteredTxns[0]?.category || activeCategory || 'Other'

  if (showTxns) {
    const visible = showAll ? filteredTxns : filteredTxns.slice(0, TX_PREVIEW)
    const hidden = filteredTxns.length - visible.length

    return (
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2 min-w-0">
            {activeMerchant ? (
              <>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="-ml-1.5 h-6 w-6 text-muted-foreground hover:text-foreground shrink-0"
                  onClick={() => onPickMerchant(null)}
                  title={hasFilter && mode === 'txns' ? 'Back to transactions' : 'Back to top merchants'}
                  aria-label={hasFilter && mode === 'txns' ? 'Back to transactions' : 'Back to top merchants'}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </Button>
                <MerchantMark
                  key={activeMerchant}
                  merchant={activeMerchant}
                  category={merchantCategory}
                  size={20}
                />
                <CardTitle className="truncate">{activeMerchant}</CardTitle>
              </>
            ) : (
              <>
                <CardTitle className="shrink-0">Transactions</CardTitle>
                <CardDescription className="num truncate">
                  {filteredTxns.length} · <strong className="text-foreground">{fmtMoney(filteredTotal, 2)}</strong>
                </CardDescription>
              </>
            )}
          </div>

          {activeMerchant ? (
            <CardDescription className="num whitespace-nowrap shrink-0">
              {filteredTxns.length} {filteredTxns.length === 1 ? 'txn' : 'txns'} ·{' '}
              <strong className="text-foreground">{fmtMoney(filteredTotal, 2)}</strong>
            </CardDescription>
          ) : (
            <Tabs value={mode} onValueChange={(v) => setMode(v as 'txns' | 'merchants')}>
              <TabsList>
                <TabsTrigger value="txns">Txns</TabsTrigger>
                <TabsTrigger value="merchants">Merchants</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
        </CardHeader>

        {filteredTxns.length === 0 ? (
          <CardContent className="text-[12.5px] text-muted-foreground flex items-center justify-between gap-2">
            <span>
              No {activeMerchant ? `${activeMerchant} ` : activeCategory ? `${activeCategory} ` : ''}charges
              {activeMonth ? ` in ${monthYearLabel(activeMonth)}` : ''}.
            </span>
            {activeMonth && (
              <Button variant="link" className="text-[12px]" onClick={() => onSelectMonth(null)}>
                All months
              </Button>
            )}
          </CardContent>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {visible.map((t) => {
              const detail =
                t.itemDetail || (t.raw.toLowerCase() !== t.merchant.toLowerCase() ? t.raw : null)

              return (
                <div
                  key={t.id}
                  className="group flex items-start justify-between gap-2 px-[18px] py-2.5 hover:bg-[var(--hover)] transition-colors"
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    {!activeMerchant && (
                      <div className="mt-0.5 shrink-0">
                        <MerchantMark merchant={t.merchant} category={t.category} size={22} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {!activeMerchant && (
                          <span className="font-semibold text-[13px] text-foreground truncate">
                            {t.merchant}
                          </span>
                        )}
                        <span
                          className={`num whitespace-nowrap shrink-0 ${
                            activeMerchant
                              ? 'font-semibold text-[12.5px] text-foreground'
                              : 'text-[11.5px] text-muted-foreground'
                          }`}
                        >
                          {dayLabel(t.date, year === 'all')}
                        </span>
                        {activeMerchant && (
                          <span className="text-[11.5px] text-muted-foreground truncate">
                            · {t.account}
                          </span>
                        )}
                        {t.foreign && (
                          <Badge variant="secondary" className="num shrink-0">
                            {t.foreign}
                          </Badge>
                        )}
                        {t.tag && <Badge variant="secondary" className="shrink-0">{t.tag}</Badge>}
                      </div>
                      {!activeMerchant ? (
                        <div className="text-[11.5px] text-muted-foreground truncate mt-0.5">
                          {t.account}
                          {detail ? ` · ${detail}` : ''}
                        </div>
                      ) : (
                        detail && (
                          <div className="text-[11.5px] text-muted-foreground truncate mt-0.5">
                            {detail}
                          </div>
                        )
                      )}
                    </div>
                  </div>

                  <div className="flex items-start gap-1 shrink-0">
                    {business.enabled && (
                      <Toggle
                        variant="success"
                        size="xs"
                        pressed={t.biz}
                        onPressedChange={() => onToggleBiz(t.id)}
                        className={t.biz ? '' : 'hidden group-hover:inline-flex'}
                        aria-label={`Toggle ${business.label} for ${t.merchant}`}
                      >
                        {business.label}
                      </Toggle>
                    )}
                    <Select
                      value={t.category}
                      onValueChange={(val) => onRecategorize(t.merchant, t.id, val, !t.itemDetail)}
                    >
                      <SelectTrigger
                        size="icon"
                        aria-label={`Category: ${t.category}`}
                        title={`Category: ${t.category}`}
                      >
                        <CategoryIcon category={t.category} size={14} colored />
                      </SelectTrigger>
                      <SelectContent align="end">
                        {categories.map((c) => (
                          <SelectItem key={c} value={c}>
                            <span className="inline-flex items-center gap-1.5">
                              <CategoryIcon category={c} size={13} colored />
                              <span>{c}</span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <div
                      className={`text-right font-[680] text-[13px] num min-w-[78px] ${
                        t.amount < 0 ? 'green' : ''
                      }`}
                    >
                      <ShareCell
                        tx={t}
                        settings={settings}
                        open={openShareId === t.id}
                        onOpenChange={(isOpen) => setOpenShareId(isOpen ? t.id : null)}
                        onSetShare={(share, scope) => {
                          onSetShare(t.id, share, scope)
                          setOpenShareId(null)
                        }}
                      />
                    </div>
                  </div>
                </div>
              )
            })}

            {hidden > 0 && (
              <button
                type="button"
                className="w-full px-[18px] py-2.5 text-[12px] text-muted-foreground hover:text-foreground hover:bg-[var(--hover)] bg-transparent border-0 cursor-pointer text-center transition-colors num"
                onClick={() => setShowAll(true)}
              >
                Show {hidden} more
              </button>
            )}
          </div>
        )}
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="shrink-0">{searching ? 'Merchants' : 'Top merchants'}</CardTitle>
        <div className="flex items-center gap-1.5 min-w-0">
          <Input
            type="search"
            placeholder="Search…"
            aria-label="Search merchants"
            className="w-[132px] shrink"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && merchants.length > 0 && searching) {
                e.preventDefault()
                pickFound(merchants[0].merchant)
              } else if (e.key === 'Escape' && query) {
                e.preventDefault()
                setQuery('')
              }
            }}
          />
          {hasFilter && !searching && (
            <Tabs value={mode} onValueChange={(v) => setMode(v as 'txns' | 'merchants')}>
              <TabsList>
                <TabsTrigger value="txns">Txns</TabsTrigger>
                <TabsTrigger value="merchants">Merchants</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
        </div>
      </CardHeader>
      {searching && merchants.length === 0 && (
        <CardContent className="text-[12.5px] text-muted-foreground">No merchant matches “{query.trim()}”.</CardContent>
      )}
      <div className="divide-y divide-[var(--border-subtle)]">
        {merchants.map((m) => {
          const pick = () => (searching ? pickFound(m.merchant) : onPickMerchant(m.merchant))
          return (
            <div
              key={m.merchant}
              className="merch-row"
              onClick={pick}
              onKeyDown={onActivateKey(pick)}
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
              <button
                className="cat-open num shrink-0"
                title={`View ${m.merchant} transactions`}
                onClick={(e) => {
                  e.stopPropagation()
                  onJumpTx(
                    searching
                      ? { merchant: m.merchant }
                      : {
                          merchant: m.merchant,
                          category: activeCategory || undefined,
                          month: activeMonth || undefined,
                        },
                  )
                }}
                onKeyDown={(e) => e.stopPropagation()}
              >
                {fmtMoney(m.total)}
                <ArrowRight size={12} />
              </button>
            </div>
          )
        })}
      </div>
    </Card>
  )
}
