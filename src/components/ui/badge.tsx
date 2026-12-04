import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-[2px] border px-1.5 py-[1px] text-[11px] font-semibold transition-colors whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary text-primary-foreground',
        secondary: 'border-[var(--border-subtle)] bg-secondary text-muted-foreground',
        outline: 'border-border text-muted-foreground bg-transparent',
        success: 'border-transparent bg-[var(--green-soft)] text-[var(--green)]',
        warning: 'border-transparent bg-[var(--amber-soft)] text-[var(--amber)]',
        destructive: 'border-transparent bg-[var(--red-soft)] text-[var(--red)]',
      },
    },
    defaultVariants: {
      variant: 'secondary',
    },
  },
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />
}

export { Badge, badgeVariants }
