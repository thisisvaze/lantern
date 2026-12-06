import { useCallback, useEffect, useMemo, useState } from 'react'
import { Monitor, Moon, RefreshCw, Settings, Sun } from 'lucide-react'
import { toast } from 'sonner'
import type {
  BusinessConfig,
  FinancePayload,
  LeakStatus,
  PlanSettings,
  TabId,
  TxFilterJump,
  UserSettings,
  YearFilter,
} from './types'
import { SpendingTab, type SpendingState } from './components/SpendingTab'
import { SaveTab } from './components/SaveTab'
import { TransactionsTab } from './components/TransactionsTab'
import { PlanTab } from './components/PlanTab'
import { TripsTab } from './components/TripsTab'
import { DataTab } from './components/DataTab'
import { dayLabel, fmtMoney, setMoneyFormat } from './format'
import { setMerchantDomains, LanternIcon } from './components/Icons'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Toaster } from '@/components/ui/sonner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

const IS_DEMO = import.meta.env.VITE_DEMO_MODE === '1'

type ThemePref = 'system' | 'light' | 'dark'

const NAV_TABS: [TabId, string][] = [
  ['spending', 'Spending'],
  ['save', 'Save'],
  ['trips', 'Trips'],
  ['transactions', 'Transactions'],
  ['plan', 'Plan'],
]
// Data opens from the gear button, not the nav
const VALID_TABS: TabId[] = [...NAV_TABS.map(([id]) => id), 'data']
const MAX_YEAR_TABS = 3
const TAB_TITLES: Record<TabId, string> = {
  spending: 'Lantern · Spending',
  save: 'Lantern · Save',
  trips: 'Lantern · Trips',
  transactions: 'Lantern · Transactions',
  plan: 'Lantern · Plan',
  data: 'Lantern · Data',
}

interface RouteState {
  /** Null until the URL names a tab; App then opens Spending, or Data while there are no statements. */
  tab: TabId | null
  /** Empty until the URL names a year; App then shows the newest year in the data. */
  year: YearFilter
  tx: TxFilterJump
  /** Spending: the month × category table instead of the list */
  view?: 'table'
}

// Overview and Trends were merged into Spending, and focus= was Trends' category; old links still open it.
function isLegacyUrl(): boolean {
  const params = new URLSearchParams(window.location.search)
  const rawTab = params.get('tab')
  return rawTab === 'overview' || rawTab === 'trends' || params.has('focus')
}

function readRouteFromUrl(): RouteState {
  const params = new URLSearchParams(window.location.search)
  const rawTab = params.get('tab')
  const rawYear = params.get('year')
  const tab: TabId | null =
    rawTab === 'overview' || rawTab === 'trends'
      ? 'spending'
      : rawTab && VALID_TABS.includes(rawTab as TabId)
        ? (rawTab as TabId)
        : null
  let year: YearFilter = rawYear && (rawYear === 'all' || /^\d{4}$/.test(rawYear)) ? rawYear : ''

  const scopeRaw = params.get('scope')
  const scope =
    scopeRaw === 'personal' || scopeRaw === 'biz' || scopeRaw === 'refunds' ? scopeRaw : undefined

  const tx: TxFilterJump = {
    query: params.get('q') || undefined,
    category: params.get('category') || undefined,
    merchant: params.get('merchant') || undefined,
    account: params.get('account') || undefined,
    month: params.get('month') || undefined,
    scope,
  }

  if (tab === 'spending' || tab === null) {
    // A picked month without a year opens that month's year
    const focus = params.get('focus')
    const category = tx.category || (focus && focus !== 'ex-travel' ? focus : undefined)
    const merchant = tx.merchant
    const month = tx.month && /^\d{4}-\d{2}$/.test(tx.month) ? tx.month : undefined
    if (!year && month) year = month.slice(0, 4)
    return {
      tab,
      year,
      tx: { category, merchant, month },
      view: params.get('view') === 'table' ? 'table' : undefined,
    }
  }
  return { tab, year, tx }
}

