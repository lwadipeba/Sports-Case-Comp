import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import type { DecisionMoment, ModelArtifact } from "../../types/dashboard";
import { compareMidgamePairs } from "../replayComparison.ts";

const moments: DecisionMoment[] = JSON.parse(readFileSync(new URL("../../public/data/moments.json", import.meta.url), "utf8"));
const model: ModelArtifact = JSON.parse(readFileSync(new URL("../../public/data/model.json", import.meta.url), "utf8"));

it("compares the two incoming Knicks and stops between the free throws at the next substitution", () => {
  const moment = moments.find(m => m.gameId === "0042500403" && m.snapshots[m.momentIndex]?.period === 3);
  assert.ok(moment);
  const result = compareMidgamePairs(moment, model);
  assert.ok(result);
  assert.deepEqual(result.stayed.slice().sort(), ["Jalen Brunson", "Josh Hart", "O.G. Anunoby"]);
  assert.deepEqual(result.coach.incomingPlayers.slice().sort(), ["Landry Shamet", "Mitchell Robinson"]);
  assert.equal(result.pairCount, 15);
  assert.deepEqual([result.start.clock, result.teamStartScore, result.opponentStartScore], ["06:21", 76, 72]);
  assert.deepEqual([result.end.clock, result.durationSeconds, result.teamPoints, result.opponentPoints], ["04:29", 112, 2, 8]);
  assert.ok(result.coachRank >= 1 && result.coachRank <= result.pairCount);
  assert.ok(result.first.projectedNetRating >= result.coach.projectedNetRating);
});
