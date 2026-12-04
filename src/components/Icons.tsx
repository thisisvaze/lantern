import { useState } from 'react'
import {
  Bike,
  Car,
  Coffee,
  Landmark,
  Pill,
  Plane,
  Receipt,
  Scissors,
  ShoppingBag,
  ShoppingCart,
  Store,
  Tag,
  Utensils,
} from 'lucide-react'

let merchantDomains: Record<string, string> = {}

/** Merchant/account name -> website domain, from the payload. Call once the payload loads. */
export function setMerchantDomains(map: Record<string, string> | null | undefined) {
  merchantDomains = map || {}
}

export function getMerchantDomain(name: string | null | undefined): string | null {
  if (!name) return null
  if (merchantDomains[name]) return merchantDomains[name]
  const low = name.toLowerCase()
  for (const [k, dom] of Object.entries(merchantDomains)) {
    if (low.includes(k.toLowerCase())) return dom
  }
  return null
}

const CATEGORY_VARS: Record<string, string> = {
  Travel: 'var(--c-travel)',
  Groceries: 'var(--c-groceries)',
  Shopping: 'var(--c-shopping)',
  'Transit & Rides': 'var(--c-transit)',
  'Bills & Subs': 'var(--c-bills)',
  Dining: 'var(--c-dining)',
  'Cafes & Treats': 'var(--c-cafes)',
  'Food Delivery': 'var(--c-delivery)',
  Convenience: 'var(--c-convenience)',
  Pharmacy: 'var(--c-pharmacy)',
  'Personal care': 'var(--c-personal)',
  'Fees & Banking': 'var(--c-fees)',
  Other: 'var(--c-other)',
}

export function getCategoryColor(category: string): string {
  return CATEGORY_VARS[category] || 'var(--c-other)'
}

export function CategoryIcon({
  category,
  size = 14,
  colored = false,
}: {
  category: string
  size?: number
  colored?: boolean
}) {
  const props = {
    size,
    strokeWidth: 2,
    className: 'cat-ico',
    style: colored ? { color: getCategoryColor(category) } : undefined,
  }
  switch (category) {
    case 'Travel':
      return <Plane {...props} />
    case 'Groceries':
      return <ShoppingCart {...props} />
    case 'Shopping':
      return <ShoppingBag {...props} />
    case 'Transit & Rides':
      return <Car {...props} />
    case 'Bills & Subs':
      return <Receipt {...props} />
    case 'Dining':
      return <Utensils {...props} />
    case 'Cafes & Treats':
      return <Coffee {...props} />
    case 'Food Delivery':
      return <Bike {...props} />
    case 'Convenience':
      return <Store {...props} />
    case 'Pharmacy':
      return <Pill {...props} />
    case 'Personal care':
      return <Scissors {...props} />
    case 'Fees & Banking':
      return <Landmark {...props} />
    default:
      return <Tag {...props} />
  }
}

export function CategoryBadge({ category, size = 24 }: { category: string; size?: number }) {
  const color = getCategoryColor(category)
  return (
    <span
      className="cat-badge"
      style={{
        width: size,
        height: size,
        color,
        background: `color-mix(in srgb, ${color} 14%, transparent)`,
      }}
    >
      <CategoryIcon category={category} size={Math.round(size * 0.56)} colored />
    </span>
  )
}

export function MerchantMark({
  merchant,
  category,
  size = 24,
}: {
  merchant: string | null | undefined
  category?: string
  size?: number
}) {
  const domain = getMerchantDomain(merchant)
  const [failed, setFailed] = useState(false)

  if (domain && !failed) {
    return (
      <span className="mark" style={{ width: size, height: size }}>
        <img
          src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`}
          alt=""
          width={Math.round(size * 0.68)}
          height={Math.round(size * 0.68)}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      </span>
    )
  }

  return <CategoryBadge category={category || 'Other'} size={size} />
}

export function AccountBadge({ account }: { account: string }) {
  const domain = getMerchantDomain(account)
  const [failed, setFailed] = useState(false)

  return (
    <span className="acct-badge">
      {domain && !failed && (
        <img
          src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`}
          alt=""
          width={13}
          height={13}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      )}
      <span>{account}</span>
    </span>
  )
}

export function LanternIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 5.5V5a3 3 0 0 1 6 0v.5" />
      <path d="M7.5 6h9" />
      <path d="M9 6c-2.2 2.6-2.2 9.4 0 12h6c2.2-2.6 2.2-9.4 0-12" />
      <path d="M7 18h10" />
      <path d="M8 18v2a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2" />
      <path d="M12 9.5c1.4 1.4 1.8 2.9.7 4.1a1 1 0 0 1-1.4 0c-1.1-1.2-.7-2.7.7-4.1z" fill="currentColor" strokeWidth={1} />
    </svg>
  )
}
