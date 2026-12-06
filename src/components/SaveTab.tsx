import { useMemo, useState } from 'react'
import { Check, ChevronDown, ChevronRight, RotateCcw } from 'lucide-react'
import type { FinancePayload, LeakStatus, Transaction, TxFilterJump, YearFilter } from '../types'
import { fmtMoney, fmtSigned } from '../format'
import { ASKS } from '../prompts'
import { AskAgent } from './AskAgent'
import { AccountBadge, CategoryBadge, MerchantMark } from './Icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

interface Props {
  data: FinancePayload
  year: YearFilter
  txns: Transaction[]
  onUpdateLeakStatus: (id: string, status: LeakStatus) => void
  onUpdateTrim: (category: string, pct: number) => void
  onJumpTx: (filter: TxFilterJump) => void
}

type LeakView = 'todo' | 'done' | 'keep'

const LIFESTYLE_CATS = [
  { key: 'Food Delivery', label: 'Food delivery' },
  { key: 'Convenience', label: 'Convenience stores' },
  { key: 'Cafes & Treats', label: 'Cafes, coffee & treats' },
]

export function SaveTab({ data, year, txns, onUpdateLeakStatus, onUpdateTrim, onJumpTx }: Props) {
  const [leakView, setLeakView] = useState<LeakView>('todo')
  const [spendView, setSpendView] = useState<LeakView>('todo')
  const [showAllSpend, setShowAllSpend] = useState(false)
  const [expandedItem, setExpandedItem] = useState<string | null>(null)
  const [recView, setRecView] = useState<'active' | 'all'>('active')
  const [expandedSub, setExpandedSub] = useState<string | null>(null)

  const leakStatus = data.settings.leakStatus || {}
  const trims = data.settings.lifestyleTrim || {}
  const recurring = data.recurringByYear[year] || data.recurringByYear[String(data.years[0])] || []

  const lifestyleRows = useMemo(() => {
    return LIFESTYLE_CATS.map(({ key, label }) => {
      const catTxns = txns.filter((t) => t.category === key)
      const spend = Math.max(0, catTxns.reduce((s, t) => s + t.amount, 0))
      const trimPct = trims[key] ?? 0
      const annualSave = Math.round((spend * trimPct) / 100)
      return { key, label, count: catTxns.length, spend, trimPct, annualSave }
    })
  }, [txns, trims])

  const { groupedOnce, groupedHabits, hasHabits } = useMemo(() => {
    const once = {
      todo: [] as typeof data.leaks,
      done: [] as typeof data.leaks,
      keep: [] as typeof data.leaks,
    }
    const habits = {
      todo: [] as typeof data.leaks,
      done: [] as typeof data.leaks,
      keep: [] as typeof data.leaks,
    }
    for (const item of data.leaks) {
      const isHabit = (item.cadence || (item.kind === 'spend' ? 'habit' : 'once')) === 'habit'
      const target = isHabit ? habits : once
      const st: LeakStatus = leakStatus[item.id] || item.defaultStatus
      if (st === 'done') target.done.push(item)
      else if (st === 'keep') target.keep.push(item)
      else target.todo.push(item)
    }
    return {
      groupedOnce: once,
      groupedHabits: habits,
      hasHabits: habits.todo.length + habits.done.length + habits.keep.length > 0,
    }
  }, [data.leaks, leakStatus])

  const summary = useMemo(() => {
    const todoItems = [...groupedOnce.todo, ...groupedHabits.todo]
    const doneItems = [...groupedOnce.done, ...groupedHabits.done]
    const todoAmt = todoItems.reduce((s, l) => s + l.annualSavings, 0)
    const doneAmt = doneItems.reduce((s, l) => s + l.annualSavings, 0)
    const onceTodoAmt = groupedOnce.todo.reduce((s, l) => s + l.annualSavings, 0)
    const habitTodoAmt = groupedHabits.todo.reduce((s, l) => s + l.annualSavings, 0)
    const lifestyleAmt = lifestyleRows.reduce((s, r) => s + r.annualSave, 0)
    return {
      todoAmt,
      todoCount: todoItems.length,
      doneAmt,
      doneCount: doneItems.length,
      onceDoneCount: groupedOnce.done.length,
      habitDoneCount: groupedHabits.done.length,
      onceTodoAmt,
      habitTodoAmt,
      lifestyleAmt,
    }
  }, [groupedOnce, groupedHabits, lifestyleRows])

  const cancelledMerchants = useMemo(() => {
    const s = new Set<string>()
    for (const leak of groupedOnce.done) {
      if (leak.merchant) s.add(leak.merchant)
    }
    return s
  }, [groupedOnce.done])

  const latestTxMs = useMemo(() => {
    let max = 0
    for (const t of txns) {
      const ms = Date.parse(t.date)
      if (!Number.isNaN(ms) && ms > max) max = ms
    }
    return max
  }, [txns])

  const isStoppedMonthly = (sub: { lastDate: string; latestAmount: number; annualized: number }) => {
    if (!latestTxMs) return false
    if (Math.abs(sub.annualized - sub.latestAmount) < 1) return false
    const lastMs = Date.parse(sub.lastDate)
    return !Number.isNaN(lastMs) && (latestTxMs - lastMs) / 86400000 > 75
  }

  const annotatedRecurring = useMemo(() => {
    return recurring.map((sub) => {
      const isCancelled = cancelledMerchants.has(sub.merchant)
      const isStopped = !isCancelled && isStoppedMonthly(sub)
      return { sub, isCancelled, isStopped, isInactive: isCancelled || isStopped }
    })
  }, [recurring, cancelledMerchants, latestTxMs])

  const activeRecurring = useMemo(
    () => annotatedRecurring.filter((r) => !r.isInactive),
    [annotatedRecurring],
  )

  const visibleRecurring = recView === 'active' ? activeRecurring : annotatedRecurring
  const recurringTotal = useMemo(
    () => activeRecurring.reduce((s, r) => s + r.sub.annualized, 0),
    [activeRecurring],
  )

  const renderRows = (items: typeof data.leaks, view: LeakView, isHabit: boolean) => {
    if (items.length === 0) {
      return (
        <div className="py-6 px-4 text-center text-[12.5px] text-muted-foreground">
          {view === 'todo'
            ? isHabit
              ? 'All caught up — no habits left to try.'
              : 'All caught up — no one-time fixes left.'
            : view === 'done'
              ? isHabit
                ? 'No habits marked active yet.'
                : 'Nothing marked done yet.'
              : isHabit
                ? 'No skipped habits.'
                : 'No kept items.'}
        </div>
      )
    }

    return items.map((leak) => {
      const isOpen = expandedItem === leak.id
      const jumpFilter: TxFilterJump | null = leak.merchant
        ? { merchant: leak.merchant }
        : leak.category
          ? { category: leak.category }
          : null
      const shortLine = leak.summary || leak.detail

      return (
        <Collapsible
          key={leak.id}
          open={isOpen}
          onOpenChange={(open) => setExpandedItem(open ? leak.id : null)}
        >
          <CollapsibleTrigger className="flex items-center justify-between gap-3 px-[18px] py-2.5 w-full text-left bg-transparent border-0 cursor-pointer hover:bg-[var(--hover)] transition-colors focus:outline-none">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              {isOpen ? (
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              )}
              <MerchantMark
                merchant={leak.logo ?? leak.merchant}
                category={
                  leak.category ||
                  (leak.kind === 'banking'
                    ? 'Fees & Banking'
                    : leak.kind === 'spend'
                      ? 'Shopping'
                      : 'Bills & Subs')
                }
                size={26}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-[13.5px] font-semibold text-foreground font-heading truncate">
                    {leak.title}
                  </span>
                  {view === 'done' && (
                    <Badge variant="success">{isHabit ? 'Doing' : 'Done'}</Badge>
                  )}
                  {view === 'keep' && (
                    <Badge variant="secondary">{isHabit ? 'Skipped' : 'Kept'}</Badge>
                  )}
                </div>
                {shortLine && (
                  <div className="text-[12px] text-muted-foreground truncate mt-0.5 num">
                    {shortLine}
                  </div>
                )}
              </div>
            </div>

            <div className="text-right whitespace-nowrap num shrink-0">
              <div
                className={`text-[14px] font-[760] font-heading ${
                  view === 'keep' ? 'text-muted-foreground' : 'green'
                }`}
              >
                {view === 'keep'
                  ? `${fmtMoney(leak.annualSavings)}/yr`
                  : `+${fmtMoney(leak.annualSavings)}/yr`}
              </div>
              <div className="text-[11.5px] text-muted-foreground">
                {fmtMoney(leak.monthlySavings)}/mo
              </div>
            </div>
          </CollapsibleTrigger>

          <CollapsibleContent>
            <div className="bg-secondary px-[18px] pl-11 py-3 border-t border-[var(--border-subtle)] flex flex-col gap-2.5">
              {leak.detail && (
                <div className="text-[12.5px] text-[var(--ink-2)] leading-relaxed">
                  {leak.detail}
                </div>
              )}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="inline-flex items-center gap-1.5">
                  {view === 'todo' ? (
                    <>
                      <Button
                        variant="success"
                        size="xs"
                        onClick={() => onUpdateLeakStatus(leak.id, 'done')}
                      >
                        <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                        {isHabit ? 'Doing' : 'Done'}
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        className="text-muted-foreground hover:text-foreground"
                        onClick={() => onUpdateLeakStatus(leak.id, 'keep')}
                      >
                        {isHabit ? 'Skip' : 'Keep'}
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="outline"
                      size="xs"
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() => onUpdateLeakStatus(leak.id, 'open')}
                    >
                      <RotateCcw className="h-3 w-3" />
                      Undo
                    </Button>
                  )}
                </div>
                {jumpFilter && (
                  <Button
                    variant="link"
                    className="text-[12px]"
                    onClick={() => onJumpTx(jumpFilter)}
                  >
                    View transactions →
                  </Button>
                )}
              </div>
            </div>
          </CollapsibleContent>
        </Collapsible>
      )
    })
  }

  const showHabitTabs = groupedHabits.done.length > 0 || groupedHabits.keep.length > 0
  const activeHabitView: LeakView = showHabitTabs ? spendView : 'todo'
  const allHabitsInView = groupedHabits[activeHabitView]
  const HABIT_PREVIEW = 4
  const collapseHabits =
    activeHabitView === 'todo' && !showAllSpend && allHabitsInView.length > HABIT_PREVIEW
  const visibleHabits = collapseHabits ? allHabitsInView.slice(0, HABIT_PREVIEW) : allHabitsInView
  const hiddenHabitCount = allHabitsInView.length - visibleHabits.length
  const hiddenHabitTotal = collapseHabits
    ? allHabitsInView.slice(HABIT_PREVIEW).reduce((s, l) => s + l.annualSavings, 0)
    : 0

  const lockedSub =
    summary.onceDoneCount > 0 && summary.habitDoneCount > 0
      ? `${summary.onceDoneCount} done · ${summary.habitDoneCount} ${summary.habitDoneCount === 1 ? 'habit' : 'habits'}`
      : summary.habitDoneCount > 0
        ? `${summary.habitDoneCount} ${summary.habitDoneCount === 1 ? 'habit' : 'habits'} active`
        : `${summary.doneCount} done`

  return (
    <>
      <section className="stat-strip cols-3">
        <div
          className="stat-cell clickable"
          onClick={() => {
            setLeakView('todo')
            setSpendView('todo')
          }}
          role="button"
          tabIndex={0}
        >
          <span className="stat-label">Open savings</span>
          <span className="stat-value num green">+{fmtMoney(summary.todoAmt)}/yr</span>
          <span className="stat-sub num">
            {summary.todoCount} open · {fmtMoney(summary.todoAmt / 12)}/mo
          </span>
        </div>

        <div
          className="stat-cell clickable"
          onClick={() => {
            setLeakView('done')
            if (groupedHabits.done.length > 0) setSpendView('done')
          }}
          role="button"
          tabIndex={0}
        >
          <span className="stat-label">Locked in</span>
          <span className="stat-value num">{fmtMoney(summary.doneAmt)}/yr</span>
          <span className="stat-sub num">
            {lockedSub} · {fmtMoney(summary.doneAmt / 12)}/mo
          </span>
        </div>

        <div className="stat-cell">
          <span className="stat-label">Spend less</span>
          <span className="stat-value num">+{fmtMoney(summary.lifestyleAmt)}/yr</span>
          <span className="stat-sub num">
            {fmtMoney(summary.lifestyleAmt / 12)}/mo · delivery, snacks, cafes
          </span>
        </div>
      </section>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <CardTitle>One-time fixes</CardTitle>
            {summary.onceTodoAmt > 0 && (
              <CardDescription className="num green font-semibold">
                +{fmtMoney(summary.onceTodoAmt)}/yr
              </CardDescription>
            )}
          </div>
          <Tabs value={leakView} onValueChange={(v) => setLeakView(v as LeakView)}>
            <TabsList>
              <TabsTrigger value="todo">
                To do <span className="opacity-65 num">{groupedOnce.todo.length}</span>
              </TabsTrigger>
              <TabsTrigger value="done">
                Done <span className="opacity-65 num">{groupedOnce.done.length}</span>
              </TabsTrigger>
              <TabsTrigger value="keep">
                Kept <span className="opacity-65 num">{groupedOnce.keep.length}</span>
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>

        <div className="divide-y divide-[var(--border-subtle)]">
          {renderRows(groupedOnce[leakView], leakView, false)}
        </div>
      </Card>

      {hasHabits && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-3">
              <CardTitle>Ongoing habits</CardTitle>
              {summary.habitTodoAmt > 0 && (
                <CardDescription className="num green font-semibold">
                  +{fmtMoney(summary.habitTodoAmt)}/yr
                </CardDescription>
              )}
            </div>
            {showHabitTabs && (
              <Tabs value={activeHabitView} onValueChange={(v) => setSpendView(v as LeakView)}>
                <TabsList>
                  <TabsTrigger value="todo">
                    To try <span className="opacity-65 num">{groupedHabits.todo.length}</span>
                  </TabsTrigger>
                  <TabsTrigger value="done">
                    Doing <span className="opacity-65 num">{groupedHabits.done.length}</span>
                  </TabsTrigger>
                  <TabsTrigger value="keep">
                    Skipped <span className="opacity-65 num">{groupedHabits.keep.length}</span>
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            )}
          </CardHeader>

          <div className="divide-y divide-[var(--border-subtle)]">
            {renderRows(visibleHabits, activeHabitView, true)}
            {activeHabitView === 'todo' && allHabitsInView.length > HABIT_PREVIEW && (
              <button
                type="button"
                className="w-full px-[18px] py-2.5 text-[12px] text-muted-foreground hover:text-foreground hover:bg-[var(--hover)] bg-transparent border-0 cursor-pointer flex items-center justify-center gap-1.5 transition-colors num"
                onClick={() => setShowAllSpend((v) => !v)}
              >
                {showAllSpend
                  ? 'Show fewer'
                  : `Show ${hiddenHabitCount} more (+${fmtMoney(hiddenHabitTotal)}/yr)`}
              </button>
            )}
          </div>
        </Card>
      )}

      {!hasHabits && <AskAgent ask={data.leaks.length === 0 ? ASKS.cut : ASKS.cards} />}

      <Card>
        <CardHeader>
          <CardTitle>Spend less ({year === 'all' ? 'All' : year})</CardTitle>
          <CardDescription className={`num ${summary.lifestyleAmt > 0 ? 'green font-semibold' : ''}`}>
            {summary.lifestyleAmt > 0 ? `+${fmtMoney(summary.lifestyleAmt)}/yr` : `${fmtMoney(0)}/yr`}
          </CardDescription>
        </CardHeader>
        <div className="divide-y divide-[var(--border-subtle)]">
          {lifestyleRows.map((row) => (
            <div
              key={row.key}
              className="grid grid-cols-1 md:grid-cols-[1fr_auto_auto] items-center gap-4 px-[18px] py-[13px]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <CategoryBadge category={row.key} size={28} />
                <div>
                  <Button
                    variant="link"
                    className="text-[13.5px] font-bold text-foreground font-heading text-left"
                    onClick={() => onJumpTx({ category: row.key })}
                  >
                    {row.label}
                  </Button>
                  <div className="text-[12px] text-muted-foreground mt-0.5 num">
                    {fmtMoney(row.spend)} across {row.count} visits ({fmtMoney(row.spend / 12)}/mo)
                  </div>
                </div>
              </div>

              <div className="text-left md:text-right whitespace-nowrap num">
                <div
                  className={`text-[14px] font-[760] font-heading ${
                    row.annualSave === 0 ? 'text-muted-foreground' : 'green'
                  }`}
                >
                  {row.annualSave > 0 ? `+${fmtMoney(row.annualSave)}/yr` : fmtMoney(0)}
                </div>
                <div className="text-[11.5px] text-muted-foreground">
                  {row.annualSave > 0 ? `${fmtMoney(row.annualSave / 12)}/mo` : 'off'}
                </div>
              </div>

              <ToggleGroup
                type="single"
                value={String(row.trimPct)}
                onValueChange={(v) => {
                  if (v) onUpdateTrim(row.key, Number(v))
                }}
              >
                {[0, 25, 30, 50].map((pct) => (
                  <ToggleGroupItem
                    key={pct}
                    value={String(pct)}
                    accent={pct > 0 ? 'green' : 'default'}
                    className="num"
                  >
                    {pct === 0 ? 'Off' : `-${pct}%`}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <CardTitle>Recurring bills</CardTitle>
            <CardDescription className="num">~{fmtMoney(recurringTotal)}/yr active</CardDescription>
          </div>
          <Tabs value={recView} onValueChange={(v) => setRecView(v as 'active' | 'all')}>
            <TabsList>
              <TabsTrigger value="active">
                Active <span className="opacity-65 num">{activeRecurring.length}</span>
              </TabsTrigger>
              <TabsTrigger value="all">
                All <span className="opacity-65 num">{annotatedRecurring.length}</span>
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>

        <div className="divide-y divide-[var(--border-subtle)]">
          {visibleRecurring.map(({ sub, isCancelled, isStopped, isInactive }) => {
            const isOpen = expandedSub === sub.id
            return (
              <Collapsible
                key={sub.id}
                open={isOpen}
                onOpenChange={(open) => setExpandedSub(open ? sub.id : null)}
              >
                <CollapsibleTrigger
                  className={`flex items-center justify-between gap-3 px-[18px] py-2.5 w-full text-left bg-transparent border-0 cursor-pointer hover:bg-[var(--hover)] transition-colors focus:outline-none ${
                    isInactive ? 'opacity-55' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    )}
                    <MerchantMark merchant={sub.merchant} category={sub.category} size={24} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap font-semibold text-foreground">
                        <span>{sub.merchant}</span>
                        {isCancelled && <Badge variant="success">Cancelled</Badge>}
                        {isStopped && <Badge variant="secondary">Inactive</Badge>}
                        {sub.priceIncrease && !isInactive && (
                          <Badge variant="warning" className="num">
                            {fmtMoney(sub.priceIncrease.from, 2)} → {fmtMoney(sub.priceIncrease.to, 2)}
                          </Badge>
                        )}
                        {sub.foreign && <Badge variant="secondary" className="num">{sub.foreign}</Badge>}
                      </div>
                      <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground num mt-0.5">
                        <AccountBadge account={sub.account} />
                        <span>
                          · {sub.count}× across {sub.monthsActive} mo · last {sub.lastDate}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="text-right num shrink-0">
                    <div className={`font-[680] ${isInactive ? 'line-through' : ''}`}>
                      {fmtSigned(sub.latestAmount)}
                    </div>
                    <div className="text-[11.5px] text-muted-foreground">
                      {isCancelled ? 'cancelled' : isStopped ? 'stopped' : `${fmtMoney(sub.annualized)}/yr`}
                    </div>
                  </div>
                </CollapsibleTrigger>

                <CollapsibleContent>
                  <div className="bg-secondary px-[18px] pl-10 py-2.5 border-t border-[var(--border-subtle)] flex flex-col gap-1.5">
                    {sub.transactions.map((t) => (
                      <div
                        key={t.id}
                        className="flex justify-between gap-3 text-[12px] text-[var(--ink-2)] num"
                      >
                        <span className="truncate">
                          {t.date} · {t.raw}
                          {t.foreign ? ` (${t.foreign})` : ''}
                        </span>
                        <span className="shrink-0">{fmtSigned(t.amount)}</span>
                      </div>
                    ))}
                    <div className="pt-1">
                      <Button
                        variant="link"
                        className="text-[12px]"
                        onClick={() => onJumpTx({ merchant: sub.merchant })}
                      >
                        View all in Transactions →
                      </Button>
                    </div>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            )
          })}
        </div>
      </Card>
    </>
  )
}
