import type { DuelState } from "../domain/duel-state.js";
import { assertValidDuel } from "./snapshot-validation.js";
import type { PlayerInput, ResolutionEffectAction } from "../domain/input.js";
import type { PlayerId, PlayingGameState } from "../domain/state.js";
import { getAvailableActions as coordinateAvailableActions } from "./available-actions/coordinator.js";
import { getAvailableActionsForPlayer as projectAvailableActionsForPlayer } from "./available-actions/player-actions.js";
import { withExecutionOptions, type RuleContext } from "./rules/context.js";

export {
  resolvePlayerAction,
  type ActionVisibleCard,
  type PlayerAction,
  type PlayerActionsResult,
  type PlayerActivateSpellAction,
  type PlayerActivateSpellEffectAction,
  type PlayerActivateTrapAction,
  type PlayerActivateTrapEffectAction,
  type PlayerAttackMonsterAction,
  type PlayerAdjustHandAction,
  type PlayerSummonMonsterAction,
  type PlayerTargetCardLocation,
  type PlayerCostCardLocation,
} from "./available-actions/player-actions.js";

/** Full authority facade; eligibility consumes the same explicit scene and history. */
export function getAvailableActions(context: RuleContext, duel: DuelState): readonly PlayerInput[] {
  if (context.executionOptions?.fullValidation) assertValidDuel(context, duel);
  return coordinateAvailableActions(withExecutionOptions(context), duel);
}

export function getAvailableActionsForPlayer(context: RuleContext, duel: DuelState, viewerId: PlayerId): import("./available-actions/player-actions.js").PlayerActionsResult {
  if (context.executionOptions?.fullValidation) assertValidDuel(context, duel);
  if (duel.state.status === "finished" || duel.state.priorityPlayerId !== viewerId)
    return projectAvailableActionsForPlayer(duel.state, viewerId, []);
  const choiceStates = new Map<ResolutionEffectAction, PlayingGameState>();
  const actions = coordinateAvailableActions(withExecutionOptions(context), duel, choiceStates);
  return projectAvailableActionsForPlayer(duel.state, viewerId, actions, { context, timeline: duel.timeline, choiceStates, paidTargets: !!duel.paidActivation });
}
