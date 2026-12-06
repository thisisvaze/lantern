import type { Transaction, UserSettings } from './types'

type ShareSettings = Pick<UserSettings, 'txShares' | 'merchantShares' | 'categoryShares'>

/** Shares at or above this are the whole charge. */
export const WHOLE = 0.9999

/** The share saved for a charge: on the charge itself, else its merchant, else its category. */
export function savedShare(t: Transaction, s: ShareSettings): number | undefined {
  return s.txShares?.[t.id] ?? s.merchantShares?.[t.merchant] ?? s.categoryShares?.[t.category]
}

export function shareLabel(share: number): string {
  if (share <= 0) return '0%'
  if (Math.abs(share - 1 / 3) < 0.002) return '1/3'
  if (Math.abs(share - 2 / 3) < 0.002) return '2/3'
  return `${Math.round(share * 100)}%`
}

/** Works out each charge's `spend` again after a share or a category changed, the way the engine does. */
export function applyShares(txns: Transaction[], s: ShareSettings): Transaction[] {
  return txns.map((t) => {
    const base = t.baseSpend ?? t.spend ?? t.amount
    if (t.returned || base <= 0) return t
    const saved = savedShare(t, s)
    const share = saved === undefined ? 1 : Math.max(0, Math.min(1, Number(saved)))
    if (!Number.isNaN(share) && share < WHOLE) {
      const spend = Math.round(base * share * 100) / 100
      return t.share === share && t.spend === spend ? t : { ...t, baseSpend: base, share, spend }
    }
    if (t.baseSpend === undefined) return t
    const { share: _s, baseSpend: _b, ...rest } = t
    return { ...rest, spend: base }
  })
}
