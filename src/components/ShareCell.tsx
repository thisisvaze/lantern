import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Percent } from 'lucide-react'
import type { ShareScope, Transaction, UserSettings } from '../types'
import { fmtMoney, fmtSigned } from '../format'
import { shareLabel, WHOLE } from '../shares'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

const SHARE_PRESETS: Array<{ label: string; value: number | null }> = [
  { label: '100%', value: null },
  { label: '50%', value: 0.5 },
  { label: '1/3', value: 1 / 3 },
  { label: '25%', value: 0.25 },
  { label: '0%', value: 0 },
]

/**
 * A charge's amount, and the place to say how much of it is yours when it was split with someone:
 * for this charge, for every charge from its merchant, or for everything in its category.
 */
export function ShareCell({
  tx,
  settings,
  open,
  onOpenChange,
  onSetShare,
}: {
  tx: Transaction
  settings: Pick<UserSettings, 'merchantShares' | 'categoryShares'>
  open: boolean
  onOpenChange: (open: boolean) => void
  onSetShare: (share: number | null, scope: ShareScope) => void
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ top: number; right: number; above: boolean } | null>(null)
  const [scope, setScope] = useState<ShareScope>('tx')

  const base = tx.baseSpend ?? tx.spend ?? tx.amount
  const canSplit = !tx.returned && base > 0.004
  // What the picked scope is set to now; the charge shows the share it ends up with, rule or not
  const scopeShare =
    scope === 'tx'
      ? (tx.share ?? 1)
      : ((scope === 'merchant' ? settings.merchantShares?.[tx.merchant] : settings.categoryShares?.[tx.category]) ?? 1)

  const [pctText, setPctText] = useState('')
  const [amtText, setAmtText] = useState('')
  const [editedBy, setEditedBy] = useState<'pct' | 'amt'>('pct')

  useEffect(() => {
    if (open) setScope('tx')
  }, [open])

  useEffect(() => {
    if (!open || !canSplit) return
    const pct = Math.round(scopeShare * 1000) / 10
    setPctText(Number.isInteger(pct) ? String(pct) : pct.toFixed(1))
    setAmtText((base * scopeShare).toFixed(2))
    setEditedBy('pct')
  }, [open, canSplit, base, scope, scopeShare])

  useEffect(() => {
    if (!open || !canSplit) return
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!rect) return
      const spaceBelow = window.innerHeight - rect.bottom
      const above = spaceBelow < 196 && rect.top > 196
      setPos({
        top: above ? rect.top - 6 : rect.bottom + 6,
        right: Math.max(12, window.innerWidth - rect.right),
        above,
      })
    }
    place()

    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return
      onOpenChange(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onOpenChange(false)
        triggerRef.current?.focus()
      }
    }
    const onScroll = () => place()
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [open, canSplit, onOpenChange])

  if (!canSplit) {
    return <>{fmtSigned(tx.amount)}</>
  }

  const currencySym = fmtMoney(0).replace(/[0.,\s-]/g, '') || '$'
  const isSplit = tx.share !== undefined

  const applyCustom = () => {
    if (scope === 'tx' && editedBy === 'amt') {
      const v = Number(amtText)
      if (!Number.isFinite(v)) return
      const clamped = Math.max(0, Math.min(base, v))
      onSetShare(clamped >= base - 0.004 ? null : clamped / base, scope)
    } else {
      const p = Number(pctText)
      if (!Number.isFinite(p)) return
      const clamped = Math.max(0, Math.min(100, p))
      onSetShare(clamped >= 99.99 ? null : clamped / 100, scope)
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="inline-flex flex-col items-end bg-transparent border-0 p-0 cursor-pointer text-right group/amt focus:outline-none rounded-[2px]"
        title={isSplit ? `Your share: ${shareLabel(tx.share!)} of ${fmtMoney(base, 2)}` : 'Set your share'}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => onOpenChange(!open)}
      >
        <span className="inline-flex items-center gap-1 group-hover/amt:underline underline-offset-3 decoration-dotted">
          {!isSplit && (
            <Percent
              size={11}
              className={`text-muted-foreground transition-opacity ${
                open ? 'opacity-80' : 'opacity-0 group-hover:opacity-60 group-focus-within:opacity-60'
              }`}
            />
          )}
          <span className={isSplit && (tx.spend ?? 0) === 0 ? 'text-muted-foreground' : 'text-foreground'}>
            {isSplit ? fmtMoney(tx.spend ?? 0, 2) : fmtSigned(tx.amount)}
          </span>
        </span>
        {isSplit && (
          <span className="text-[10.5px] font-normal text-muted-foreground leading-tight mt-0.5">
            {shareLabel(tx.share!)} of {fmtMoney(base, 2)}
          </span>
        )}
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={`Your share of ${tx.merchant}`}
            style={{
              position: 'fixed',
              top: pos.top,
              right: pos.right,
              transform: pos.above ? 'translateY(-100%)' : undefined,
              zIndex: 60,
            }}
            className="w-[272px] rounded-[3px] border border-border bg-popover text-popover-foreground p-2.5 shadow-md text-left font-normal"
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11.5px] font-semibold text-foreground shrink-0">Your share</span>
              <span className="text-[11px] text-muted-foreground num truncate">
                {scope === 'tx'
                  ? `of ${fmtMoney(base, 2)}`
                  : scope === 'merchant'
                    ? `of every ${tx.merchant} charge`
                    : `of all ${tx.category}`}
              </span>
            </div>

            <Tabs value={scope} onValueChange={(v) => setScope(v as ShareScope)} className="mb-2">
              <TabsList className="flex w-full">
                <TabsTrigger value="tx" className="shrink-0">
                  This charge
                </TabsTrigger>
                <TabsTrigger value="merchant" className="flex-1 min-w-0">
                  <span className="truncate">{tx.merchant}</span>
                </TabsTrigger>
                <TabsTrigger value="category" className="flex-1 min-w-0">
                  <span className="truncate">{tx.category}</span>
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="grid grid-cols-5 gap-1">
              {SHARE_PRESETS.map((p) => {
                const active = p.value === null ? scopeShare >= WHOLE : Math.abs(scopeShare - p.value) < 0.002
                return (
                  <Button
                    key={p.label}
                    type="button"
                    variant={active ? 'default' : 'outline'}
                    size="xs"
                    className="h-6 px-0 text-[11px] num"
                    onClick={() => onSetShare(p.value, scope)}
                  >
                    {p.label}
                  </Button>
                )
              })}
            </div>

            <form
              className="flex items-center gap-1.5 mt-2 pt-2 border-t border-[var(--border-subtle)]"
              onSubmit={(e) => {
                e.preventDefault()
                applyCustom()
              }}
            >
              <div className={`relative shrink-0 ${scope === 'tx' ? 'w-[68px]' : 'flex-1'}`}>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  aria-label="Your share percentage"
                  className="h-7 pr-5 text-[12px] num"
                  value={pctText}
                  onChange={(e) => {
                    const next = e.target.value
                    setPctText(next)
                    setEditedBy('pct')
                    const p = Number(next)
                    if (Number.isFinite(p)) {
                      const c = Math.max(0, Math.min(100, p))
                      setAmtText(((base * c) / 100).toFixed(2))
                    }
                  }}
                />
                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground">
                  %
                </span>
              </div>

              {/* An amount only means something for one charge */}
              {scope === 'tx' && (
                <div className="relative flex-1 min-w-0">
                  <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground">
                    {currencySym}
                  </span>
                  <Input
                    type="number"
                    min={0}
                    max={base}
                    step="0.01"
                    aria-label="Your share amount"
                    className="h-7 pl-5 text-[12px] num"
                    value={amtText}
                    onChange={(e) => {
                      const next = e.target.value
                      setAmtText(next)
                      setEditedBy('amt')
                      const v = Number(next)
                      if (Number.isFinite(v)) {
                        const c = Math.max(0, Math.min(base, v))
                        const pct = Math.round((c / base) * 1000) / 10
                        setPctText(Number.isInteger(pct) ? String(pct) : pct.toFixed(1))
                      }
                    }}
                  />
                </div>
              )}

              <Button type="submit" variant="secondary" size="xs" className="h-7 px-2 shrink-0">
                Set
              </Button>
            </form>
          </div>,
          document.body,
        )}
    </>
  )
}
