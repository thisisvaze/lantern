import { Fragment, useMemo, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronRight } from 'lucide-react'
import type { FinancePayload, Transaction, TxFilterJump, YearFilter } from '../types'
import { dayLabel, fmtCompact, fmtMoney, fmtNumber, monthLabel, monthYearLabel, withCurrency } from '../format'
import { CategoryBadge, getCategoryColor, MerchantMark } from './Icons'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

interface Props {
  data: FinancePayload
  year: YearFilter
  txns: Transaction[]
  /** 'all', 'ex-travel', or a category name (the grid then breaks down by merchant) */
  focus: string
  onChangeFocus: (focus: string, replace?: boolean) => void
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
const MONTHS_12 = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']
const DAY_MS = 86400000

// Day-of-year on a leap calendar, so both years share one 366-slot axis.
const MONTH_OFFSETS = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335]
const DAYS = 366

const toMs = (date: string) => Date.parse(`${date}T00:00:00Z`)

function dayIndex(date: string): number {
  return MONTH_OFFSETS[Number(date.slice(5, 7)) - 1] + Number(date.slice(8, 10)) - 1
}

function dayIndexLabel(i: number): string {
  let m = 11
  while (m > 0 && MONTH_OFFSETS[m] > i) m -= 1
  return dayLabel(`2024-${MONTHS_12[m]}-${String(i - MONTH_OFFSETS[m] + 1).padStart(2, '0')}`)
}

function running(daily: number[]): number[] {
  let sum = 0
  return daily.map((v) => (sum += v))
}

function niceStep(raw: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))))
  const n = raw / pow
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * pow
}

export function TrendsTab({ data, year, txns, focus: rawFocus, onChangeFocus, onJumpTx }: Props) {
  const focus =
    rawFocus === ALL || rawFocus === EX_TRAVEL || data.categories.includes(rawFocus) ? rawFocus : ALL
  const focusCategory = focus === ALL || focus === EX_TRAVEL ? null : focus
  // "This year" colour: ink across categories, the category's own colour once inside one.
  const color = focusCategory ? getCategoryColor(focusCategory) : 'var(--ink-2)'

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
        last={range.last}
        focus={focus}
        focusCategory={focusCategory}
        color={color}
        onChangeFocus={onChangeFocus}
      />
      <MonthGrid
        year={year}
        txns={txns}
        scoped={scoped}
        focusCategory={focusCategory}
        onChangeFocus={onChangeFocus}
        onJumpTx={onJumpTx}
      />
    </>
  )
}

/* ---------- One number, one line. Hovering the line moves the number. ---------- */

