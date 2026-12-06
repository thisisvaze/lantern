import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Luggage } from 'lucide-react'
import type { FinancePayload, Transaction, Trip, YearFilter } from '../types'
import { dayLabel, fmtMoney, monthYearLabel } from '../format'
import { MerchantMark } from './Icons'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'

type Part = NonNullable<Transaction['tripPart']>

interface Props {
  /** Transactions carry what was really spent in `amount` (refunds and splits applied). */
  data: FinancePayload
  year: YearFilter
  /** Moves a charge to a trip, or to none of them with "none". */
  onSetTrip: (txId: string, tripId: string) => void
}

interface TripView {
  trip: Trip
  rows: Transaction[]
  total: number
  parts: Record<Part, number>
  /** Where the money went while away, for telling an unnamed trip apart. */
  hint: string
}

const NONE = 'none'
const LOOSE = 'loose'
const TX_PREVIEW = 12
const PARTS: [Part, string][] = [
  ['transport', 'Getting there'],
  ['stay', 'Stays'],
  ['away', 'While away'],
]

function tripDays(trip: Trip): number {
  return Math.round((Date.parse(trip.end) - Date.parse(trip.start)) / 86_400_000) + 1
}

function tripDates(trip: Trip): string {
  if (trip.start === trip.end) return dayLabel(trip.start, true)
  const sameYear = trip.start.slice(0, 4) === trip.end.slice(0, 4)
  if (sameYear && trip.start.slice(5, 7) === trip.end.slice(5, 7)) {
    return `${dayLabel(trip.start)} – ${Number(trip.end.slice(8, 10))}, ${trip.end.slice(0, 4)}`
  }
  return `${dayLabel(trip.start, !sameYear)} – ${dayLabel(trip.end, true)}`
}

function byDate(a: Transaction, b: Transaction): number {
  return a.date.localeCompare(b.date) || b.amount - a.amount
}

