import { RefreshCw } from 'lucide-react'
import type { FinancePayload } from '../types'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

interface Props {
  data: FinancePayload
  refreshing: boolean
  onRefresh: () => void
}

export function DataTab({ data, refreshing, onRefresh }: Props) {
  const empty = data.transactions.length === 0
  const reconciled = data.reconciliations.length
  const badDiffs = data.reconciliations.filter((r) => Math.abs(r.diff) > 0.01).length

  return (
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
            <div>
              Open this repo in your AI agent (Claude Code, Codex, OpenCode, Cursor) and say:{' '}
              <span className="text-foreground">set up Lantern with my statements in ~/Downloads/statements</span>.
            </div>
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
            <div>
              Add new statements to the data folder and press Refresh. For a new bank or card, ask your agent:
              "add my &lt;bank&gt; statements to Lantern".
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
