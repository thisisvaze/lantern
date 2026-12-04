import * as React from 'react'
import { cn } from '@/lib/utils'

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<'input'>>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          'flex h-[31px] w-full rounded-[3px] border border-border bg-card px-2.5 py-1 text-[12.5px] text-foreground placeholder:text-muted-foreground transition-colors focus:outline-none focus:border-[var(--muted)] disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
        ref={ref}
        {...props}
      />
    )
  },
)
Input.displayName = 'Input'

export { Input }
