import type { EndTurnInput } from "../../domain/input.js";
import { getOpponentPlayerId, type GameState, type PlayingGameState } from "../../domain/state.js";
import type { TimelineTransitionResult } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { createEventGroup, createRuleTimingBuilder, eventCause } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { planPhaseProgression } from "./phase-navigation.js";

export function applyEndTurnRule(
  context: RuleContext,
  state: PlayingGameState,
  input: EndTurnInput,
): TimelineTransitionResult<GameState> {
  const duplicatesFirstTurnPass = state.turnNumber === 1 &&
    planPhaseProgression(context.ruleset, state, "next_phase").destination ===
      context.ruleset.turn.endTurn.destination;
  if (!context.ruleset.turn.endTurn.allowedFrom.includes(state.phase) || duplicatesFirstTurnPass) {
    throw new GameRuleError(
      "DIRECT_END_TURN_NOT_ALLOWED",
      `EndTurn cannot enter the End Phase from ${state.phase}`,
    );
  }
  const opponentId = getOpponentPlayerId(state.activePlayerId);
  const progression = "end_turn" as const;
  const builder = createRuleTimingBuilder();
  builder.appendEventGroup(createEventGroup([{
    type: "priority_passed", cause: eventCause(input), playerId: input.playerId,
    toPlayerId: opponentId, progression,
  }]));
  builder.closeTimingPoint("priority_passed");
  return {
    value: {
      ...state,
      priorityPlayerId: opponentId,
      pendingProgression: progression,
      completedActionCount: state.completedActionCount + 1,
    },
    timingPoints: builder.takeClosedTimingPoints(),
  };
}
