import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Download } from 'lucide-react'
import type { FinancePayload, ShareScope, Transaction, TxFilterJump, YearFilter } from '../types'
import { fmtMoney, monthYearLabel } from '../format'
import { AccountBadge, CategoryIcon, MerchantMark } from './Icons'
import { ShareCell } from './ShareCell'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Toggle } from '@/components/ui/toggle'

interface Props {
  data: FinancePayload
  year: YearFilter
  txns: Transaction[]
  filter: TxFilterJump
  onChangeFilter: (next: TxFilterJump) => void
  onRecategorize: (merchant: string, txId: string, category: string, applyToMerchant: boolean) => void
  onToggleBiz: (txId: string) => void
  onSetShare: (txId: string, share: number | null, scope?: ShareScope) => void
}

type SortBy = 'date' | 'amount'
type SortDir = 'desc' | 'asc'

function effectiveAmount(t: Transaction): number {
  return t.share !== undefined ? (t.spend ?? 0) : t.amount
}

// Sales tax included in a home-currency charge; foreign charges carry none to claim back.
function salesTax(t: Transaction, rate: number): number {
  const amt = effectiveAmount(t)
  return t.foreign || rate <= 0 ? 0 : (amt * rate) / (1 + rate)
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'business'
}

export function TransactionsTab({
  data,
  year,
  txns,
  filter,
  onChangeFilter,
  onRecategorize,
  onToggleBiz,
  onSetShare,
}: Props) {
  const [limit, setLimit] = useState(120)
  const [sortBy, setSortBy] = useState<SortBy>('date')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [openShareId, setOpenShareId] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)

  const business = data.business
  const taxRate = business.enabled && business.salesTaxLabel ? business.salesTaxRate : 0

  const query = filter.query || filter.merchant || ''
  const category = filter.category || 'all'
  const account = filter.account || 'all'
  const scope = filter.scope === 'biz' && !business.enabled ? 'all' : filter.scope || 'all'

  const accounts = useMemo(
    () => Array.from(new Set(txns.map((t) => t.account))).sort(),
    [txns],
  )

  const months = useMemo(
    () => Array.from(new Set(txns.map((t) => t.month))).sort().reverse(),
    [txns],
  )

  const month = filter.month && months.includes(filter.month) ? filter.month : 'all'

  useEffect(() => {
    setLimit(120)
  }, [query, category, account, month, scope, sortBy, sortDir])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      e.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const updateFilter = (patch: Partial<TxFilterJump>) => {
    const merged: TxFilterJump = {
      query,
      category: category === 'all' ? undefined : category,
      account: account === 'all' ? undefined : account,
      month: month === 'all' ? undefined : month,
      scope: scope === 'all' ? undefined : scope,
      ...patch,
    }
    const clean: TxFilterJump = {}
    if (merged.query) clean.query = merged.query
    if (merged.category && merged.category !== 'all') clean.category = merged.category
    if (merged.account && merged.account !== 'all') clean.account = merged.account
    if (merged.month && merged.month !== 'all') clean.month = merged.month
    if (merged.scope && merged.scope !== 'all') clean.scope = merged.scope
    onChangeFilter(clean)
  }

  const toggleSort = (col: SortBy) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortBy(col)
      setSortDir('desc')
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = txns.filter((t) => {
      if (scope === 'biz' && !t.biz) return false
      if (scope === 'personal' && t.biz) return false
      if (scope === 'refunds' && t.amount >= 0) return false
      if (category !== 'all' && t.category !== category) return false
      if (account !== 'all' && t.account !== account) return false
      if (month !== 'all' && t.month !== month) return false
      if (
        q &&
        !t.merchant.toLowerCase().includes(q) &&
        !t.raw.toLowerCase().includes(q) &&
        !(t.itemDetail || '').toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })

    const dir = sortDir === 'desc' ? -1 : 1
    return [...list].sort((a, b) => {
      if (sortBy === 'amount') {
        const diff = a.amount - b.amount
        if (Math.abs(diff) > 0.001) return diff * dir
      }
      const dateCmp = a.date.localeCompare(b.date)
      if (dateCmp !== 0) return dateCmp * dir
      return a.id.localeCompare(b.id) * dir
    })
  }, [txns, query, category, account, month, scope, sortBy, sortDir])

  const filteredSum = useMemo(
    () => filtered.reduce((s, t) => s + t.amount, 0),
    [filtered],
  )

  const hasSplit = useMemo(() => filtered.some((t) => t.share !== undefined), [filtered])

  const filteredYours = useMemo(
    () => filtered.reduce((s, t) => s + effectiveAmount(t), 0),
    [filtered],
  )

  // On the business tab the list is the business expenses, so its totals are the tax figures
  const bizSummary = useMemo(() => {
    const tax = filtered.reduce((s, t) => s + salesTax(t, taxRate), 0)
    const gross = hasSplit ? filteredYours : filteredSum
    return { gross, tax, preTax: gross - tax }
  }, [filtered, filteredSum, filteredYours, hasSplit, taxRate])

  function exportBizCsv() {
    const home = data.profile.currency
    const showTax = taxRate > 0
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`
    const header = ['Date', 'Merchant', 'Item', 'Account', 'Category', `Gross ${home}`]
    if (showTax) header.push(`Pre-Tax ${home}`, `Est ${business.salesTaxLabel}`)
    header.push('Foreign')
    const rows = [
      header,
      ...filtered.map((t) => {
        const eff = effectiveAmount(t)
        const tax = salesTax(t, taxRate)
        return [
          t.date,
          t.merchant,
          t.itemDetail || t.raw,
          t.account,
          t.category,
          eff.toFixed(2),
          ...(showTax ? [(eff - tax).toFixed(2), tax.toFixed(2)] : []),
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

  const hasFilters = Boolean(
    query || category !== 'all' || account !== 'all' || month !== 'all' || scope !== 'all',
  )

  const SortIcon = sortDir === 'desc' ? ArrowDown : ArrowUp

  return (
    <Card>
      <CardHeader className="flex-wrap gap-2">
        <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
          <Input
            ref={searchRef}
            type="search"
            placeholder="Search… (/)"
            className="w-[156px] shrink-0"
            value={query}
            onChange={(e) => updateFilter({ query: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.preventDefault()
                updateFilter({ query: '' })
              }
            }}
          />

          <Tabs
            value={scope}
            onValueChange={(v) =>
              updateFilter({ scope: v as 'all' | 'personal' | 'biz' | 'refunds' })
            }
          >
            <TabsList>
              <TabsTrigger value="all" className="px-2">All</TabsTrigger>
              <TabsTrigger value="personal" className="px-2">Personal</TabsTrigger>
              {business.enabled && (
                <TabsTrigger value="biz" className="px-2">{business.label}</TabsTrigger>
              )}
              <TabsTrigger value="refunds" className="px-2">Refunds</TabsTrigger>
            </TabsList>
          </Tabs>

          <Select value={category} onValueChange={(v) => updateFilter({ category: v })}>
            <SelectTrigger className="w-[144px]">
              <SelectValue placeholder="All categories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {data.categories.map((c) => (
                <SelectItem key={c} value={c}>
                  <span className="inline-flex items-center gap-2">
                    <CategoryIcon category={c} size={13} colored />
                    <span>{c}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={account} onValueChange={(v) => updateFilter({ account: v })}>
            <SelectTrigger className="w-[126px]">
              <SelectValue placeholder="All accounts" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All accounts</SelectItem>
              {accounts.map((a) => (
                <SelectItem key={a} value={a}>
                  {a}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={month} onValueChange={(v) => updateFilter({ month: v })}>
            <SelectTrigger className="w-[116px]">
              <SelectValue placeholder="All months" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All months</SelectItem>
              {months.map((m) => (
                <SelectItem key={m} value={m}>
                  {monthYearLabel(m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {hasFilters && (
            <Button variant="ghost" size="xs" onClick={() => onChangeFilter({})}>
              Clear
            </Button>
          )}
        </div>

        <CardDescription className="num whitespace-nowrap text-right leading-tight">
          <div>
            {filtered.length} txns
            {scope !== 'biz' && (
              <>
                {' '}· <strong className="text-foreground">{fmtMoney(hasSplit ? filteredYours : filteredSum, 2)}</strong>
              </>
            )}
          </div>
          {scope !== 'biz' && hasSplit && (
            <div className="text-[11px] text-muted-foreground mt-0.5">
              {fmtMoney(filteredSum, 2)} charged
            </div>
          )}
        </CardDescription>
      </CardHeader>

      {scope === 'biz' && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-[18px] py-2.5 border-b border-[var(--border-subtle)] text-[12.5px] text-muted-foreground num">
          <span>
            Tagged <strong className="font-[680] text-foreground">{fmtMoney(bizSummary.gross, 2)}</strong>
            {taxRate > 0 && (
              <>
                {' · '}Pre-tax <strong className="font-[680] text-foreground">{fmtMoney(bizSummary.preTax, 2)}</strong>
                {' · '}Est. {Math.round(taxRate * 100)}% {business.salesTaxLabel}{' '}
                <strong className="font-[680] green">{fmtMoney(bizSummary.tax, 2)}</strong>
              </>
            )}
          </span>
          <Button
            variant="outline"
            size="xs"
            onClick={exportBizCsv}
            disabled={filtered.length === 0}
            aria-label={`Download ${business.title || business.label} as CSV`}
          >
            <Download className="h-3 w-3" />
            CSV
          </Button>
        </div>
      )}

      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-[108px]">
              <Button
                variant="ghost"
                size="xs"
                className={`-ml-2 h-6 px-2 text-[11px] font-semibold tracking-[0.01em] ${
                  sortBy === 'date' ? 'text-foreground' : 'text-muted-foreground'
                }`}
                onClick={() => toggleSort('date')}
              >
                Date
                {sortBy === 'date' && <SortIcon className="h-3 w-3" />}
              </Button>
            </TableHead>
            <TableHead>Merchant</TableHead>
            <TableHead className="w-[148px]">Account</TableHead>
            <TableHead className="w-[178px]">Category</TableHead>
            {business.enabled && <TableHead className="w-[88px]">Tag</TableHead>}
            <TableHead className="w-[102px] text-right">
              <Button
                variant="ghost"
                size="xs"
                className={`-mr-2 h-6 px-2 text-[11px] font-semibold tracking-[0.01em] ${
                  sortBy === 'amount' ? 'text-foreground' : 'text-muted-foreground'
                }`}
                onClick={() => toggleSort('amount')}
              >
                Amount
                {sortBy === 'amount' && <SortIcon className="h-3 w-3" />}
              </Button>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filtered.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={business.enabled ? 6 : 5}>
                <div className="py-6 text-center text-[12.5px] text-muted-foreground">
                  No matching transactions.
                  {hasFilters && (
                    <Button
                      variant="link"
                      className="ml-2 text-[12.5px]"
                      onClick={() => onChangeFilter({})}
                    >
                      Clear filters
                    </Button>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ) : (
            filtered.slice(0, limit).map((t) => (
              <TableRow key={t.id} className="group">
                <TableCell className="num text-muted-foreground text-[12.5px] whitespace-nowrap">
                  {t.date}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <MerchantMark merchant={t.merchant} category={t.category} size={24} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Button
                          variant="link"
                          className="font-semibold text-[13px] text-foreground text-left"
                          onClick={() => updateFilter({ query: t.merchant })}
                        >
                          {t.merchant}
                        </Button>
                        {t.foreign && (
                          <Badge variant="secondary" className="num">
                            {t.foreign}
                          </Badge>
                        )}
                        {t.tag && <Badge variant="secondary">{t.tag}</Badge>}
                      </div>
                      {t.itemDetail ? (
                        <div className="text-[11.5px] text-[var(--ink-2)] mt-0.5">{t.itemDetail}</div>
                      ) : (
                        t.raw.toLowerCase() !== t.merchant.toLowerCase() && (
                          <div className="text-[11.5px] text-muted-foreground mt-0.5">{t.raw}</div>
                        )
                      )}
                    </div>
                  </div>
                </TableCell>
                <TableCell className="text-muted-foreground text-[12.5px]">
                  <Button
                    variant="ghost"
                    size="xs"
                    className="-ml-1.5 h-6 px-1.5 font-normal text-muted-foreground hover:text-foreground"
                    onClick={() =>
                      updateFilter({ account: account === t.account ? 'all' : t.account })
                    }
                  >
                    <AccountBadge account={t.account} />
                  </Button>
                </TableCell>
                <TableCell>
                  <Select
                    value={t.category}
                    onValueChange={(val) => onRecategorize(t.merchant, t.id, val, !t.itemDetail)}
                  >
                    <SelectTrigger size="sm" className="w-[158px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {data.categories.map((c) => (
                        <SelectItem key={c} value={c}>
                          <span className="inline-flex items-center gap-1.5">
                            <CategoryIcon category={c} size={13} colored />
                            <span>{c}</span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                {business.enabled && (
                  <TableCell>
                    <Toggle
                      variant="success"
                      size="xs"
                      pressed={t.biz}
                      onPressedChange={() => onToggleBiz(t.id)}
                      className={
                        t.biz
                          ? ''
                          : 'opacity-40 group-hover:opacity-90 hover:opacity-100'
                      }
                      aria-label={`Toggle ${business.label} for ${t.merchant}`}
                    >
                      {business.label}
                    </Toggle>
                  </TableCell>
                )}
                <TableCell
                  className={`text-right num font-semibold whitespace-nowrap ${
                    t.amount < 0 ? 'green' : ''
                  }`}
                >
                  <ShareCell
                    tx={t}
                    settings={data.settings}
                    open={openShareId === t.id}
                    onOpenChange={(isOpen) => setOpenShareId(isOpen ? t.id : null)}
                    onSetShare={(share, scope) => {
                      onSetShare(t.id, share, scope)
                      setOpenShareId(null)
                    }}
                  />
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      {filtered.length > limit && (
        <div className="px-[18px] py-3 border-t border-[var(--border-subtle)] text-center">
          <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + 150)}>
            Show more ({filtered.length - limit} remaining)
          </Button>
        </div>
      )}
    </Card>
  )
}
