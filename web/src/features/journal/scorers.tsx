import { cn } from "cn"

import { SpendButton } from "@/components/spend-button"
import { FOLD } from "@/features/journal/shared"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import type { Scores } from "@/lib/types"

/**
 * The scorers: questions about a task's result that the figures cannot answer, put to Claude Code over the
 * task's record. Each shows how many results passed, and the ones that did not with the reason, to be read.
 */
export function Scorers({ scores, onRun, onStop }: { scores: Scores; onRun: () => void; onStop: () => void }) {
  const running = Boolean(scores.run?.running)
  const run = scores.run
  return (
    <section aria-labelledby="scorers-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="scorers-heading" className="text-sm">
          {t("journal.scores.title")}
        </h2>
        <SpendButton
          label={t("journal.scores.run")}
          confirm={t("journal.scores.confirm", { count: Math.min(scores.waiting, scores.most) })}
          running={running}
          runningLabel={t("journal.scores.running")}
          disabled={!scores.signedIn || scores.waiting === 0}
          onStart={onRun}
          onStop={onStop}
        />
        <p role="status" className="min-w-0 flex-1 text-xs text-muted-foreground">
          {running
            ? t("journal.scores.runningNote")
            : !scores.signedIn
              ? t("journal.scores.signedOut")
              : run?.error
                ? ""
                : scores.waiting > 0
                  ? t("journal.scores.waiting", { count: scores.waiting, most: Math.min(scores.waiting, scores.most) })
                  : t("journal.scores.none")}
          {!running && run && !run.error && run.scored !== undefined
            ? ` · ${t("journal.scores.last", { count: run.scored })}${run.cost ? ` · $${run.cost.toFixed(2)}` : ""}`
            : ""}
        </p>
      </div>
      {run?.error && !running && <p className="text-sm text-destructive">{localize(run.error)}</p>}
      <div className="grid gap-4 @2xl/page:grid-cols-2">
        {scores.scorers.map(scorer => {
          const total = scorer.pass + scorer.fail + scorer.unclear
          return (
            <article key={scorer.id} className="flex min-w-0 flex-col gap-3 border px-4 py-3.5">
              <div className="flex flex-col gap-1">
                <h3 className="label">{localize(scorer.title)}</h3>
                <p className="text-xs text-muted-foreground">{localize(scorer.question)}</p>
              </div>
              {total === 0 ? (
                <p className="text-xs text-muted-foreground">{t("journal.scores.unscored")}</p>
              ) : (
                <>
                  <div className="flex items-baseline gap-3">
                    <span className="font-mono text-2xl tabular-nums">{Math.round((scorer.pass / total) * 100)}%</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {t("journal.scores.counts", { pass: scorer.pass, fail: scorer.fail, unclear: scorer.unclear })}
                    </span>
                  </div>
                  {/* Passed, failed, undecided, as lengths of one bar; the counts beside it say the same in figures. */}
                  <div aria-hidden className="flex h-2 gap-0.5">
                    {scorer.pass > 0 && <span className="bg-foreground/45" style={{ flexGrow: scorer.pass }} />}
                    {scorer.fail > 0 && <span className="bg-destructive" style={{ flexGrow: scorer.fail }} />}
                    {scorer.unclear > 0 && <span className="hatch border border-foreground/25" style={{ flexGrow: scorer.unclear }} />}
                  </div>
                  {scorer.failed.length > 0 && (
                    <details>
                      <summary className={FOLD}>{t("journal.scores.failed", { count: scorer.failed.length })}</summary>
                      <ul role="list" className="mt-2 flex flex-col divide-y border-y">
                        {scorer.failed.map(entry => (
                          <li key={entry.task} className="flex flex-col gap-0.5 py-2 text-xs">
                            <a href={href({ page: "task", id: entry.task })} className="flex min-w-0 items-baseline gap-2 hover:underline">
                              <span className={cn("label shrink-0 normal-case", entry.label === "fail" ? "text-destructive" : "text-muted-foreground")}>
                                {t(`journal.scores.label.${entry.label}`)}
                              </span>
                              <span className="min-w-0 truncate">{entry.title}</span>
                            </a>
                            <span className="text-muted-foreground">{localize(entry.reason)}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}
