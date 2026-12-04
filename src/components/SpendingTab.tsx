import { Fragment, useMemo, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronRight } from 'lucide-react'
import type { FinancePayload, Transaction, TxFilterJump, YearFilter } from '../types'
import { dayLabel, fmtCompact, fmtMoney, monthLabel, monthYearLabel } from '../format'
import { CategoryBadge, getCategoryColor, MerchantMark } from './Icons'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

interface Props {
  data: FinancePayload
  year: YearFilter
  txns: Transaction[]
  /** 'all', 'ex-travel', or a category name (the table then breaks down by merchant) */
  focus: string
  onChangeFocus: (focus: string, replace?: boolean) => void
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

const ALL = 'all'
const EX_TRAVEL = 'ex-travel'
const REST = '__rest__'
const MAX_GRID_ROWS = 12
const MAX_MERCHANTS = 11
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
  focus: rawFocus,
  onChangeFocus,
  onSelectYear,
  onJumpTx,
}: Props) {
  const focus =
    rawFocus === ALL || rawFocus === EX_TRAVEL || data.categories.includes(rawFocus) ? rawFocus : ALL
  const focusCategory = focus === ALL || focus === EX_TRAVEL ? null : focus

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
        onChangeFocus={onChangeFocus}
      />
      <MonthGrid
        year={year}
        txns={txns}
        scoped={scoped}
        focusCategory={focusCategory}
        onChangeFocus={onChangeFocus}
        onSelectYear={onSelectYear}
        onJumpTx={onJumpTx}
      />
      {!focusCategory && <TopMerchants txns={scoped} onJumpTx={onJumpTx} />}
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

/* ---------- Every category, month by month (or year by year for All). ---------- */

interface Col {
  key: string
  label: string
  name: string
}

interface Row {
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
  onChangeFocus,
  onSelectYear,
  onJumpTx,
}: {
  year: YearFilter
  txns: Transaction[]
  scoped: Transaction[]
  focusCategory: string | null
  onChangeFocus: (focus: string, replace?: boolean) => void
  onSelectYear: (year: YearFilter) => void
  onJumpTx: (filter: TxFilterJump) => void
}) {
  const byMerchant = focusCategory !== null
  const byYear = year === 'all'
  // Hovered cell is read out in the card header, so nothing floats over the neighbours.
  const [hoverCell, setHoverCell] = useState<{ label: string; col: Col; value: number } | null>(null)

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
    const map = new Map<string, Row>()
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
    if (byMerchant && rows.length > MAX_GRID_ROWS + 1) {
      const tail = rows.slice(MAX_GRID_ROWS)
      rows = [
        ...rows.slice(0, MAX_GRID_ROWS),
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

  const rowJump = (row: Row): TxFilterJump =>
    byMerchant
      ? { category: focusCategory || undefined, merchant: row.rest ? undefined : row.key }
      : { category: row.key }

  // Months open their transactions; years switch the whole page to that year.
  const openCell = (row: Row | null, c: Col) => {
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

  return (
    <Card>
      <CardHeader>
        <CardTitle>{byYear ? 'By year' : 'By month'}</CardTitle>
        <CardDescription className="num truncate">
          {hoverCell && (
            <>
              {hoverCell.label} · {hoverCell.col.name}{' '}
              <strong className={`font-[680] ${hoverCell.value < 0 ? 'green' : 'text-foreground'}`}>
                {fmtMoney(hoverCell.value, 2)}
              </strong>
            </>
          )}
        </CardDescription>
      </CardHeader>

      {grid.rows.length === 0 ? (
        <CardContent className="text-[12.5px] text-muted-foreground">Nothing here yet.</CardContent>
      ) : (
        <div className="overflow-x-auto">
          <div
            className="mx num"
            style={{
              gridTemplateColumns: byYear
                ? `minmax(178px, 1fr) repeat(${cols.length}, 104px) 84px`
                : `178px repeat(${cols.length}, minmax(0, 1fr)) 84px`,
            }}
            onMouseOver={(e) => {
              if (!(e.target as HTMLElement).closest('button.mx-cell')) setHoverCell(null)
            }}
            onMouseLeave={() => setHoverCell(null)}
          >
            <span />
            {cols.map((c) => (
              <button
                key={c.key}
                className={`mx-head ${hoverCell?.col.key === c.key ? 'on' : ''}`}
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
                    const read = () => setHoverCell({ label: row.label, col: c, value: v })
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
                        onBlur={() => setHoverCell(null)}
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
      )}
    </Card>
  )
}

/* ---------- Where it went: the biggest merchants in the same scope as the table. ---------- */

function TopMerchants({ txns, onJumpTx }: { txns: Transaction[]; onJumpTx: (filter: TxFilterJump) => void }) {
  const merchants = useMemo(() => {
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
  }, [txns])

  if (merchants.length === 0) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle>Top merchants</CardTitle>
      </CardHeader>
      <div className="divide-y divide-[var(--border-subtle)]">
        {merchants.map((m) => (
          <div
            key={m.merchant}
            className="flex items-center justify-between gap-3 px-[18px] py-2.5 cursor-pointer hover:bg-[var(--hover)] transition-colors"
            onClick={() => onJumpTx({ merchant: m.merchant })}
            onKeyDown={onActivateKey(() => onJumpTx({ merchant: m.merchant }))}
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
  )
}
