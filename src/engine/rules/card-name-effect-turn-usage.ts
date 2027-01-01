import type { CardDefinitionId, PlayerId, PlayingGameState } from "../../domain/state.js";
import { GameRuleError } from "../errors.js";

export interface CardNameEffectUsageLimit {
  readonly scope: "card_name_effect_usage";
  readonly usageGroupId: string;
  readonly maximumUsesPerTurn: number;
}

export function cardNameEffectUsageCount(
  state: PlayingGameState,
  playerId: PlayerId,
  cardDefinitionId: CardDefinitionId,
  usageGroupId: string,
): number {
  return (state.cardNameEffectTurnUsages ?? []).find((entry) =>
    entry.turnNumber === state.turnNumber &&
    entry.playerId === playerId &&
    entry.cardDefinitionId === cardDefinitionId &&
    entry.usageGroupId === usageGroupId
  )?.uses ?? 0;
}

export function assertCardNameEffectTurnUsageAvailable(
  state: PlayingGameState,
  playerId: PlayerId,
  cardDefinitionId: CardDefinitionId,
  limit: CardNameEffectUsageLimit,
): void {
  if (cardNameEffectUsageCount(state, playerId, cardDefinitionId, limit.usageGroupId) >=
      limit.maximumUsesPerTurn) {
    throw new GameRuleError(
      "EFFECT_TURN_LIMIT_REACHED",
      `Effect usage group ${limit.usageGroupId} has reached the card-name turn limit for ${cardDefinitionId}`,
    );
  }
}

export function consumeCardNameEffectTurnUsage(
  state: PlayingGameState,
  playerId: PlayerId,
  cardDefinitionId: CardDefinitionId,
  limit: CardNameEffectUsageLimit,
): PlayingGameState {
  assertCardNameEffectTurnUsageAvailable(state, playerId, cardDefinitionId, limit);
  const uses = cardNameEffectUsageCount(state, playerId, cardDefinitionId, limit.usageGroupId) + 1;
  const retained = (state.cardNameEffectTurnUsages ?? []).filter((entry) => !(
    entry.turnNumber === state.turnNumber &&
    entry.playerId === playerId &&
    entry.cardDefinitionId === cardDefinitionId &&
    entry.usageGroupId === limit.usageGroupId
  ));
  return {
    ...state,
    cardNameEffectTurnUsages: [...retained, {
      turnNumber: state.turnNumber,
      playerId,
      cardDefinitionId,
      usageGroupId: limit.usageGroupId,
      uses,
    }],
  };
}
