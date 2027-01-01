import type { ActivatedMonsterEffect } from "../../domain/card.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import type { CardInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import type { EventCause, EventGroupDraft } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { createEventGroup } from "../timeline.js";
import { controlsFaceUpCard } from "./face-up-card.js";

function matchingUsageCount(
  state: PlayingGameState,
  source: CardInstance,
  usageGroupId: string,
): number {
  return (state.sourceObjectTurnUsages ?? []).find((entry) =>
    entry.turnNumber === state.turnNumber &&
    entry.usageGroupId === usageGroupId &&
    isSameCardObject(entry.sourceObjectId, source)
  )?.uses ?? 0;
}

export function assertSourceObjectTurnUsageAvailable(
  state: PlayingGameState,
  source: CardInstance,
  effect: ActivatedMonsterEffect,
): number | undefined {
  const limit = effect.turnLimit;
  if (limit === undefined) return;
  // Keep the historical ledger per occurrence, even when the limit spans zones.
  const uses = limit.scope === "source_object" && limit.acrossZoneChanges
    ? (state.sourceObjectTurnUsages ?? []).reduce((total, entry) =>
      entry.turnNumber === state.turnNumber && entry.sourceObjectId.instanceId === source.instanceId &&
      entry.usageGroupId === limit.usageGroupId ? total + entry.uses : total, 0)
    : matchingUsageCount(state, source, limit.usageGroupId);
  const override = limit.scope === "source_object" ? limit.whenFaceUpOnField : undefined;
  const maximum = override && Object.values(state.players).some(player => controlsFaceUpCard(player, override.cardId))
    ? override.maximumUsesPerTurn : limit.maximumUsesPerTurn;
  if (uses >= maximum) {
    throw new GameRuleError(
      "MONSTER_EFFECT_TURN_LIMIT_REACHED",
      `Monster effect usage group ${limit.usageGroupId} has reached its source-object turn limit`,
    );
  }
  return maximum;
}

export function consumeSourceObjectTurnUsage(
  state: PlayingGameState,
  source: CardInstance,
  effect: ActivatedMonsterEffect,
  playerId: PlayerId,
  cause: EventCause,
  beforeCosts: PlayingGameState = state,
): { readonly state: PlayingGameState; readonly eventGroups: readonly EventGroupDraft[] } {
  // Paying a cost may remove the card that permitted this activation.
  const maximumUsesPerTurn = assertSourceObjectTurnUsageAvailable(beforeCosts, source, effect);
  const limit = effect.turnLimit;
  if (limit === undefined || maximumUsesPerTurn === undefined) return { state, eventGroups: [] };
  const sourceObjectId = cardObjectIdOf(source);
  const usesAfter = matchingUsageCount(state, source, limit.usageGroupId) + 1;
  const retained = (state.sourceObjectTurnUsages ?? []).filter((entry) => !(
    entry.turnNumber === state.turnNumber &&
    entry.usageGroupId === limit.usageGroupId &&
    isSameCardObject(entry.sourceObjectId, sourceObjectId)
  ));
  return {
    state: {
      ...state,
      sourceObjectTurnUsages: [...retained, {
        turnNumber: state.turnNumber,
        sourceObjectId,
        usageGroupId: limit.usageGroupId,
        uses: usesAfter,
      }],
    },
    eventGroups: [createEventGroup([{
      type: "source_effect_usage_consumed",
      cause,
      card: {
        instanceId: source.instanceId,
        zoneVersion: source.zoneVersion,
        definitionId: source.definitionId,
        ownerId: source.ownerId,
      },
      playerId,
      turnNumber: state.turnNumber,
      usageGroupId: limit.usageGroupId,
      usesAfter,
      maximumUsesPerTurn,
    }])],
  };
}
