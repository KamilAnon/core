import type {
  CardDefinition,
  ContinuousSpellEffect,
  ContinuousSpellTrapEffect,
  ActivatedMonsterEffect,
  SpellEffect,
  SpellTrapEffectMember,
  TrapIndependentEffect,
} from "../../domain/card.js";
import type { CardInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import type { EventCause, EventGroupDraft } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { createEventGroup } from "../timeline.js";
import {
  assertCardNameEffectTurnUsageAvailable,
  consumeCardNameEffectTurnUsage,
} from "./card-name-effect-turn-usage.js";
import {
  assertSourceObjectTurnUsageAvailable,
  consumeSourceObjectTurnUsage,
} from "./source-object-turn-usage.js";

type ActivatedEffect = SpellEffect | ActivatedMonsterEffect | ContinuousSpellEffect |
  Exclude<SpellTrapEffectMember, ContinuousSpellTrapEffect> | TrapIndependentEffect;

export function hasDuelUsage(state: PlayingGameState, playerId: PlayerId,
  definitionId: number, usageGroupId: string) {
  return state.cardNameEffectDuelUsages?.some(entry => entry.playerId === playerId &&
    entry.cardDefinitionId === definitionId && entry.usageGroupId === usageGroupId) ?? false;
}

function availableDuelUsage(state: PlayingGameState, playerId: PlayerId,
  definition: CardDefinition, effect: ActivatedEffect) {
  if (!("duelLimit" in effect) || !effect.duelLimit) return;
  const { usageGroupId } = effect.duelLimit;
  if (hasDuelUsage(state, playerId, definition.id, usageGroupId))
    throw new GameRuleError("EFFECT_DUEL_LIMIT_REACHED", `Duel usage exhausted for ${definition.id}/${usageGroupId}`);
  return { playerId, cardDefinitionId: definition.id, usageGroupId };
}

export function assertEffectTurnUsageAvailable(
  state: PlayingGameState,
  source: CardInstance,
  definition: CardDefinition,
  effect: ActivatedEffect,
  playerId: PlayerId,
): void {
  const limit = effect.turnLimit;
  availableDuelUsage(state, playerId, definition, effect);
  if (limit === undefined) return;
  if (limit.scope === "source_object") {
    assertSourceObjectTurnUsageAvailable(state, source, effect as ActivatedMonsterEffect);
    return;
  }
  assertCardNameEffectTurnUsageAvailable(
    state, playerId, definition.id, limit,
  );
}

export function consumeEffectTurnUsage(
  state: PlayingGameState,
  source: CardInstance,
  definition: CardDefinition,
  effect: ActivatedEffect,
  playerId: PlayerId,
  cause: EventCause,
  beforeCosts: PlayingGameState = state,
): { readonly state: PlayingGameState; readonly eventGroups: readonly EventGroupDraft[] } {
  const limit = effect.turnLimit;
  const usage = availableDuelUsage(state, playerId, definition, effect);
  if (usage) state = { ...state, cardNameEffectDuelUsages: [...(state.cardNameEffectDuelUsages ?? []), usage] };
  if (limit === undefined) return { state, eventGroups: [] };
  if (limit.scope === "source_object") {
    return consumeSourceObjectTurnUsage(state, source, effect as ActivatedMonsterEffect, playerId, cause, beforeCosts);
  }
  const usesBefore = (state.cardNameEffectTurnUsages ?? []).find((entry) =>
    entry.turnNumber === state.turnNumber &&
    entry.playerId === playerId &&
    entry.cardDefinitionId === definition.id &&
    entry.usageGroupId === limit.usageGroupId
  )?.uses ?? 0;
  const nextState = consumeCardNameEffectTurnUsage(state, playerId, definition.id, limit);
  return {
    state: nextState,
    eventGroups: [createEventGroup([{
      type: "card_name_effect_usage_consumed",
      cause,
      card: {
        instanceId: source.instanceId,
        zoneVersion: source.zoneVersion,
        definitionId: source.definitionId,
        ownerId: source.ownerId,
      },
      playerId,
      turnNumber: state.turnNumber,
      cardDefinitionId: definition.id,
      usageGroupId: limit.usageGroupId,
      usesAfter: usesBefore + 1,
      maximumUsesPerTurn: limit.maximumUsesPerTurn,
    }])],
  };
}
