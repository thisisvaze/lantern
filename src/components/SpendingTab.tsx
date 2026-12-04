import { Fragment, useMemo, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronRight, X } from 'lucide-react'
import type { FinancePayload, Transaction, TxFilterJump, YearFilter } from '../types'
import { dayLabel, fmtCompact, fmtMoney, monthLabel, monthYearLabel } from '../format'
import { CategoryBadge, getCategoryColor, MerchantMark } from './Icons'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

export type SpendingView = 'list' | 'table'

/** What Spending shows; App keeps it in the URL. */
export interface SpendingState {
  /** 'all', 'ex-travel', or a category name (the breakdown then lists its merchants) */
  focus: string
  month?: string
  view: SpendingView
}

interface Props {
  data: FinancePayload
  year: YearFilter
  txns: Transaction[]
  state: SpendingState
  onChange: (next: SpendingState, replace?: boolean) => void
  onSelectYear: (year: YearFilter) => void
  onJumpTx: (filter: TxFilterJump) => void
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

const ALL = 'all'
const EX_TRAVEL = 'ex-travel'
const REST = '__rest__'
const MAX_ROWS = 12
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

export function SpendingTab({ data, year, txns, state, onChange, onSelectYear, onJumpTx }: Props) {
  const focus =
    state.focus === ALL || state.focus === EX_TRAVEL || data.categories.includes(state.focus) ? state.focus : ALL
  const focusCategory = focus === ALL || focus === EX_TRAVEL ? null : focus

  const activeMonth = useMemo(() => {
    const m = state.month
    return m && txns.some((t) => t.month === m) ? m : null
  }, [state.month, txns])

  const update = (patch: Partial<SpendingState>, replace = false) =>
    onChange({ focus, month: activeMonth || undefined, view: state.view, ...patch }, replace)
  const changeFocus = (next: string, replace = false) => update({ focus: next }, replace)

  const { scoped, allScoped } = useMemo(() => {
    const match = (t: Transaction) =>
      focus === ALL ? true : focus === EX_TRAVEL ? t.category !== 'Travel' : t.category === focus
    return { scoped: txns.filter(match), allScoped: data.transactions.filter(match) }
  }, [txns, data.transactions, focus])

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
  const avgMonthly = useMemo(() => {
    const active = new Set(txns.map((t) => t.month))
    const current = data.today.slice(0, 7)
    const fullMonths = Math.max(1, Array.from(active).filter((m) => m !== current).length || active.size)
    return scoped.reduce((s, t) => s + t.amount, 0) / fullMonths
  }, [txns, scoped, data.today])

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
        txns={allScoped}
        span={span}
        first={range.first}
        focus={focus}
        focusCategory={focusCategory}
        avgMonthly={avgMonthly}
        target={focus === ALL ? data.settings.monthlySpendTarget : 0}
        onChangeFocus={changeFocus}
      />
      <MonthlyBars
        year={year}
        txns={txns}
        scoped={scoped}
        excludeTravel={focus === EX_TRAVEL}
        focusCategory={focusCategory}
        activeMonth={activeMonth}
        target={data.settings.monthlySpendTarget}
        onSelectMonth={(m) => update({ month: m || undefined }, true)}
        onJumpTx={onJumpTx}
      />
      <Breakdown
        year={year}
        txns={txns}
        scoped={scoped}
        focusCategory={focusCategory}
        activeMonth={activeMonth}
        view={state.view}
        onChangeView={(v) => update({ view: v }, true)}
        onChangeFocus={changeFocus}
        onSelectYear={onSelectYear}
        onJumpTx={onJumpTx}
      />
    </>
  )
}

/* ---------- One number: spent so far, against the same point last year. ---------- */