function Hero({
  txns,
  span,
  first,
  last,
  focus,
  focusCategory,
  color,
  onChangeFocus,
}: {
  txns: Transaction[]
  span: Span | null
  first: string
  last: string
  focus: string
  focusCategory: string | null
  color: string
  onChangeFocus: (focus: string, replace?: boolean) => void
}) {
  const [hover, setHover] = useState<number | null>(null)

  const pace = useMemo(() => {
    let cur: number[]
    let prev: number[] | null = null
    let ticks: { at: number; label: string }[]
    let dateLabel: (i: number) => string

    if (span) {
      const curDaily = new Array<number>(DAYS).fill(0)
      const prevDaily = new Array<number>(DAYS).fill(0)
      for (const t of txns) {
        if (t.year === span.cur) curDaily[dayIndex(t.date)] += t.amount
        else if (t.year === span.prev) prevDaily[dayIndex(t.date)] += t.amount
      }
      cur = running(curDaily.slice(0, span.cutoffDay + 1))
      if (span.prev !== null) prev = running(prevDaily)
      ticks = MONTH_OFFSETS.map((at, m) => ({ at, label: monthLabel(`2024-${MONTHS_12[m]}`) }))
      dateLabel = dayIndexLabel
    } else {
      // All time: one continuous line from the first statement to the last.
      const t0 = toMs(first)
      const daily = new Array<number>(Math.round((toMs(last) - t0) / DAY_MS) + 1).fill(0)
      for (const t of txns) daily[Math.round((toMs(t.date) - t0) / DAY_MS)] += t.amount
      cur = running(daily)
      ticks = []
      for (let y = Number(first.slice(0, 4)); y <= Number(last.slice(0, 4)); y++) {
        for (const m of ['01', '07']) {
          const at = Math.round((toMs(`${y}-${m}-01`) - t0) / DAY_MS)
          if (at >= 0 && at < daily.length) ticks.push({ at, label: monthYearLabel(`${y}-${m}`) })
        }
      }
      dateLabel = (i) => dayLabel(new Date(t0 + i * DAY_MS).toISOString().slice(0, 10), true)
    }

    const slots = Math.max(1, (span ? DAYS : cur.length) - 1)
    const all = prev ? [...cur, ...prev] : cur
    const lo = Math.min(0, ...all)
    const hi = Math.max(1, ...all) * 1.08
    const y = (v: number) => 100 - ((v - lo) / (hi - lo)) * 100
    const x = (i: number) => (i / slots) * 100
    const path = (pts: number[]) => pts.map((v, i) => `${i ? 'L' : 'M'}${i} ${y(v).toFixed(2)}`).join('')
    const step = niceStep(hi / 3.2)
    const grid: number[] = []
    for (let v = step; y(v) > 9; v += step) grid.push(v)
    return {
      cur,
      prev,
      ticks,
      dateLabel,
      slots,
      x,
      y,
      grid,
      end: cur.length - 1,
      curPath: path(cur),
      prevPath: prev ? path(prev) : null,
    }
  }, [txns, span, first, last])

  const at = hover === null ? pace.end : Math.min(hover, pace.end)
  const value = pace.cur[at]
  const before = pace.prev ? pace.prev[at] : null
  const delta = before === null ? null : value - before

  const subject = focusCategory ? `Spent on ${focusCategory}` : 'Spent'
  const label =
    hover !== null
      ? `${subject} by ${pace.dateLabel(at)}`
      : span
        ? `${subject} in ${span.cur}`
        : `${subject} since ${monthYearLabel(first.slice(0, 7))}`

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
            {span && delta !== null && before !== null && (
              <div className={`hero-delta num ${delta < -0.5 ? 'green' : ''}`}>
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
                {hover !== null || span.partial ? `by ${dayIndexLabel(at)}, ${span.prev}` : `in ${span.prev}`}
              </div>
            )}
          </div>
          <div className="hero-side">
            {focusCategory ? (
              <span />
            ) : (
              <Tabs
                value={focus === EX_TRAVEL ? 'ex' : 'all'}
                onValueChange={(v) => onChangeFocus(v === 'ex' ? EX_TRAVEL : ALL, true)}
              >
                <TabsList>
                  <TabsTrigger value="all">All</TabsTrigger>
                  <TabsTrigger value="ex">Ex-travel</TabsTrigger>
                </TabsList>
              </Tabs>
            )}
            {span && span.prev !== null && (
              <div className="hero-key num">
                <span className="yr-key">
                  <i style={{ background: color }} />
                  {span.cur}
                </span>
                <span className="yr-key">
                  <i style={{ background: 'var(--prev)' }} />
                  {span.prev}
                </span>
              </div>
            )}
          </div>
        </div>

        <div
          className="pace"
          onMouseMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            const i = Math.round(((e.clientX - box.left) / box.width) * pace.slots)
            setHover(Math.max(0, Math.min(pace.slots, i)))
          }}
          onMouseLeave={() => setHover(null)}
        >
          {pace.grid.map((v) => (
            <div key={v} className="pace-grid" style={{ top: `${pace.y(v)}%` }}>
              <span className="num">{withCurrency(v >= 1000 ? `${fmtNumber(v / 1000, 1)}k` : fmtNumber(v, 0))}</span>
            </div>
          ))}
          <svg viewBox={`0 0 ${pace.slots} 100`} preserveAspectRatio="none" aria-hidden="true">
            {pace.prevPath && <path d={pace.prevPath} stroke="var(--prev)" strokeWidth={2} />}
            <path d={pace.curPath} stroke={color} strokeWidth={2} />
          </svg>
          {hover !== null && <div className="pace-cursor" style={{ left: `${pace.x(at)}%` }} />}
          {before !== null && (
            <div
              className="pace-dot"
              style={{ left: `${pace.x(at)}%`, top: `${pace.y(before)}%`, background: 'var(--prev)' }}
            />
          )}
          <div className="pace-dot" style={{ left: `${pace.x(at)}%`, top: `${pace.y(value)}%`, background: color }} />
        </div>
        <div className="pace-months">
          {pace.ticks.map((t) => (
            <span key={t.at} style={{ left: `${pace.x(t.at)}%` }}>
              {t.label}
            </span>
          ))}
        </div>
      </div>
    </Card>
  )
}

