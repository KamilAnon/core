import type { DiscardAction } from "../../domain/card.js";
import { handCostCandidates } from "./hand-cost.js";
import type { CostEffectAction } from "../../domain/input.js";
import type { PlayingGameState, PlayerId } from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { combineOperationResults, createOperationResult } from "../timeline.js";
import type { RuleContext } from "../rules/context.js";
import { discardCardFromHand } from "./discard.js";

export type HandSelectionDiscard = DiscardAction & {
  readonly card: { readonly type: "hand_selection" };
};

export function paySelectedHandDiscardCost(
  context: RuleContext,
  state: PlayingGameState,
  playerId: PlayerId,
  action: HandSelectionDiscard,
  input: CostEffectAction,
  cause: EventCause,
  banish = false,
): OperationResult<PlayingGameState> {
  if (input.type !== "discard" || input.costID !== action.card.costID ||
      (typeof action.card.count === "number" ? input.cardInstanceIds.length !== action.card.count : !input.cardInstanceIds.length) ||
      new Set(input.cardInstanceIds).size !== input.cardInstanceIds.length) {
    throw new GameRuleError("INCORRECT_SELECTION_COUNT", "Discard cost must select the declared number of distinct cards");
  }
  const candidates = new Set(handCostCandidates(context, state, playerId, action.card)
    .map(({ card }) => card.instanceId));
  if (!input.cardInstanceIds.every((id) => candidates.has(id))) {
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Discard cost contains a card that is not a legal hand candidate");
  }
  let players = state.players;
  const operations = input.cardInstanceIds.map((id) => {
    const result = discardCardFromHand(players, playerId, id, cause, banish);
    players = result.value;
    return result;
  });
  return combineOperationResults({ ...state, players },
    ...operations, createOperationResult({ ...state, players }, []));
}
