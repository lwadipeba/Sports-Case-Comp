import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Lineup5, ModelArtifact, MomentsArtifact } from "../../types/dashboard";
import { evaluateLineup } from "../scoring.ts";
import { rankTimeoutLineups } from "../timeout.ts";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../public/data/${name}.json`, import.meta.url), "utf8"));
const model: ModelArtifact = read("model");
const moment = (read("moments") as MomentsArtifact)[0]!;
const snap = moment.snapshots[moment.momentIndex]!;
const isHome = moment.targetTeam === moment.homeTeam;
const five = (isHome ? snap.homeLineup : snap.awayLineup) as Lineup5;
const opponent = (isHome ? snap.awayLineup : snap.homeLineup) as Lineup5;
const reserves = snap.availableReserves.filter(id => !five.includes(id));
const context = { isHome, period:4, remainingSec:331, gameSecRemaining:331, scoreMargin:-4, recentPace:98 };

test("two injured players leave two holes; the top three pairs preserve every occupied position", () => {
  const slots = [five[0], null, five[2], null, five[4]];
  const choices = rankTimeoutLineups(model, five, slots, reserves, opponent, context);
  const ratings = reserves.flatMap((a, i) => reserves.slice(i+1).map(b =>
    evaluateLineup(model, [five[0], a, five[2], b, five[4]], opponent, context).projectedNetRating
  )).sort((a,b) => b-a);
  assert.equal(choices.length, 3);
  choices.forEach(({ lineup, additions, option }, i) => {
    assert.deepEqual([lineup[0],lineup[2],lineup[4]], [five[0],five[2],five[4]]);
    assert.equal(additions.length, 2);
    assert.equal(new Set(lineup).size, 5);
    assert.ok(additions.every(id => reserves.includes(id)));
    assert.ok(Math.abs(option.projectedNetRating - ratings[i]!) < 0.001);
  });
});

test("four occupied positions produce three alternatives for the fifth player", () => {
  const choices = rankTimeoutLineups(model, five, [...five.slice(0,4), null], reserves, opponent, context);
  assert.equal(choices.length, 3);
  for (const choice of choices) {
    assert.deepEqual(choice.lineup.slice(0,4), five.slice(0,4));
    assert.equal(choice.additions.length, 1);
    assert.ok(reserves.includes(choice.lineup[4]));
  }
});

test("a full five gets single-swap suggestions and insufficient reserves yield no suggestions", () => {
  const choices = rankTimeoutLineups(model, five, five, reserves, opponent, context);
  assert.equal(choices.length, 3);
  assert.ok(choices.every(choice => choice.additions.length === 1));
  assert.deepEqual(rankTimeoutLineups(model,five,[null,null,...five.slice(2)],[],opponent,context), []);
});

test("rankings reflect an edited opponent unit and a newly unavailable reserve", () => {
  const editedOpponent = [...opponent] as Lineup5;
  const alternative = Object.keys(model.playerOff).find(id => !opponent.includes(id) && !five.includes(id) && !reserves.includes(id))!;
  editedOpponent[2] = alternative;
  const bench = reserves.slice(1);
  const slots = [five[0], five[1], null, five[3], five[4]];
  const choices = rankTimeoutLineups(model, five, slots, bench, editedOpponent, context);
  assert.equal(choices.length, 3);
  for (const { option, lineup } of choices) {
    assert.ok(!lineup.includes(reserves[0]!));
    const projected = evaluateLineup(model, lineup, editedOpponent, context).projectedNetRating;
    assert.ok(Math.abs(option.projectedNetRating - projected) < 0.001);
  }
});
