export type LeakStatus = 'open' | 'cut' | 'keep' | 'done'

export interface Transaction {
  id: string
  date: string
  month: string
  year: number
  account: string
  merchant: string
  raw: string
  /** Positive = money out, negative = refund. In the home currency. */
  amount: number
  category: string
  /** Original foreign amount as text, e.g. "12.00 EUR". Null when charged in the home currency. */
  foreign: string | null
  itemDetail?: string | null
  tag?: string | null
  biz?: boolean
  /** Date the return settled, when this purchase or refund cancels out another. */
  returned?: string | null
  /** This row's share of real spending: refunds folded into their purchase, returned pairs 0. */
  spend?: number
  /** Your share of this charge when split with others (0 to 1). Omitted when 100% yours. */
  share?: number
  /** Pre-share spend (after refunds), kept so editing or clearing `share` stays exact. */
  baseSpend?: number
  /** Id of the trip this charge belongs to. */
  trip?: string
  /** What it paid for on the trip. A booking that fits no trip has a part and no `trip`. */
  tripPart?: 'transport' | 'stay' | 'away'
  source: string
}

export interface Trip {
  id: string
  /** Null for a trip found in the statements that nobody has named yet. */
  name: string | null
  start: string
  end: string
  /** Found in the statements rather than listed in the config. */
  auto: boolean
  upcoming: boolean
}

export interface RecurringItem {
  id: string
  merchant: string
  category: string
  account: string
  monthsActive: number
  count: number
  latestAmount: number
  earliestAmount: number
  totalSpent: number
  annualized: number
  lastDate: string
  priceIncrease: {
    from: number
    to: number
    monthlyDiff: number
    yearlyDiff: number
  } | null
  foreign: string | null
  transactions: Transaction[]
}

export interface LeakItem {
  id: string
  title: string
  kind: 'structural' | 'subscription' | 'bill' | 'banking' | 'spend'
  /** "once" = one-time fix to check off; "habit" = ongoing rule/playbook to keep following. */
  cadence?: 'once' | 'habit'
  annualSavings: number
  monthlySavings: number
  /** Short one-line summary shown in the collapsed row. */
  summary?: string | null
  detail: string
  merchant: string | null
  /** Optional category jump target when an item spans several merchants. */
  category?: string | null
  /** Merchant or account name whose logo to show (falls back to `merchant`). */
  logo?: string | null
  defaultStatus: LeakStatus
}

export interface FxConversion {
  date: string
  year: number
  account: string
  /** Amount converted, in the home currency. */
  amount: number
  estimatedFee: number
  description: string
}

export interface Reconciliation {
  source: string
  file: string
  statementTotal: number
  parsedTotal: number
  diff: number
}

export interface SourceSummary {
  id: string
  importer: string
  account: string | null
  files: number
  transactions: number
  error?: string | null
}

export interface IncomeLine {
  label: string
  /** Monthly amount in `currency`. */
  amount: number
  currency: string
}

export interface PlanSettings {
  income: IncomeLine[]
  /** Units of home currency per 1 unit of the foreign currency, e.g. { USD: 1.39 } when home is CAD. */
  fxRates: Record<string, number>
  monthlyRent: number
  monthlyCardBudget: number
  monthlyTaxSetAside: number
}

export interface UserSettings {
  monthlyRent: number
  monthlySpendTarget: number
  merchantCategories: Record<string, string>
  txCategories: Record<string, string>
  bizOverrides?: Record<string, boolean>
  txShares?: Record<string, number>
  /** Transaction id -> trip id, or "none" to keep a charge off every trip. */
  txTrips?: Record<string, string>
  business?: Partial<BusinessConfig>
  leakStatus: Record<string, LeakStatus>
  lifestyleTrim: Record<string, number>
  plan: PlanSettings
}

export interface Profile {
  name: string | null
  /** ISO 4217, e.g. "CAD", "USD", "EUR". */
  currency: string
  /** BCP 47, e.g. "en-CA". */
  locale: string
  country: string | null
  region: string | null
}

export interface BusinessConfig {
  enabled: boolean
  /** Short label for tagged expenses, e.g. "Business", "Sole Prop", "Work", "Reimbursable". */
  label: string
  /** Longer name (defaults to label), e.g. "Sole Prop · Business expenses". */
  title?: string | null
  /** Sales tax you can claim back on business expenses, e.g. "HST", "GST", "VAT". Null hides it. */
  salesTaxLabel: string | null
  /** e.g. 0.13. 0 hides sales-tax figures. */
  salesTaxRate: number
}

export interface KeyDate {
  date: string
  text: string
  value?: string | null
}

export interface NoteRow {
  label: string
  value: string
}

export interface FinancePayload {
  generatedAt: string
  /** ISO date (YYYY-MM-DD) of the build, used for "current month" logic. */
  today: string
  dataDir: string
  profile: Profile
  business: BusinessConfig
  years: number[]
  categories: string[]
  transactions: Transaction[]
  recurringByYear: Record<string, RecurringItem[]>
  leaks: LeakItem[]
  fxConversions: FxConversion[]
  reconciliations: Reconciliation[]
  sources: SourceSummary[]
  /** Merchant/account name -> website domain, for logos. */
  merchantDomains: Record<string, string>
  keyDates: { title: string; subtitle: string | null; items: KeyDate[] }
  notes: { title: string; subtitle: string | null; items: NoteRow[] }
  trips?: Trip[]
  settings: UserSettings
}

export type TabId = 'spending' | 'save' | 'trips' | 'transactions' | 'plan' | 'data'
/** A four-digit year as a string (e.g. "2026") or "all". */
export type YearFilter = string

export interface TxFilterJump {
  category?: string
  merchant?: string
  month?: string
  account?: string
  query?: string
  scope?: 'all' | 'personal' | 'biz' | 'refunds'
}
