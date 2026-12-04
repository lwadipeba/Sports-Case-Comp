import type { compareMidgamePairs } from "../lib/replayComparison";

type PairComparison = NonNullable<ReturnType<typeof compareMidgamePairs>>;

function signed(value: number, digits = 1) {
  return (value > 0 ? "+" : "") + value.toFixed(digits);
}

export default function ReplayPairComparison({ team, result }: { team: string; result: PairComparison }) {
  const { start, end, first, coach, coachRank, pairCount, durationSeconds } = result;
  const choices = coachRank === 1
    ? [{ label: "Actual substitution · Model’s top-ranked pair", option: coach, rank: 1 }]
    : [{ label: "Model’s top-ranked pair", option: first, rank: 1 }, { label: "Coach’s actual substitution", option: coach, rank: coachRank }];
  return (
    <section className="arena-bento-cyan rounded-bento p-5 sm:p-6">
      <p className="text-xs font-semibold uppercase tracking-wider text-cyan-soft">Q{start.period} · {start.clock} · {team} {result.teamStartScore} – {result.opponent} {result.opponentStartScore}</p>
      <h2 className="mt-1 text-xl font-bold text-ink-primary">Who fills the two open spots?</h2>
      <p className="mt-2 text-sm text-ink-secondary">{result.outgoing.join(" and ")} come out. {new Intl.ListFormat("en").format(result.stayed)} stay on the floor.</p>
      <div className="my-4 grid gap-3 sm:grid-cols-2">
        {choices.map(({ label, option, rank }) => (
          <div key={label} className="rounded-xl border border-arena-border bg-arena-elevated/80 p-4">
            <p className="text-xs font-semibold text-cyan-soft">{label} · #{rank} of {pairCount}</p>
            <p className="mt-1 font-bold text-ink-primary">{option.incomingPlayers.join(" + ")}</p>
            <p className="mt-1 text-sm text-ink-secondary">{signed(option.projectedNetRating)} projected net points per 100 possessions</p>
          </div>
        ))}
      </div>
      <p className="text-sm text-ink-secondary">
        Ranked among reserves who had already played, against the opposing five at the stoppage.
        {result.noClearEdge && " The model flags no clear recommendation."}
      </p>
      <details className="mt-4 border-t border-arena-border pt-3">
        <summary className="cursor-pointer py-2 text-sm font-semibold text-cyan-soft">View all {pairCount} ranked pairs</summary>
        <p className="my-2 text-sm text-ink-secondary">The model compared {new Intl.ListFormat("en").format(start.availableReserves)}.</p>
        <ol aria-label="Pairs in model rank order" className="space-y-1">
          {result.rankedPairs.map((pair, index) => (
            <li key={pair.incomingPlayers.join("|")} className="flex items-baseline gap-3 border-b border-arena-border py-2 text-sm">
              <span className="w-7 shrink-0 tabular-nums text-cyan-soft">#{index + 1}</span>
              <span className="text-ink-primary">{pair.incomingPlayers.join(" + ")}
                {index + 1 === coachRank && <span className="ml-2 text-xs text-amber-warm">Coach’s actual substitution</span>}
              </span>
            </li>
          ))}
        </ol>
      </details>
      <details className="mt-4 border-t border-arena-border pt-3">
        <summary className="cursor-pointer py-2 text-sm font-semibold text-amber-warm">Reveal actual stint</summary>
        <p className="mt-2 text-base font-bold text-ink-primary">
          {team} {result.teamPoints} · {result.opponent} {result.opponentPoints} ({signed(result.teamPoints - result.opponentPoints, 0)} for {team})
        </p>
        <p className="mt-1 text-sm text-ink-secondary">
          The coach’s lineup played {Math.floor(durationSeconds / 60)}:{String(durationSeconds % 60).padStart(2, "0")} until {end.subEvent ? "the next substitution" : "the quarter ended"} at Q{end.period} {end.clock}.
          {coachRank !== 1 && " How the other pair would have performed in that stretch is unknown."}
        </p>
      </details>
    </section>
  );
}
