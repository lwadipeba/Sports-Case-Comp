import { evaluateOpenSlots } from "./scoring.ts";
import type { GameContext, Lineup5, ModelArtifact } from "../types/dashboard";

export function rankTimeoutLineups(
  model: ModelArtifact, original: Lineup5, slots: (string | null)[],
  bench: string[], opponent: Lineup5, context: GameContext
) {
  const occupied = slots.filter((id): id is string => id !== null);
  const singleSwap = occupied.length === 5;
  const available = new Set(bench.filter(id => !occupied.includes(id)));
  const comparison = singleSwap ? occupied as Lineup5 : original;
  const result = evaluateOpenSlots(model, comparison, occupied, opponent, [...available], context);
  return result.options.flatMap(option => {
    const five = option.resultingLineup;
    if (!singleSwap && !occupied.every(id => five.includes(id))) return [];
    const preserved = singleSwap ? occupied.filter(id => five.includes(id)) : occupied;
    const additions = five.filter(id => !preserved.includes(id));
    if (!additions.length || !additions.every(id => available.has(id))) return [];
    const fill = [...additions];
    const lineup = slots.map(id => id && preserved.includes(id) ? id : fill.shift()) as Lineup5;
    return [{ option, additions, lineup }];
  }).slice(0, 3);
}

export type TimeoutChoice = ReturnType<typeof rankTimeoutLineups>[number];
