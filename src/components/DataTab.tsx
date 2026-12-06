import { useEffect, useState } from 'react'
import { RefreshCw, X } from 'lucide-react'
import type { BusinessConfig, FinancePayload } from '../types'
import { ASKS } from '../prompts'
import { shareLabel, WHOLE } from '../shares'
import { AskAgent, AskRow } from './AskAgent'
import { CategoryBadge, MerchantMark } from './Icons'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

interface Props {
  data: FinancePayload
  refreshing: boolean
  onRefresh: () => void
  onUpdateBusiness: (patch: Partial<BusinessConfig>) => void
  onClearShareRule: (kind: 'merchant' | 'category', name: string) => void
}

const LABEL_PRESETS = ['Business', 'Sole Prop', 'Work', 'Reimbursable']

function formatRatePct(rate: number): string {
  if (!rate) return ''
  const pct = Math.round(rate * 10000) / 100
  return Number.isInteger(pct) ? String(pct) : String(pct)
}

export function DataTab({ data, refreshing, onRefresh, onUpdateBusiness, onClearShareRule }: Props) {
  const empty = data.transactions.length === 0
  const reconciled = data.reconciliations.length
  const badDiffs = data.reconciliations.filter((r) => Math.abs(r.diff) > 0.01).length
  const business = data.business
  // Merchants and categories you only pay part of; set from any charge's amount
  const shareRules = [
    ...Object.entries(data.settings.merchantShares || {}).map(([name, share]) => ({
      kind: 'merchant' as const,
      name,
      share,
    })),
    ...Object.entries(data.settings.categoryShares || {}).map(([name, share]) => ({
      kind: 'category' as const,
      name,
      share,
    })),
  ].filter((r) => r.share < WHOLE)
  // Costco receipts are a Costco Canada thing
  const asks = [
    ASKS.cards,
    ASKS.cut,
    ASKS.sort,
    ASKS.receipts,
    ...(data.profile.country === 'CA' ? [ASKS.costco] : []),
    ASKS.plan,
    ASKS.bank,
    ASKS.refresh,
  ]

  const [label, setLabel] = useState(business.label)
  const [taxLabel, setTaxLabel] = useState(business.salesTaxLabel || '')
  const [taxPct, setTaxPct] = useState(formatRatePct(business.salesTaxRate))

  useEffect(() => {
    setLabel(business.label)
    setTaxLabel(business.salesTaxLabel || '')
    setTaxPct(formatRatePct(business.salesTaxRate))
  }, [business.label, business.salesTaxLabel, business.salesTaxRate])

  const commitLabel = () => {
    const next = label.trim() || 'Business'
    setLabel(next)
    if (next !== business.label) {
      onUpdateBusiness({ label: next, title: null })
    }
  }

  const commitTax = () => {
    const nextLabel = taxLabel.trim() || null
    const parsed = taxPct.trim() === '' ? 0 : Number(taxPct)
    const nextRate = Number.isFinite(parsed) && parsed > 0 ? Math.min(0.5, parsed / 100) : 0
    setTaxLabel(nextLabel || '')
    setTaxPct(formatRatePct(nextRate))
    if (nextLabel !== (business.salesTaxLabel || null) || Math.abs(nextRate - business.salesTaxRate) > 1e-6) {
      onUpdateBusiness({ salesTaxLabel: nextLabel, salesTaxRate: nextRate })
    }
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Data</CardTitle>
          <Button variant="outline" size="xs" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Scanning…' : 'Refresh'}
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-[12.5px] text-muted-foreground">
          <div className="font-mono text-[12px] text-foreground break-all">{data.dataDir}</div>

          {data.sources.length > 0 && (
            <div className="flex flex-col gap-0.5 num">
              {data.sources.map((s) => (
                <div key={s.id}>
                  <span className="font-semibold text-foreground">{s.account ?? s.id}</span> · {s.importer} ·{' '}
                  {s.files} {s.files === 1 ? 'file' : 'files'} · {s.transactions} txns
                  {s.error && <span className="red"> · {s.error}</span>}
                </div>
              ))}
            </div>
          )}

          {empty ? (
            <div className="flex flex-col gap-1">
              <div className="font-semibold text-[13px] text-foreground">No statements yet.</div>
              <div>Open this repo in your AI agent (Claude Code, Codex, OpenCode, Cursor) and say:</div>
              <AskAgent ask={ASKS.setup} />
              <div>
                By hand: follow the README, then run{' '}
                <code className="font-mono text-[11.5px] text-foreground">python3 -m engine check</code>.
              </div>
            </div>
          ) : (
            <>
              <div className="num">
                {reconciled > 0 && (
                  <>
                    <span className={badDiffs > 0 ? 'amber' : undefined}>
                      {reconciled - badDiffs}/{reconciled} statements match
                      {badDiffs > 0 && ` · ${badDiffs} ${badDiffs === 1 ? 'diff' : 'diffs'}`}
                    </span>
                    {' · '}
                  </>
                )}
                Updated {data.generatedAt.replace('T', ' ')}
              </div>
              <div>Add new statements to the data folder and press Refresh.</div>
            </>
          )}
        </CardContent>
      </Card>

      {shareRules.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2.5 min-w-0">
              <CardTitle className="shrink-0">Split costs</CardTitle>
              <CardDescription className="truncate">Only your share counts as spending</CardDescription>
            </div>
          </CardHeader>
          <div className="divide-y divide-[var(--border-subtle)]">
            {shareRules.map((r) => (
              <div key={`${r.kind}-${r.name}`} className="flex items-center justify-between gap-3 px-[18px] py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  {r.kind === 'merchant' ? (
                    <MerchantMark merchant={r.name} category="Other" size={24} />
                  ) : (
                    <CategoryBadge category={r.name} size={24} />
                  )}
                  <span className="text-[13px] font-semibold text-foreground truncate">{r.name}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[13px] font-[680] num">{shareLabel(r.share)} yours</span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="h-6 w-6 text-muted-foreground hover:text-foreground"
                    aria-label={`Count ${r.name} in full`}
                    title="Count in full"
                    onClick={() => onClearShareRule(r.kind, r.name)}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {!empty && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2.5 min-w-0">
              <CardTitle className="shrink-0">Ask your agent</CardTitle>
              <CardDescription className="truncate">
                With this repo open in Claude Code, Codex, OpenCode or Cursor
              </CardDescription>
            </div>
          </CardHeader>
          <div className="divide-y divide-[var(--border-subtle)]">
            {asks.map((ask) => (
              <AskRow key={ask.prompt} ask={ask} />
            ))}
          </div>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2.5 min-w-0">
            <CardTitle className="shrink-0">Expense tagging</CardTitle>
            <CardDescription className="truncate">
              Optional tag for sole prop, business, or work expenses
            </CardDescription>
          </div>
          <Tabs
            value={business.enabled ? 'on' : 'off'}
            onValueChange={(v) => onUpdateBusiness({ enabled: v === 'on' })}
          >
            <TabsList>
              <TabsTrigger value="off">Off</TabsTrigger>
              <TabsTrigger value="on">On</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>

        {business.enabled && (
          <CardContent className="flex flex-col gap-3 text-[12.5px]">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-muted-foreground w-[72px] shrink-0" htmlFor="biz-label">
                Tag label
              </label>
              <Input
                id="biz-label"
                className="w-[172px]"
                value={label}
                placeholder="Business"
                onChange={(e) => setLabel(e.target.value)}
                onBlur={commitLabel}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
              />
              <div className="flex items-center gap-1 flex-wrap">
                {LABEL_PRESETS.map((preset) => (
                  <Button
                    key={preset}
                    type="button"
                    variant={business.label === preset ? 'secondary' : 'ghost'}
                    size="xs"
                    className="h-6 text-[11.5px] text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setLabel(preset)
                      onUpdateBusiness({ label: preset, title: null })
                    }}
                  >
                    {preset}
                  </Button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="text-muted-foreground w-[72px] shrink-0" htmlFor="biz-tax-label">
                Sales tax
              </label>
              <Input
                id="biz-tax-label"
                className="w-[126px]"
                value={taxLabel}
                placeholder="e.g. HST ITC"
                onChange={(e) => setTaxLabel(e.target.value)}
                onBlur={commitTax}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
              />
              <div className="relative w-[72px]">
                <Input
                  type="number"
                  min={0}
                  max={50}
                  step="any"
                  aria-label="Sales tax rate percent"
                  className="pr-5 num"
                  value={taxPct}
                  placeholder="0"
                  onChange={(e) => setTaxPct(e.target.value)}
                  onBlur={commitTax}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                />
                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground">
                  %
                </span>
              </div>
              <span className="text-[11.5px] text-muted-foreground">
                Optional — leave blank if you don't reclaim sales tax.
              </span>
            </div>
          </CardContent>
        )}
      </Card>
    </>
  )
}