function buildUrl(route: RouteState, defaultYear: YearFilter, defaultTab: TabId): string {
  const params = new URLSearchParams()
  const tab = route.tab ?? defaultTab
  if (tab !== defaultTab) params.set('tab', tab)
  if (route.year && route.year !== defaultYear) params.set('year', route.year)
  if (tab === 'spending') {
    if (route.tx.category) params.set('category', route.tx.category)
    if (route.tx.merchant) params.set('merchant', route.tx.merchant)
    if (route.tx.month) params.set('month', route.tx.month)
    if (route.view) params.set('view', route.view)
  }
  if (tab === 'transactions') {
    const q = route.tx.query || route.tx.merchant
    if (q) params.set('q', q)
    if (route.tx.category && route.tx.category !== 'all') params.set('category', route.tx.category)
    if (route.tx.account && route.tx.account !== 'all') params.set('account', route.tx.account)
    if (route.tx.month && route.tx.month !== 'all') params.set('month', route.tx.month)
    if (route.tx.scope && route.tx.scope !== 'all') params.set('scope', route.tx.scope)
  }
  const qs = params.toString()
  return qs ? `${window.location.pathname}?${qs}` : window.location.pathname
}

function getInitialThemePref(): ThemePref {
  const stored = localStorage.getItem('money-theme-v2')
  if (stored === 'system' || stored === 'light' || stored === 'dark') return stored
  return 'system'
}

