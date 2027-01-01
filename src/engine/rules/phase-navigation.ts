import type { Ruleset, RulesetPhase } from "../../domain/ruleset.js";
import type { PlayingGameState } from "../../domain/state.js";
import { getPlayerActionPermission } from "../player-influences.js";
import { GameRuleError } from "../errors.js";

export type PhaseProgressionIntent = "next_phase" | "end_turn";

export interface PhaseProgressionPlan {
  readonly from: RulesetPhase;
  readonly destination: RulesetPhase | null;
  readonly skipped: readonly RulesetPhase[];
  readonly skipReason: "first_turn_rule" | "end_turn_request";
}

/** Only a phase advance can request Battle. Response passes and End Turn remain legal. */
export function canAdvancePhase(state: PlayingGameState, destination: RulesetPhase | null): boolean {
  return destination !== "battle" ||
    getPlayerActionPermission(state, { performingPlayerId: state.activePlayerId, actionType: "enter_battle_phase" }).allowed;
}

/** Pure ruleset interpretation. It never mutates state or emits events. */
export function planPhaseProgression(
  ruleset: Ruleset,
  state: Pick<PlayingGameState, "phase" | "turnNumber">,
  intent: PhaseProgressionIntent,
): PhaseProgressionPlan {
  const fromIndex = ruleset.turn.phases.indexOf(state.phase);
  if (fromIndex < 0) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", `Phase ${state.phase} is not in the active ruleset`);
  }
  if (intent === "end_turn") {
    if (!ruleset.turn.endTurn.allowedFrom.includes(state.phase)) {
      throw new GameRuleError("DIRECT_END_TURN_NOT_ALLOWED", `EndTurn is not allowed from ${state.phase}`);
    }
    const destinationIndex = ruleset.turn.phases.indexOf(ruleset.turn.endTurn.destination);
    if (destinationIndex <= fromIndex) {
      throw new Error("Ruleset EndTurn destination must follow its source");
    }
    return {
      from: state.phase,
      destination: ruleset.turn.endTurn.destination,
      skipped: ruleset.turn.phases.slice(fromIndex + 1, destinationIndex),
      skipReason: "end_turn_request",
    };
  }

  const configuredSkips = state.turnNumber === 1
    ? new Set(ruleset.turn.firstTurn.skippedPhases)
    : new Set<RulesetPhase>();
  const remaining = ruleset.turn.phases.slice(fromIndex + 1);
  const destination = remaining.find((phase) => !configuredSkips.has(phase)) ?? null;
  const destinationOffset = destination === null ? remaining.length : remaining.indexOf(destination);
  return {
    from: state.phase,
    destination,
    skipped: remaining.slice(0, destinationOffset),
    skipReason: "first_turn_rule",
  };
}