function Hero({
  txns,
  span,
  first,
  focus,
  focusCategory,
  avgMonthly,
  target,
  onChangeFocus,
}: {
  txns: Transaction[]
  span: Span | null
  first: string
  focus: string
  focusCategory: string | null
  avgMonthly: number
  target: number
  onChangeFocus: (focus: string, replace?: boolean) => void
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

  const subject = focusCategory ? `Spent on ${focusCategory}` : 'Spent'
  const label = span ? `${subject} in ${span.cur}` : `${subject} since ${monthYearLabel(first.slice(0, 7))}`

  return (
    <Card>
      <div className="hero">
        <div className="hero-top">
          <div className="min-w-0">
            {focusCategory && (
              <button className="hero-back" onClick={() => onChangeFocus(ALL)}>
                <ArrowLeft size={13} />
                All categories
              </button>
            )}
            <div className="hero-label">{label}</div>
            <div className="hero-value num">{fmtMoney(value)}</div>
            <div className="hero-sub num">
              {fmtMoney(avgMonthly)}/mo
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
              {target > 0 && ` · target ${fmtMoney(target)}/mo`}
            </div>
          </div>
          {!focusCategory && (
            <div className="hero-side">
              <Tabs
                value={focus === EX_TRAVEL ? 'ex' : 'all'}
                onValueChange={(v) => onChangeFocus(v === 'ex' ? EX_TRAVEL : ALL, true)}
              >
                <TabsList>
                  <TabsTrigger value="all">All</TabsTrigger>
                  <TabsTrigger value="ex">Ex-travel</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          )}
        </div>
      </div>
    </Card>
  )
}

/* ---------- One chart: each month, in the scope of the number above. ---------- */

function MonthlyBars({
  year,
  txns,
  scoped,
  excludeTravel,
  focusCategory,
  activeMonth,
  target,
  onSelectMonth,
  onJumpTx,
}: {
  year: YearFilter
  txns: Transaction[]
  scoped: Transaction[]
  excludeTravel: boolean
  focusCategory: string | null
  activeMonth: string | null
  target: number
  onSelectMonth: (month: string | null) => void
  onJumpTx: (filter: TxFilterJump) => void
}) {
  // Hovered bar is read out in the card header, so nothing floats over the chart.
  const [hover, setHover] = useState<{ ym: string; net: number } | null>(null)

  const series = useMemo(() => {
    const byMonth = new Map<string, number>()
    for (const t of scoped) {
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
  }, [txns, scoped, year])

  const maxBar = useMemo(() => {
    const peak = Math.max(...series.map((b) => b.total), 1)
    if (focusCategory) return peak
    const scale = excludeTravel ? target : target + 600
    return Math.max(scale * 1.15, peak, 100)
  }, [series, excludeTravel, focusCategory, target])

  const targetLineVal = excludeTravel && !focusCategory ? target : 0

  const chartTint = useMemo(() => {
    if (!focusCategory) return undefined
    const color = getCategoryColor(focusCategory)
    return {
      '--bar-muted': `color-mix(in srgb, ${color} 42%, transparent)`,
      '--bar': color,
      '--bar-active': color,
    } as React.CSSProperties
  }, [focusCategory])

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2.5 min-w-0">
          <CardTitle className="shrink-0">Monthly spend</CardTitle>
          {activeMonth && (
            <Button variant="outline" size="xs" onClick={() => onSelectMonth(null)}>
              {monthYearLabel(activeMonth)}
              <X className="h-3 w-3" />
            </Button>
          )}
          {(focusCategory || activeMonth) && (
            <Button
              variant="link"
              className="text-[12px]"
              onClick={() => onJumpTx({ category: focusCategory || undefined, month: activeMonth || undefined })}
            >
              View txns →
            </Button>
          )}
        </div>
        <CardDescription className="num truncate">
          {hover && (
            <>
              {focusCategory ? `${focusCategory} · ` : ''}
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
          {targetLineVal > 0 && (
            <div className="target-overlay">
              <div className="target-line" style={{ bottom: `${Math.min(100, (targetLineVal / maxBar) * 100)}%` }}>
                <span className="target-tag num">{fmtMoney(targetLineVal)} target</span>
              </div>
            </div>
          )}

          {series.map((b) => {
            const pct = Math.max(0, Math.min(100, (b.total / maxBar) * 100))
            const isSelected = activeMonth === b.ym
            const isOver = targetLineVal > 0 && b.total > targetLineVal
            const read = () => setHover({ ym: b.ym, net: b.net })
            return (
              <button
                key={b.ym}
                className={`chart-col ${isSelected ? 'selected' : ''} ${isOver ? 'over' : ''}`}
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

/* ---------- One list: where it went, as a list or month by month (year by year for All). ---------- */

function Breakdown({
  year,
  txns,
  scoped,
  focusCategory,
  activeMonth,
  view,
  onChangeView,
  onChangeFocus,
  onSelectYear,
  onJumpTx,
}: {
  year: YearFilter
  txns: Transaction[]
  scoped: Transaction[]
  focusCategory: string | null
  activeMonth: string | null
  view: SpendingView
  onChangeView: (view: SpendingView) => void
  onChangeFocus: (focus: string, replace?: boolean) => void
  onSelectYear: (year: YearFilter) => void
  onJumpTx: (filter: TxFilterJump) => void
}) {
  const [hoverCell, setHoverCell] = useState<Readout | null>(null)
  const byMerchant = focusCategory !== null

  const monthTxns = useMemo(
    () => (activeMonth ? scoped.filter((t) => t.month === activeMonth) : scoped),
    [scoped, activeMonth],
  )
  const monthTotal = useMemo(() => monthTxns.reduce((s, t) => s + t.amount, 0), [monthTxns])

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2.5 min-w-0">
          <CardTitle className="shrink-0">
            {byMerchant ? 'Merchants' : 'Categories'}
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
        <BreakdownList
          txns={monthTxns}
          focusCategory={focusCategory}
          activeMonth={activeMonth}
          onChangeFocus={onChangeFocus}
          onJumpTx={onJumpTx}
        />
      ) : (
        <MonthGrid
          year={year}
          txns={txns}
          scoped={scoped}
          focusCategory={focusCategory}
          activeMonth={activeMonth}
          hoverCell={hoverCell}
          onHover={setHoverCell}
          onChangeFocus={onChangeFocus}
          onSelectYear={onSelectYear}
          onJumpTx={onJumpTx}
        />
      )}
    </Card>
  )
}

interface ListRow {
  key: string
  label: string
  category: string
  rest: boolean
  total: number
  pct: number
}

function BreakdownList({
  txns,
  focusCategory,
  activeMonth,
  onChangeFocus,
  onJumpTx,
}: {
  txns: Transaction[]
  focusCategory: string | null
  activeMonth: string | null
  onChangeFocus: (focus: string, replace?: boolean) => void
  onJumpTx: (filter: TxFilterJump) => void
}) {
  const byMerchant = focusCategory !== null
  const month = activeMonth || undefined

  const rows = useMemo<ListRow[]>(() => {
    const map = new Map<string, { total: number; category: string }>()
    for (const t of txns) {
      const key = byMerchant ? t.merchant : t.category
      const cur = map.get(key) || { total: 0, category: t.category }
      cur.total += t.amount
      map.set(key, cur)
    }
    const list = Array.from(map.entries())
      .map(([key, v]) => ({ key, label: key, category: v.category, rest: false, total: v.total }))
      .filter((r) => Math.abs(r.total) >= 0.5)
      .sort((a, b) => b.total - a.total)
    const grand = list.reduce((s, r) => s + Math.max(0, r.total), 0) || 1
    let out = list.map((r) => ({ ...r, pct: (Math.max(0, r.total) / grand) * 100 }))
    if (byMerchant && out.length > MAX_ROWS + 1) {
      const tail = out.slice(MAX_ROWS)
      out = [
        ...out.slice(0, MAX_ROWS),
        {
          key: REST,
          label: `${tail.length} more`,
          category: tail[0].category,
          rest: true,
          total: tail.reduce((s, r) => s + r.total, 0),
          pct: tail.reduce((s, r) => s + r.pct, 0),
        },
      ]
    }
    return out
  }, [txns, byMerchant])

  if (rows.length === 0) {
    return <CardContent className="text-[12.5px] text-muted-foreground">Nothing here yet.</CardContent>
  }

  return (
    <div className="divide-y divide-[var(--border-subtle)]">
      {rows.map((r) => {
        const jump: TxFilterJump = byMerchant
          ? { category: focusCategory || undefined, merchant: r.rest ? undefined : r.key, month }
          : { category: r.key, month }
        // Categories drill in; merchants open their transactions
        const open = () => (byMerchant ? onJumpTx(jump) : onChangeFocus(r.key))
        return (
          <div
            key={r.key}
            className="cat-row"
            onClick={open}
            onKeyDown={onActivateKey(open)}
            role="button"
            tabIndex={0}
            title={byMerchant ? undefined : `See ${r.label} on its own`}
          >
            <span className="inline-flex items-center gap-2.5 text-[13px] font-[640] text-foreground truncate">
              {r.rest ? (
                <span className="truncate pl-[34px] text-muted-foreground">{r.label}</span>
              ) : (
                <>
                  {byMerchant ? (
                    <MerchantMark merchant={r.key} category={r.category} size={24} />
                  ) : (
                    <CategoryBadge category={r.key} size={24} />
                  )}
                  <span className="truncate">{r.label}</span>
                </>
              )}
            </span>
            <Progress value={Math.max(2, r.pct)} indicatorStyle={{ background: getCategoryColor(r.category) }} />
            <span className="text-[12px] text-muted-foreground text-right num">{r.pct.toFixed(0)}%</span>
            <button
              className="cat-open num"
              title={`View ${r.rest ? focusCategory : r.label} transactions`}
              onClick={(e) => {
                e.stopPropagation()
                onJumpTx(jump)
              }}
              onKeyDown={(e) => e.stopPropagation()}
            >
              {fmtMoney(r.total)}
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
  key: string
  label: string
  category: string
  rest: boolean
  cells: number[]
  total: number
}

function MonthGrid({
  year,
  txns,
  scoped,
  focusCategory,
  activeMonth,
  hoverCell,
  onHover,
  onChangeFocus,
  onSelectYear,
  onJumpTx,
}: {
  year: YearFilter
  txns: Transaction[]
  scoped: Transaction[]
  focusCategory: string | null
  activeMonth: string | null
  hoverCell: Readout | null
  onHover: (cell: Readout | null) => void
  onChangeFocus: (focus: string, replace?: boolean) => void
  onSelectYear: (year: YearFilter) => void
  onJumpTx: (filter: TxFilterJump) => void
}) {
  const byMerchant = focusCategory !== null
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
    for (const t of scoped) {
      const i = col.get(byYear ? String(t.year) : t.month)
      if (i === undefined) continue
      const key = byMerchant ? t.merchant : t.category
      let row = map.get(key)
      if (!row) {
        row = { key, label: key, category: t.category, rest: false, cells: cols.map(() => 0), total: 0 }
        map.set(key, row)
      }
      row.cells[i] += t.amount
      row.total += t.amount
    }
    // Totals count every row, so they match the headline even when a row rounds to nothing
    const all = Array.from(map.values())
    const colTotals = cols.map((_, i) => all.reduce((s, r) => s + r.cells[i], 0))
    let rows = all.filter((r) => r.cells.some((v) => Math.abs(v) >= 0.5)).sort((a, b) => b.total - a.total)
    if (byMerchant && rows.length > MAX_ROWS + 1) {
      const tail = rows.slice(MAX_ROWS)
      rows = [
        ...rows.slice(0, MAX_ROWS),
        {
          key: REST,
          label: `${tail.length} more`,
          category: tail[0].category,
          rest: true,
          cells: cols.map((_, i) => tail.reduce((s, r) => s + r.cells[i], 0)),
          total: tail.reduce((s, r) => s + r.total, 0),
        },
      ]
    }
    return {
      rows,
      colTotals,
      peak: Math.max(1, ...rows.flatMap((r) => (r.rest ? [] : r.cells))),
      total: colTotals.reduce((s, v) => s + v, 0),
    }
  }, [scoped, cols, byYear, byMerchant])

  const rowJump = (row: GridRow): TxFilterJump =>
    byMerchant
      ? { category: focusCategory || undefined, merchant: row.rest ? undefined : row.key }
      : { category: row.key }

  // Months open their transactions; years switch the whole page to that year.
  const openCell = (row: GridRow | null, c: Col) => {
    if (byYear) onSelectYear(c.key)
    else onJumpTx(row ? { ...rowJump(row), month: c.key } : { month: c.key, category: focusCategory || undefined })
  }

  const cellText = (v: number) => (byYear ? fmtMoney(v) : fmtCompact(v))

  // Labels drill in; amounts open transactions.
  const total = (value: number, jump: TxFilterJump | null, what: string, foot = false) => (
    <span className={`mx-end mx-total ${foot ? 'mx-foot' : ''}`}>
      {jump ? (
        <button className="cat-open" title={`View ${what} transactions`} onClick={() => onJumpTx(jump)}>
          {fmtMoney(value)}
          <ArrowRight size={12} />
        </button>
      ) : (
        fmtMoney(value)
      )}
    </span>
  )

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
          const label = row.rest ? (
            <span className="truncate pl-[30px] text-muted-foreground">{row.label}</span>
          ) : (
            <>
              {byMerchant ? (
                <MerchantMark merchant={row.key} category={row.category} size={22} />
              ) : (
                <CategoryBadge category={row.category} size={22} />
              )}
              <span className="truncate">{row.label}</span>
            </>
          )
          return (
            <Fragment key={row.key}>
              {row.rest ? (
                <span className="mx-label">{label}</span>
              ) : (
                <button
                  className="mx-label clickable"
                  onClick={() => (byMerchant ? onJumpTx(rowJump(row)) : onChangeFocus(row.key))}
                  title={byMerchant ? `View ${row.label} transactions` : `See ${row.label} on its own`}
                >
                  {label}
                  {!byMerchant && <ChevronRight className="mx-drill" size={13} />}
                </button>
              )}
              {row.cells.map((v, i) => {
                const c = cols[i]
                if (Math.abs(v) < 0.5) {
                  return <span key={c.key} className="mx-cell empty" />
                }
                const heat = v > 0 && !row.rest ? Math.sqrt(Math.min(1, v / grid.peak)) : 0
                const read = () => onHover({ label: row.label, col: c.key, name: c.name, value: v })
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
                    onClick={() => openCell(row, c)}
                  >
                    {cellText(v)}
                  </button>
                )
              })}
              {total(row.total, byMerchant ? null : rowJump(row), row.label)}
            </Fragment>
          )
        })}

        <span className="mx-label mx-foot text-muted-foreground">Total</span>
        {grid.colTotals.map((v, i) => (
          <span key={cols[i].key} className="mx-cell mx-foot">
            {Math.abs(v) >= 0.5 ? cellText(v) : ''}
          </span>
        ))}
        {total(grid.total, focusCategory ? { category: focusCategory } : null, focusCategory || '', true)}
      </div>
    </div>
  )
}
