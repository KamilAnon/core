import type { PhaseTriggerMonsterEffect } from "../../domain/card.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import type { CardInstance, MonsterInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import type { EventCause, EventGroupDraft } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { createEventGroup } from "../timeline.js";

export function phaseTriggerUsageAvailable(
  state: PlayingGameState,
  source: CardInstance | MonsterInstance,
  effect: Pick<PhaseTriggerMonsterEffect, "effectId">,
): boolean {
  return !(state.phaseTriggerUsages ?? []).some((entry) =>
    entry.turnNumber === state.turnNumber &&
    entry.phase === state.phase &&
    entry.effectId === effect.effectId &&
    isSameCardObject(entry.sourceObjectId, source)
  );
}

export function assertPhaseTriggerUsageAvailable(
  state: PlayingGameState,
  source: CardInstance | MonsterInstance,
  effect: Pick<PhaseTriggerMonsterEffect, "effectId">,
): void {
  if (!phaseTriggerUsageAvailable(state, source, effect)) {
    throw new GameRuleError(
      "PHASE_TRIGGER_USAGE_CONSUMED",
      `Phase-trigger effect ${effect.effectId} has already been activated by this source object`,
    );
  }
}

export function consumePhaseTriggerUsage(
  state: PlayingGameState,
  source: CardInstance | MonsterInstance,
  effect: Pick<PhaseTriggerMonsterEffect, "effectId">,
  playerId: PlayerId,
  cause: EventCause,
): { readonly state: PlayingGameState; readonly eventGroups: readonly EventGroupDraft[] } {
  assertPhaseTriggerUsageAvailable(state, source, effect);
  const sourceObjectId = cardObjectIdOf(source);
  return {
    state: {
      ...state,
      phaseTriggerUsages: [...(state.phaseTriggerUsages ?? []), {
        turnNumber: state.turnNumber,
        phase: state.phase,
        sourceObjectId,
        effectId: effect.effectId,
      }],
    },
    eventGroups: [createEventGroup([{
      type: "phase_trigger_usage_consumed",
      cause,
      card: { ...sourceObjectId, definitionId: source.definitionId, ownerId: source.ownerId },
      playerId,
      turnNumber: state.turnNumber,
      phase: state.phase,
      effectId: effect.effectId,
    }])],
  };
}
