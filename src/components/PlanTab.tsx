import { useCallback, useMemo } from 'react'
import type { FinancePayload, IncomeLine, PlanSettings } from '../types'
import { fmtMoney, fmtNumber } from '../format'
import { ASKS } from '../prompts'
import { AskAgent } from './AskAgent'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface Props {
  data: FinancePayload
  onUpdatePlan: (patch: Partial<PlanSettings>) => void
}

export function PlanTab({ data, onUpdatePlan }: Props) {
  const plan = data.settings.plan
  const home = data.profile.currency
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

      {keyDates.length === 0 && notes.length === 0 && <AskAgent ask={ASKS.plan} />}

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

    </>
  )
}