export default function App() {
  const [data, setData] = useState<FinancePayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [route, setRoute] = useState<RouteState>(readRouteFromUrl)
  const [themePref, setThemePref] = useState<ThemePref>(getInitialThemePref)

  // A year needs two months of data to get its own button; stray rows still count in All
  const yearOptions = useMemo(() => {
    if (!data) return []
    const months = new Map<number, Set<string>>()
    for (const t of data.transactions) {
      if (!months.has(t.year)) months.set(t.year, new Set())
      months.get(t.year)!.add(t.month)
    }
    const years = [...data.years].sort((a, b) => b - a)
    const kept = years.filter((y) => (months.get(y)?.size ?? 0) >= 2)
    return (kept.length ? kept : years).map(String)
  }, [data])
  const defaultYear: YearFilter = yearOptions[0] ?? 'all'
  // Any year in the data opens (a Spending year column can lead to a short one); only longer ones get a button
  const knownYear = route.year === 'all' || (data?.years.some((y) => String(y) === route.year) ?? false)
  const year: YearFilter = knownYear ? route.year : data ? defaultYear : route.year
  const defaultTab: TabId = data?.transactions.length === 0 ? 'data' : 'spending'
  const tab: TabId = route.tab ?? defaultTab
  const { tx: txFilter, view } = route
  // Trips gets a tab once the statements or the config show one
  const navTabs = useMemo(
    () => NAV_TABS.filter(([id]) => id !== 'trips' || (data?.trips?.length ?? 0) > 0),
    [data],
  )

  const yearTabs = useMemo(() => {
    const shown = yearOptions.slice(0, MAX_YEAR_TABS)
    if (year && year !== 'all' && !shown.includes(year)) shown.push(year)
    return [...shown, 'all']
  }, [yearOptions, year])

  const navigate = useCallback(
    (next: RouteState, opts?: { replace?: boolean; scrollTop?: boolean }) => {
      setRoute(next)
      const nextUrl = buildUrl(next, defaultYear, defaultTab)
      const curUrl = `${window.location.pathname}${window.location.search}`
      if (nextUrl !== curUrl) {
        if (opts?.replace) window.history.replaceState(null, '', nextUrl)
        else window.history.pushState(null, '', nextUrl)
      }
      if (opts?.scrollTop) {
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
      }
    },
    [defaultYear, defaultTab],
  )

  useEffect(() => {
    const onPopState = () => setRoute(readRouteFromUrl())
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    if (data && isLegacyUrl()) window.history.replaceState(null, '', buildUrl(route, defaultYear, defaultTab))
  }, [data, route, defaultYear, defaultTab])

  useEffect(() => {
    document.title = TAB_TITLES[tab]
  }, [tab])

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const resolved = themePref === 'system' ? (mq.matches ? 'dark' : 'light') : themePref
      document.documentElement.setAttribute('data-theme', resolved)
      document.documentElement.classList.toggle('dark', resolved === 'dark')
    }
    apply()
    localStorage.setItem('money-theme-v2', themePref)
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [themePref])

  const cycleTheme = useCallback(() => {
    setThemePref((cur) => {
      const next: ThemePref = cur === 'system' ? 'light' : cur === 'light' ? 'dark' : 'system'
      toast(`Theme: ${next[0].toUpperCase() + next.slice(1)}`)
      return next
    })
  }, [])

  const loadData = useCallback(async (forceRefresh = false) => {
    try {
      setRefreshing(forceRefresh)
      const res = IS_DEMO
        ? await fetch('./demo.json', { cache: 'no-store' })
        : await fetch(forceRefresh ? '/api/refresh' : '/api/finance', {
            method: forceRefresh ? 'POST' : 'GET',
            headers: forceRefresh ? { 'Content-Type': 'application/json' } : undefined,
            body: forceRefresh ? '{}' : undefined,
          })
      if (!res.ok) throw new Error(await res.text())
      const payload = (await res.json()) as FinancePayload
      setMoneyFormat(payload.profile.currency, payload.profile.locale)
      setMerchantDomains(payload.merchantDomains)
      setData(payload)
      setError(null)
      const failed = payload.sources.filter((s) => s.error && s.error !== 'disabled')
      if (failed.length) toast.error(`${failed.map((s) => s.account || s.id).join(', ')}: ${failed[0].error}`)
      else if (forceRefresh) {
        toast.success(IS_DEMO ? 'Reset demo data' : `Refreshed ${payload.transactions.length} transactions`)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(msg)
      if (forceRefresh) toast.error('Refresh failed')
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    loadData(false)
  }, [loadData])

  // Keyboard shortcuts: number keys switch tabs, in nav order
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      const next = navTabs[Number(e.key) - 1]?.[0]
      if (next) navigate({ tab: next, year, tx: {} }, { scrollTop: true })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate, navTabs, year])

  const saveSettingsPatch = useCallback(async (patch: Partial<UserSettings>) => {
    if (IS_DEMO) return
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
  }, [])

  const yearTxns = useMemo(() => {
    if (!data) return []
    if (year === 'all') return data.transactions
    const yrNum = Number(year)
    return data.transactions.filter((t) => t.year === yrNum)
  }, [data, year])

  // Spending views count what was really spent: refunds are folded into their purchases by the
  // engine (`spend`), so returned items and refunds never show up as spending or negative months.
  // Transactions still lists every row as charged.
  const spendData = useMemo(() => {
    if (!data) return null
    const transactions = data.transactions
      .filter((t) => (t.spend ?? t.amount) !== 0)
      .map((t) => (t.spend === undefined || t.spend === t.amount ? t : { ...t, amount: t.spend }))
    return { ...data, transactions }
  }, [data])
  const spendTxns = useMemo(() => {
    if (!spendData) return []
    if (year === 'all') return spendData.transactions
    return spendData.transactions.filter((t) => t.year === Number(year))
  }, [spendData, year])

  const openSavingsCount = useMemo(() => {
    if (!data) return 0
    const leakStatus = data.settings.leakStatus || {}
    return data.leaks.filter((l) => {
      const st = leakStatus[l.id] || l.defaultStatus
      return st !== 'done' && st !== 'keep'
    }).length
  }, [data])

  const handleSelectTab = useCallback(
    (nextTab: TabId) => {
      navigate({ tab: nextTab, year, tx: {} }, { scrollTop: true })
    },
    [navigate, year],
  )

  const handleSelectYear = useCallback(
    (nextYear: YearFilter) => {
      const nextTx =
        txFilter.month && nextYear !== 'all' && !txFilter.month.startsWith(`${nextYear}-`)
          ? { ...txFilter, month: undefined }
          : txFilter
      navigate({ tab, year: nextYear, tx: nextTx, view })
    },
    [navigate, tab, txFilter, view],
  )

  const handleSpendingChange = useCallback(
    (next: SpendingState) => {
      navigate(
        {
          tab: 'spending',
          year,
          tx: { category: next.category, merchant: next.merchant, month: next.month },
          view: next.view === 'table' ? 'table' : undefined,
        },
        { replace: true },
      )
    },
    [navigate, year],
  )

  const handleJumpTx = useCallback(
    (filter: TxFilterJump) => {
      const normalized: TxFilterJump = {
        query: filter.query || filter.merchant || undefined,
        category: filter.category && filter.category !== 'all' ? filter.category : undefined,
        account: filter.account && filter.account !== 'all' ? filter.account : undefined,
        month: filter.month && filter.month !== 'all' ? filter.month : undefined,
        scope: filter.scope && filter.scope !== 'all' ? filter.scope : undefined,
      }
      navigate({ tab: 'transactions', year, tx: normalized }, { scrollTop: true })
    },
    [navigate, year],
  )

  const handleUpdateTxFilter = useCallback(
    (nextTx: TxFilterJump) => {
      navigate({ tab: 'transactions', year, tx: nextTx }, { replace: true })
    },
    [navigate, year],
  )

  const handleUpdateLeakStatus = useCallback(
    (id: string, status: LeakStatus) => {
      if (!data) return
      const leak = data.leaks.find((l) => l.id === id)
      const nextMap = { ...(data.settings.leakStatus || {}), [id]: status }
      setData({
        ...data,
        settings: { ...data.settings, leakStatus: nextMap },
      })
      saveSettingsPatch({ leakStatus: nextMap })
      if (leak) {
        const isHabit = (leak.cadence || (leak.kind === 'spend' ? 'habit' : 'once')) === 'habit'
        if (status === 'done') {
          toast.success(`${isHabit ? 'Doing' : 'Done'} · +${fmtMoney(leak.annualSavings)}/yr locked in`)
        } else if (status === 'keep') {
          toast(isHabit ? `Skipped "${leak.title}"` : `Moved "${leak.title}" to Kept`)
        } else {
          toast(`Moved "${leak.title}" back to ${isHabit ? 'To try' : 'To do'}`)
        }
      }
    },
    [data, saveSettingsPatch],
  )

  const handleUpdateTrim = useCallback(
    (category: string, pct: number) => {
      if (!data) return
      const nextTrim = { ...(data.settings.lifestyleTrim || {}), [category]: pct }
      setData({
        ...data,
        settings: { ...data.settings, lifestyleTrim: nextTrim },
      })
      saveSettingsPatch({ lifestyleTrim: nextTrim })
    },
    [data, saveSettingsPatch],
  )

  const handleRecategorize = useCallback(
    (merchant: string, txId: string, category: string, applyToMerchant: boolean) => {
      if (!data) return
      const nextMerchantCats = applyToMerchant
        ? { ...(data.settings.merchantCategories || {}), [merchant]: category }
        : data.settings.merchantCategories || {}
      const nextTxCats = applyToMerchant
        ? data.settings.txCategories || {}
        : { ...(data.settings.txCategories || {}), [txId]: category }

      const nextTxns = data.transactions.map((t) =>
        (applyToMerchant ? t.merchant === merchant : t.id === txId)
          ? { ...t, category }
          : t,
      )
      setData({
        ...data,
        transactions: nextTxns,
        settings: {
          ...data.settings,
          merchantCategories: nextMerchantCats,
          txCategories: nextTxCats,
        },
      })
      saveSettingsPatch({
        merchantCategories: nextMerchantCats,
        txCategories: nextTxCats,
      })
      toast(applyToMerchant ? `Moved ${merchant} → ${category}` : `Moved item → ${category}`)
    },
    [data, saveSettingsPatch],
  )

  const handleUpdatePlan = useCallback(
    (patch: Partial<PlanSettings>) => {
      if (!data) return
      const nextPlan = { ...data.settings.plan, ...patch }
      const nextSettings: UserSettings = {
        ...data.settings,
        plan: nextPlan,
        ...(patch.monthlyRent !== undefined ? { monthlyRent: patch.monthlyRent } : {}),
        ...(patch.monthlyCardBudget !== undefined
          ? { monthlySpendTarget: patch.monthlyCardBudget }
          : {}),
      }
      setData({
        ...data,
        settings: nextSettings,
      })
      saveSettingsPatch({
        plan: nextPlan,
        ...(patch.monthlyRent !== undefined ? { monthlyRent: patch.monthlyRent } : {}),
        ...(patch.monthlyCardBudget !== undefined
          ? { monthlySpendTarget: patch.monthlyCardBudget }
          : {}),
      })
    },
    [data, saveSettingsPatch],
  )

  const handleToggleBiz = useCallback(
    (txId: string) => {
      if (!data) return
      const cur = data.transactions.find((t) => t.id === txId)
      if (!cur) return
      const nextVal = !cur.biz
      const nextBiz = { ...(data.settings.bizOverrides || {}), [txId]: nextVal }
      const nextTxns = data.transactions.map((t) => (t.id === txId ? { ...t, biz: nextVal } : t))
      setData({
        ...data,
        transactions: nextTxns,
        settings: { ...data.settings, bizOverrides: nextBiz },
      })
      saveSettingsPatch({ bizOverrides: nextBiz })
      toast(nextVal ? `${cur.merchant} → ${data.business.label}` : `${cur.merchant} → Personal`)
    },
    [data, saveSettingsPatch],
  )

  const handleUpdateBusiness = useCallback(
    (patch: Partial<BusinessConfig>) => {
      if (!data) return
      const merged: BusinessConfig = {
        ...data.business,
        ...patch,
      }
      const normalized: BusinessConfig = {
        enabled: Boolean(merged.enabled),
        label: merged.label.trim() || 'Business',
        title: merged.title ?? null,
        salesTaxLabel: merged.salesTaxLabel?.trim() ? merged.salesTaxLabel.trim() : null,
        salesTaxRate: Math.max(0, Number(merged.salesTaxRate) || 0),
      }
      setData({
        ...data,
        business: normalized,
        settings: { ...data.settings, business: normalized },
      })
      saveSettingsPatch({ business: normalized })
      if (patch.enabled !== undefined) {
        toast(
          normalized.enabled
            ? `Expense tagging enabled (${normalized.label})`
            : 'Expense tagging hidden',
        )
      }
    },
    [data, saveSettingsPatch],
  )

  const handleSetShare = useCallback(
    (txId: string, share: number | null) => {
      if (!data) return
      const cur = data.transactions.find((t) => t.id === txId)
      if (!cur) return
      const base = cur.baseSpend ?? cur.spend ?? cur.amount
      if (cur.returned || base <= 0) return

      const nextShares = { ...(data.settings.txShares || {}) }
      const clamped = share === null ? null : Math.max(0, Math.min(1, share))
      const cleared = clamped === null || clamped >= 0.9999
      if (cleared) delete nextShares[txId]
      else nextShares[txId] = clamped

      const nextSpend = cleared ? base : Math.round(base * clamped * 100) / 100
      const nextTxns = data.transactions.map((t) => {
        if (t.id !== txId) return t
        if (cleared) {
          const { share: _s, baseSpend: _b, ...rest } = t
          return { ...rest, spend: base }
        }
        return { ...t, baseSpend: base, share: clamped, spend: nextSpend }
      })

      setData({
        ...data,
        transactions: nextTxns,
        settings: { ...data.settings, txShares: nextShares },
      })
      saveSettingsPatch({ txShares: nextShares })

      if (cleared) {
        toast(`Cleared split for ${cur.merchant}`)
      } else if (clamped === 0) {
        toast(`${cur.merchant} → 0% (reimbursed)`)
      } else {
        const label =
          Math.abs(clamped - 1 / 3) < 0.002
            ? '1/3'
            : Math.abs(clamped - 2 / 3) < 0.002
              ? '2/3'
              : `${Math.round(clamped * 100)}%`
        toast(`${cur.merchant} → ${label} (${fmtMoney(nextSpend, 2)})`)
      }
    },
    [data, saveSettingsPatch],
  )

  const handleSetTrip = useCallback(
    (txId: string, tripId: string) => {
      if (!data) return
      const cur = data.transactions.find((t) => t.id === txId)
      if (!cur) return
      const nextTrips = { ...(data.settings.txTrips || {}), [txId]: tripId }
      const nextTxns = data.transactions.map((t) => {
        if (t.id !== txId) return t
        if (tripId === 'none') {
          const { trip: _t, tripPart: _p, ...rest } = t
          return rest
        }
        return { ...t, trip: tripId, tripPart: t.tripPart ?? ('away' as const) }
      })
      setData({
        ...data,
        transactions: nextTxns,
        settings: { ...data.settings, txTrips: nextTrips },
      })
      saveSettingsPatch({ txTrips: nextTrips })
      const trip = data.trips?.find((x) => x.id === tripId)
      toast(
        trip
          ? `${cur.merchant} → ${trip.name || `the ${dayLabel(trip.start, true)} trip`}`
          : `${cur.merchant} → not a trip`,
      )
    },
    [data, saveSettingsPatch],
  )

  return (
    <TooltipProvider delayDuration={300}>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="flex items-center gap-6 h-full">
            <Button
              variant="ghost"
              className="h-auto px-0 py-0 gap-2.5 text-[16.5px] font-[840] tracking-[-0.02em] text-foreground font-display hover:bg-transparent hover:opacity-80"
              onClick={() => navigate({ tab: 'spending', year, tx: {} }, { scrollTop: true })}
              title="Back to Spending"
            >
              <span className="brand-mark" aria-hidden="true">
                <LanternIcon size={17} />
              </span>
              <span>Lantern</span>
            </Button>

            <Tabs
              value={tab}
              onValueChange={(v) => handleSelectTab(v as TabId)}
              className="h-full"
            >
              <TabsList variant="line">
                {navTabs.map(([id, label]) => (
                  <TabsTrigger key={id} value={id} variant="line">
                    {label}
                    {id === 'save' && openSavingsCount > 0 && <span className="nav-dot" />}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>

          <div className="flex items-center gap-2">
            {yearOptions.length > 0 && tab !== 'plan' && tab !== 'data' && (
              <Tabs value={year} onValueChange={(v) => handleSelectYear(v)}>
                <TabsList>
                  {yearTabs.map((y) => (
                    <TabsTrigger key={y} value={y} className="num">
                      {y === 'all' ? 'All' : y}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            )}

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => loadData(true)}
                  disabled={refreshing}
                  aria-label="Refresh statements"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {refreshing ? 'Scanning statement files…' : 'Re-scan statement files'}
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  className={tab === 'data' ? 'bg-accent' : undefined}
                  onClick={() => handleSelectTab('data')}
                  aria-label="Data"
                  aria-current={tab === 'data' ? 'page' : undefined}
                >
                  <Settings className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Data folder and statements</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={cycleTheme}
                  aria-label="Toggle theme"
                >
                  {themePref === 'system' ? (
                    <Monitor className="h-3.5 w-3.5" />
                  ) : themePref === 'dark' ? (
                    <Moon className="h-3.5 w-3.5" />
                  ) : (
                    <Sun className="h-3.5 w-3.5" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                Theme: {themePref === 'system' ? 'System' : themePref === 'light' ? 'Light' : 'Dark'}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </header>

      <main className="main">
        {error && (
          <Card>
            <CardContent className="flex items-center justify-between gap-3">
              <span className="red">Error loading statements: {error}</span>
              <Button variant="outline" size="xs" onClick={() => loadData(false)}>
                Retry
              </Button>
            </CardContent>
          </Card>
        )}

        {!data && !error && (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[128px]" />
            <Skeleton className="h-[360px]" />
          </div>
        )}

        {data && tab === 'spending' && (
          <SpendingTab
            data={spendData!}
            year={year}
            txns={spendTxns}
            state={{
              category: txFilter.category,
              merchant: txFilter.merchant,
              month: txFilter.month,
              view: view || 'list',
            }}
            onChange={handleSpendingChange}
            onSelectYear={handleSelectYear}
            onJumpTx={handleJumpTx}
            onRecategorize={handleRecategorize}
            onToggleBiz={handleToggleBiz}
            onSetShare={handleSetShare}
          />
        )}

        {data && tab === 'save' && (
          <SaveTab
            data={spendData!}
            year={year}
            txns={spendTxns}
            onUpdateLeakStatus={handleUpdateLeakStatus}
            onUpdateTrim={handleUpdateTrim}
            onJumpTx={handleJumpTx}
          />
        )}

        {data && tab === 'trips' && (
          <TripsTab data={spendData!} year={year} onSetTrip={handleSetTrip} />
        )}

        {data && tab === 'transactions' && (
          <TransactionsTab
            data={data}
            year={year}
            txns={yearTxns}
            filter={txFilter}
            onChangeFilter={handleUpdateTxFilter}
            onRecategorize={handleRecategorize}
            onToggleBiz={handleToggleBiz}
            onSetShare={handleSetShare}
          />
        )}

        {data && tab === 'plan' && (
          <PlanTab data={data} onUpdatePlan={handleUpdatePlan} />
        )}

        {data && tab === 'data' && (
          <DataTab
            data={data}
            refreshing={refreshing}
            onRefresh={() => loadData(true)}
            onUpdateBusiness={handleUpdateBusiness}
          />
        )}

        {data && tab !== 'data' && (
          <div className="flex flex-wrap justify-between gap-2 px-0.5 py-1 text-[11.5px] text-muted-foreground num">
            <span>
              {yearTxns.length} of {data.transactions.length} transactions · updated{' '}
              {data.generatedAt.replace('T', ' ')}
            </span>
            <span>Local only · {data.dataDir}</span>
          </div>
        )}
      </main>

      <Toaster theme={themePref} />
    </TooltipProvider>
  )
}
