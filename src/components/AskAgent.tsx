import { useCallback, useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { Ask } from '../prompts'
import { LanternIcon } from './Icons'

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    // The clipboard API needs https or localhost; over a plain LAN address, copy the old way
  }
  const el = document.createElement('textarea')
  el.value = text
  el.setAttribute('readonly', '')
  el.style.position = 'fixed'
  el.style.opacity = '0'
  document.body.appendChild(el)
  el.select()
  document.execCommand('copy')
  el.remove()
}

function useCopy(text: string): [boolean, () => void] {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(timer)
  }, [copied])
  const copy = useCallback(() => {
    copyText(text).then(() => setCopied(true))
  }, [text])
  return [copied, copy]
}

/** Stands where a feature has nothing in it yet: the line to say to your agent to fill it. Click copies it. */
export function AskAgent({ ask }: { ask: Ask }) {
  const [copied, copy] = useCopy(ask.prompt)
  return (
    <button type="button" className={`ask ${copied ? 'copied' : ''}`} onClick={copy}>
      <LanternIcon size={15} />
      <span className="ask-prompt">{ask.prompt}</span>
      <span className="ask-hint">{copied ? 'Copied - paste it to your agent' : 'Ask your agent'}</span>
    </button>
  )
}

/** One line of the full list on the Data screen, with what it does underneath. */
export function AskRow({ ask }: { ask: Ask }) {
  const [copied, copy] = useCopy(ask.prompt)
  return (
    <button type="button" className={`ask-row ${copied ? 'copied' : ''}`} onClick={copy}>
      <span className="min-w-0 flex-1">
        <span className="ask-prompt block">{ask.prompt}</span>
        <span className="block text-[11.5px] text-muted-foreground mt-0.5">{ask.does}</span>
      </span>
      <span className="ask-hint inline-flex items-center gap-1.5">
        {copied ? (
          <>
            <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
            Copied
          </>
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
      </span>
    </button>
  )
}
