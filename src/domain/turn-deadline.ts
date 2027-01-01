import type { PlayerInfluenceState } from "./influence.js";
import type { MonsterStatModifier } from "./monster-stat.js";
import type { TargetNegation } from "./target-negation.js";
import type { TemporaryControl } from "./temporary-control.js";

type TimedEffect = TemporaryControl | TargetNegation | MonsterStatModifier["lifetime"] | PlayerInfluenceState["lifetime"];

// The caller determines when a boundary is reached. Entering the End Phase alone
// never completes a turn, even for effects first applied during that phase.
export function expiresAtTurnBoundary(term: TimedEffect, turnNumber: number, boundary: "end_phase" | "turn_end") {
  if (!("turnNumber" in term) || term.turnNumber !== turnNumber) return false;
  const lifetime = "lifetime" in term ? term.lifetime : term;
  const type = typeof lifetime === "string" ? lifetime : lifetime.type;
  if (type === "until_opponent_turn_end") return boundary === "turn_end";
  return type === (boundary === "end_phase" ? "until_end_phase" : "until_turn_end");
}
