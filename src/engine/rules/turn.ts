import type { GameState, PlayingGameState } from "../../domain/state.js";
import type { EventCause, TimelineTransitionResult } from "../../domain/timeline.js";
import { startNextTurn } from "./shared.js";
import type { RuleContext } from "./context.js";
import { turnEndControls } from "./temporary-control.js";

export function endCurrentTurn(
  context: RuleContext,
  state: PlayingGameState,
  cause: EventCause,
): TimelineTransitionResult<GameState> {
  const choice = turnEndControls(context, state).options[0];
  if (choice) return { value: { ...state, priorityPlayerId: choice.playerId,
    turnEndReturns: state.turnEndReturns ?? [], completedActionCount: state.completedActionCount + 1 },
    timingPoints: [] };
  return startNextTurn(context, state, cause);
}