/* ---------- What Overview does not show: every category, month by month. ---------- */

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
  onJumpTx,
}: {
  year: YearFilter
  txns: Transaction[]
  scoped: Transaction[]
  focusCategory: string | null
  onChangeFocus: (focus: string, replace?: boolean) => void
  onJumpTx: (filter: TxFilterJump) => void
}) {
  const byMerchant = focusCategory !== null
  // Hovered cell is read out in the card header, so nothing floats over the neighbours.
  const [hoverCell, setHoverCell] = useState<{ label: string; month: string; value: number } | null>(null)

  const months = useMemo(() => {
    if (year !== 'all') return MONTHS_12.map((m) => `${year}-${m}`)
    return Array.from(new Set(txns.map((t) => t.month))).sort().slice(-12)
  }, [txns, year])

  const grid = useMemo(() => {
    const col = new Map(months.map((m, i) => [m, i]))
    const map = new Map<string, Row>()
    for (const t of scoped) {
      const i = col.get(t.month)
      if (i === undefined) continue
      const key = byMerchant ? t.merchant : t.category
      let row = map.get(key)
      if (!row) {
        row = { key, label: key, category: t.category, rest: false, cells: months.map(() => 0), total: 0 }
        map.set(key, row)
      }
      row.cells[i] += t.amount
      row.total += t.amount
    }
    let rows = Array.from(map.values())
      .filter((r) => r.cells.some((v) => Math.abs(v) >= 0.5))
      .sort((a, b) => b.total - a.total)
    if (byMerchant && rows.length > MAX_GRID_ROWS + 1) {
      const tail = rows.slice(MAX_GRID_ROWS)
      rows = [
        ...rows.slice(0, MAX_GRID_ROWS),
        {
          key: REST,
          label: `${tail.length} more`,
          category: tail[0].category,
          rest: true,
          cells: months.map((_, i) => tail.reduce((s, r) => s + r.cells[i], 0)),
          total: tail.reduce((s, r) => s + r.total, 0),
        },
      ]
    }
    const colTotals = months.map((_, i) => rows.reduce((s, r) => s + r.cells[i], 0))
    return {
      rows,
      colTotals,
      peak: Math.max(1, ...rows.flatMap((r) => (r.rest ? [] : r.cells))),
      total: colTotals.reduce((s, v) => s + v, 0),
    }
  }, [scoped, months, byMerchant])

  const rowJump = (row: Row): TxFilterJump =>
    byMerchant
      ? { category: focusCategory || undefined, merchant: row.rest ? undefined : row.key }
      : { category: row.key }

  // Labels drill in; amounts open transactions (same as the Overview rows).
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
        <CardTitle>By month</CardTitle>
        <CardDescription className="num truncate">
          {hoverCell ? (
            <>
              {hoverCell.label} · {monthYearLabel(hoverCell.month)}{' '}
              <strong className={`font-[680] ${hoverCell.value < 0 ? 'green' : 'text-foreground'}`}>
                {fmtMoney(hoverCell.value, 2)}
              </strong>
            </>
          ) : (
            year === 'all' && 'Last 12 months'
          )}
        </CardDescription>
      </CardHeader>

      {grid.rows.length === 0 ? (
        <CardContent className="text-[12.5px] text-muted-foreground">Nothing here yet.</CardContent>
      ) : (
        <div className="overflow-x-auto">
          <div
            className="mx num"
            style={{ gridTemplateColumns: `178px repeat(${months.length}, minmax(0, 1fr)) 84px` }}
            onMouseOver={(e) => {
              if (!(e.target as HTMLElement).closest('button.mx-cell')) setHoverCell(null)
            }}
            onMouseLeave={() => setHoverCell(null)}
          >
            <span />
            {months.map((ym) => (
              <button
                key={ym}
                className={`mx-head ${hoverCell?.month === ym ? 'on' : ''}`}
                onClick={() => onJumpTx({ month: ym, category: focusCategory || undefined })}
                title={`View ${monthYearLabel(ym)} transactions`}
              >
                {monthLabel(ym)}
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
                    if (Math.abs(v) < 0.5) {
                      return <span key={months[i]} className="mx-cell empty" />
                    }
                    const heat = v > 0 && !row.rest ? Math.sqrt(Math.min(1, v / grid.peak)) : 0
                    const read = () => setHoverCell({ label: row.label, month: months[i], value: v })
                    return (
                      <button
                        key={months[i]}
                        className={`mx-cell ${v < 0 ? 'green' : ''}`}
                        style={
                          v > 0
                            ? { background: `color-mix(in srgb, ${tint} ${Math.round(7 + heat * 45)}%, transparent)` }
                            : undefined
                        }
                        onMouseEnter={read}
                        onFocus={read}
                        onBlur={() => setHoverCell(null)}
                        onClick={() => onJumpTx({ ...rowJump(row), month: months[i] })}
                      >
                        {fmtCompact(v)}
                      </button>
                    )
                  })}
                  {total(row.total, byMerchant ? null : rowJump(row), row.label)}
                </Fragment>
              )
            })}

            <span className="mx-label mx-foot text-muted-foreground">Total</span>
            {grid.colTotals.map((v, i) => (
              <span key={months[i]} className="mx-cell mx-foot">
                {Math.abs(v) >= 0.5 ? fmtCompact(v) : ''}
              </span>
            ))}
            {total(grid.total, focusCategory ? { category: focusCategory } : null, focusCategory || '', true)}
          </div>
        </div>
      )}
    </Card>
  )
}