export function TripsTab({ data, year, onSetTrip }: Props) {
  const [openId, setOpenId] = useState<string | null>(null)
  const trips = useMemo(() => data.trips ?? [], [data.trips])

  const { views, loose } = useMemo(() => {
    const rowsByTrip = new Map<string, Transaction[]>()
    const looseRows: Transaction[] = []
    for (const t of data.transactions) {
      if (t.trip) {
        const rows = rowsByTrip.get(t.trip)
        if (rows) rows.push(t)
        else rowsByTrip.set(t.trip, [t])
      } else if (t.tripPart && (year === 'all' || String(t.year) === year)) {
        looseRows.push(t)
      }
    }
    // Trips still ahead have no year of their own yet; they show with the newest one
    const newest = String(Math.max(...data.years))
    const shown = trips.filter((trip) =>
      trip.upcoming ? year === 'all' || year === newest : year === 'all' || trip.start.startsWith(year),
    )
    const list = shown
      .map((trip): TripView => {
        const rows = (rowsByTrip.get(trip.id) ?? []).sort(byDate)
        const parts: Record<Part, number> = { transport: 0, stay: 0, away: 0 }
        const away = new Map<string, number>()
        for (const t of rows) {
          const part = t.tripPart ?? 'away'
          parts[part] += t.amount
          if (part === 'away') away.set(t.merchant, (away.get(t.merchant) || 0) + t.amount)
        }
        const hint = [...away.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([merchant]) => merchant)
          .join(', ')
        return { trip, rows, total: parts.transport + parts.stay + parts.away, parts, hint }
      })
      .sort((a, b) => b.trip.start.localeCompare(a.trip.start))
    return { views: list, loose: looseRows.sort(byDate) }
  }, [data.transactions, data.years, trips, year])

  const taken = views.filter((v) => !v.trip.upcoming)
  const ahead = views.filter((v) => v.trip.upcoming)
  const total = taken.reduce((s, v) => s + v.total, 0)
  const days = taken.reduce((s, v) => s + tripDays(v.trip), 0)
  const booked = ahead.reduce((s, v) => s + v.total, 0)
  const looseTotal = loose.reduce((s, t) => s + t.amount, 0)

  // Newest first, so a booking is one click from the trip it was most likely for
  const options = useMemo(
    () =>
      [...trips]
        .sort((a, b) => b.start.localeCompare(a.start))
        .map((trip) => ({
          id: trip.id,
          label: trip.name ? `${trip.name} · ${monthYearLabel(trip.start.slice(0, 7))}` : tripDates(trip),
        })),
    [trips],
  )

  if (views.length === 0 && loose.length === 0) {
    return (
      <Card>
        <CardContent className="text-[12.5px] text-muted-foreground">
          {trips.length === 0 ? 'No trips found in your statements yet.' : `No trips in ${year}.`}
        </CardContent>
      </Card>
    )
  }

  return (
    <>
      <Card>
        <div className="hero">
          <div className="hero-label">{year === 'all' ? 'Spent on trips' : `Spent on trips in ${year}`}</div>
          <div className="hero-value num">{fmtMoney(total)}</div>
          <div className="hero-sub num">
            {taken.length} {taken.length === 1 ? 'trip' : 'trips'} · {days} {days === 1 ? 'day' : 'days'} away
            {ahead.length > 0 && ` · ${fmtMoney(booked)} booked for ${ahead.length} still to come`}
          </div>
        </div>
      </Card>

      <Card>
        <div className="divide-y divide-[var(--border-subtle)]">
          {views.map((v) => (
            <Collapsible
              key={v.trip.id}
              open={openId === v.trip.id}
              onOpenChange={(open) => setOpenId(open ? v.trip.id : null)}
            >
              <CollapsibleTrigger className="flex items-center justify-between gap-3 px-[18px] py-2.5 w-full text-left bg-transparent border-0 cursor-pointer hover:bg-[var(--hover)] transition-colors focus:outline-none">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {openId === v.trip.id ? (
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13.5px] font-semibold text-foreground font-heading truncate num">
                        {v.trip.name || tripDates(v.trip)}
                      </span>
                      {v.trip.upcoming && <Badge variant="secondary">Upcoming</Badge>}
                    </div>
                    <div className="text-[12px] text-muted-foreground truncate mt-0.5 num">
                      {v.trip.name ? tripDates(v.trip) : v.hint}
                    </div>
                  </div>
                </div>
                <div className="text-right whitespace-nowrap num shrink-0">
                  <div className="text-[14px] font-[760] font-heading text-foreground">{fmtMoney(v.total)}</div>
                  <div className="text-[11.5px] text-muted-foreground">
                    {tripDays(v.trip)} {tripDays(v.trip) === 1 ? 'day' : 'days'}
                  </div>
                </div>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <TripRows
                  rows={v.rows}
                  summary={PARTS.filter(([part]) => v.parts[part] >= 0.5)
                    .map(([part, label]) => `${label} ${fmtMoney(v.parts[part])}`)
                    .join(' · ')}
                  empty="Nothing charged for this trip yet."
                  options={options}
                  onSetTrip={onSetTrip}
                />
              </CollapsibleContent>
            </Collapsible>
          ))}

          {loose.length > 0 && (
            <Collapsible open={openId === LOOSE} onOpenChange={(open) => setOpenId(open ? LOOSE : null)}>
              <CollapsibleTrigger className="flex items-center justify-between gap-3 px-[18px] py-2.5 w-full text-left bg-transparent border-0 cursor-pointer hover:bg-[var(--hover)] transition-colors focus:outline-none">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {openId === LOOSE ? (
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-semibold text-foreground font-heading truncate">
                      Bookings not on a trip
                    </div>
                    <div className="text-[12px] text-muted-foreground truncate mt-0.5 num">
                      {loose.length} {loose.length === 1 ? 'charge' : 'charges'} to place
                    </div>
                  </div>
                </div>
                <div className="text-[14px] font-[760] font-heading text-muted-foreground num shrink-0">
                  {fmtMoney(looseTotal)}
                </div>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <TripRows
                  rows={loose}
                  summary="Flights and stays charged outside any trip's dates. Pick the trip each one was for."
                  empty=""
                  options={options}
                  onSetTrip={onSetTrip}
                  pickerAlwaysShown
                />
              </CollapsibleContent>
            </Collapsible>
          )}
        </div>
      </Card>
    </>
  )
}

function TripRows({
  rows,
  summary,
  empty,
  options,
  onSetTrip,
  pickerAlwaysShown = false,
}: {
  rows: Transaction[]
  summary: string
  empty: string
  options: { id: string; label: string }[]
  onSetTrip: (txId: string, tripId: string) => void
  /** Placing is the point of the list; elsewhere the menu waits for the pointer. */
  pickerAlwaysShown?: boolean
}) {
  const [showAll, setShowAll] = useState(false)
  const visible = showAll ? rows : rows.slice(0, TX_PREVIEW)
  const hidden = rows.length - visible.length

  return (
    <div className="bg-secondary border-t border-[var(--border-subtle)]">
      <div className="px-[18px] pl-11 pt-2.5 pb-1.5 text-[12px] text-[var(--ink-2)] num">
        {rows.length === 0 ? empty : summary}
      </div>
      {visible.map((t) => {
        const detail = t.itemDetail || (t.raw.toLowerCase() !== t.merchant.toLowerCase() ? t.raw : null)
        return (
          <div key={t.id} className="group flex items-start justify-between gap-2 px-[18px] pl-11 py-2">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <div className="mt-0.5 shrink-0">
                <MerchantMark merchant={t.merchant} category={t.category} size={22} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-semibold text-[13px] text-foreground truncate">{t.merchant}</span>
                  <span className="num whitespace-nowrap shrink-0 text-[11.5px] text-muted-foreground">
                    {dayLabel(t.date, true)}
                  </span>
                  {t.foreign && (
                    <Badge variant="secondary" className="num shrink-0">
                      {t.foreign}
                    </Badge>
                  )}
                </div>
                <div className="text-[11.5px] text-muted-foreground truncate mt-0.5">
                  {t.category} · {t.account}
                  {detail ? ` · ${detail}` : ''}
                </div>
              </div>
            </div>
            <div className="flex items-start gap-1 shrink-0">
              <Select value={t.trip ?? ''} onValueChange={(id) => onSetTrip(t.id, id)}>
                <SelectTrigger
                  size="icon"
                  aria-label="Move to a trip"
                  title="Move to a trip"
                  className={
                    pickerAlwaysShown
                      ? undefined
                      : 'opacity-0 group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100'
                  }
                >
                  <Luggage className="h-3.5 w-3.5 text-muted-foreground" />
                </SelectTrigger>
                <SelectContent align="end">
                  {options.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      <span className="num">{o.label}</span>
                    </SelectItem>
                  ))}
                  <SelectItem value={NONE}>Not a trip</SelectItem>
                </SelectContent>
              </Select>
              <div className="text-right font-[680] text-[13px] num min-w-[78px]">{fmtMoney(t.amount, 2)}</div>
            </div>
          </div>
        )
      })}
      {hidden > 0 ? (
        <button
          type="button"
          className="w-full px-[18px] py-2.5 text-[12px] text-muted-foreground hover:text-foreground bg-transparent border-0 cursor-pointer text-center transition-colors num"
          onClick={() => setShowAll(true)}
        >
          Show {hidden} more
        </button>
      ) : (
        <div className="h-1.5" />
      )}
    </div>
  )
}
