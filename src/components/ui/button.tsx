import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[3px] text-[12px] font-semibold transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:opacity-90',
        secondary:
          'bg-secondary text-secondary-foreground border border-border hover:bg-accent',
        outline:
          'border border-border bg-card text-foreground hover:bg-accent',
        ghost:
          'text-muted-foreground hover:bg-accent hover:text-foreground',
        success:
          'border border-border bg-secondary text-foreground hover:bg-[var(--green-soft)] hover:text-[var(--green)] hover:border-transparent',
        destructive:
          'bg-destructive text-destructive-foreground hover:opacity-90',
        link:
          'text-[var(--accent)] underline-offset-4 hover:underline p-0 h-auto',
      },
      size: {
        default: 'h-8 px-3',
        sm: 'h-[30px] px-2.5 text-[12px]',
        xs: 'h-[27px] px-2.5 text-[11.5px]',
        icon: 'h-[30px] w-[30px]',
        'icon-sm': 'h-7 w-7',
      },
    },
    compoundVariants: [
      {
        variant: 'link',
        className: 'h-auto p-0',
      },
    ],
    defaultVariants: {
      variant: 'outline',
      size: 'sm',
    },
  },
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button'
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    )
  },
)
Button.displayName = 'Button'

export { Button, buttonVariants }
