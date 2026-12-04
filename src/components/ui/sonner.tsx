import { Toaster as Sonner, type ToasterProps } from 'sonner'

export function Toaster({ theme = 'system', ...props }: ToasterProps) {
  return (
    <Sonner
      theme={theme}
      position="bottom-right"
      toastOptions={{
        style: {
          borderRadius: '3px',
          fontSize: '12.5px',
          fontFamily: '"Mona Sans", -apple-system, BlinkMacSystemFont, sans-serif',
        },
      }}
      {...props}
    />
  )
}
