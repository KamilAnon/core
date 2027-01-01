import { cardMovedEvent } from "../card-movement.js";
import { activationCounterEvents } from "../effects/activation-counters.js";
import { cancelDamageEntry } from "./attack-lifecycle.js";
import type { PlayingDuelState } from "../../domain/duel-state.js";
import { draftActivationOaths } from "../player-influences.js";
import { cancelBattleProgression, freezeActivationContext } from "./activation-context.js";
import { resolutionActionsOf, spellTrapCardActivationEffect } from "../../domain/card.js";
import type { ActivateTrapInput } from "../../domain/input.js";
import type { PendingEffectResolutionDraft } from "../../domain/pending-effect.js";
import type { GameState, PlayingGameState } from "../../domain/state.js";
import type { TimingPointDraft } from "../../domain/timeline.js";
import { applyActivationProcedures } from "../effects/apply-activation-procedures.js";
import { applyEffectCosts } from "../effects/apply-effect-costs.js";
import { assertActivationSelectionStructure } from "../effects/activation-preparation.js";
import { createEventGroup, createRuleTimingBuilder, eventCause } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { trapActivationSpeed, validateTrapActivation } from "./trap-activation.js";
import { draftCardActivationReservation } from "./card-name-card-activation-usage.js";
import { consumeEffectTurnUsage } from "./effect-turn-usage.js";

export type TrapActivationResult =
  | { readonly status: "pending"; readonly state: PlayingGameState;
      readonly pending: PendingEffectResolutionDraft; readonly timingPoints: readonly TimingPointDraft[];
      readonly spellSpeed: 2 | 3 }
  | { readonly status: "finished"; readonly state: GameState;
      readonly timingPoints: readonly TimingPointDraft[] };

export function applyActivateTrapRule(
  context: RuleContext,
  duel: PlayingDuelState,
  input: ActivateTrapInput,
): TrapActivationResult {
  const state = duel.state;
  const availability = validateTrapActivation(
    context, duel, input.playerId, input.cardInstanceId, input.effectId,
  );
  const spellSpeed = trapActivationSpeed(availability.definition);
  const triggerEvent = availability.declarationEligibility?.matchedEvents[0];
  const cause = eventCause(input);
  assertActivationSelectionStructure(availability.effect, input.effectSelection);
  const costResult = applyEffectCosts(
    context, availability.preparedState, input.playerId, availability.effect,
    availability.sourceCard, input.effectSelection.cost, cause,
  );
  const builder = createRuleTimingBuilder();
  if (availability.sourceMovement) builder.appendEventGroup(createEventGroup([cardMovedEvent({
    movement: availability.sourceMovement.movement, cause, method: "move",
    movementCause: "card_activation", toPresentation: "face_up",
  })]));
  costResult.eventGroups.forEach((group) => builder.appendEventGroup(group));
  if (costResult.status === "finished") {
    builder.closeTimingPoint("effect_resolution_completed");
    return { status: "finished", state: costResult.state, timingPoints: builder.takeClosedTimingPoints() };
  }
  const procedures = applyActivationProcedures(
    context, costResult.state, input.playerId, availability.effect,
    availability.sourceCard, input.effectSelection.activation, cause, availability.declarationAttacker,
  );
  procedures.eventGroups.forEach((group) => builder.appendEventGroup(group));
  const continuationId = `trap:${availability.sourceCard.instanceId}:${state.completedActionCount + 1}`;
  const sequenceId = state.chainLifecycle?.status === "chain_building"
    ? state.chainLifecycle.sequenceId : `chain:${continuationId}`;
  const chainNumber = state.chainLifecycle?.status === "chain_building"
    ? state.chainLifecycle.chains.length + 1 : 1;
  const usageResult = consumeEffectTurnUsage(
    costResult.state,
    availability.sourceCard,
    availability.definition,
    availability.effect,
    input.playerId,
    cause,
    state,
  );
  const activatedEffectId = availability.carriedEffectId ??
    spellTrapCardActivationEffect(availability.definition.effects)?.effectId;
  cancelBattleProgression(state, eventCause(input)).forEach(group => builder.appendEventGroup(group));
  const attackActivation = cancelDamageEntry(usageResult.state, eventCause(input));
  builder.appendOperation(attackActivation);
  builder.appendEventGroup(createEventGroup([{
    ...(triggerEvent === undefined ? {} : { triggerEvent }),
    type: "trap_activated", activationContext: freezeActivationContext(state), cause, card: availability.sourceCard,
    playerId: input.playerId, sourceZone: "spell_trap_zone", zoneIndex: availability.sourceZoneIndex,
    ...(activatedEffectId === undefined ? {} : { effectId: activatedEffectId }),
  }, ...activationCounterEvents(availability.definition, availability.sourceCard, input.playerId,
    "spell_trap_zone", availability.sourceZoneIndex, cause),
  ...draftCardActivationReservation(usageResult.state, input.playerId, availability.definition, availability.sourceCard,
    { sequenceId, chainNumber, continuationId, activationType: "trap_activated" }, cause),
    ...usageResult.eventGroups.flatMap((group) => group.events),
  ...(chainNumber === 1 ? [{ type: "chain_started" as const, cause, sequenceId }] : []), {
    type: "chain_added" as const, cause, sequenceId, chainNumber,
    playerId: input.playerId, spellSpeed,
    ...(chainNumber > 1 ? { respondsToChainNumber: chainNumber - 1 } : {}),
  }, ...draftActivationOaths(usageResult.state, input.playerId, availability.sourceCard,
    availability.activationOaths,
    { sequenceId, chainNumber, continuationId, activationType: "trap_activated" }, cause)]));
  builder.closeTimingPoint("effect_activated");
  return {
    status: "pending",
    state: availability.declarationEligibility === undefined ? attackActivation.value : {
      ...attackActivation.value, triggerTiming: { ...attackActivation.value.triggerTiming!,
        candidates: attackActivation.value.triggerTiming!.candidates.filter(c => c.eligibilityId !== availability.declarationEligibility!.eligibilityId),
        remainingCandidateIds: attackActivation.value.triggerTiming!.remainingCandidateIds.filter(id => id !== availability.declarationEligibility!.eligibilityId),
      },
    },
    spellSpeed,
    pending: {
      ...(triggerEvent === undefined ? {} : { triggerEvent }),
      ...(!availability.sourceMovement && resolutionActionsOf(availability.effect).some(action =>
        action.actionType === "negate_column_spell_trap_effects" && action.requireSetActivation) &&
        { activatedFromSet: true as const }),
      continuationId, effectType: "trap", sourceZone: "spell_trap_zone",
      activationKind: "card_activation",
      ...(activatedEffectId === undefined ? {} : { effectId: activatedEffectId }),
      completionStrategy: availability.definition.trapType === "continuous"
        ? "preserve_continuous_trap" : "send_non_continuous_spell_trap_to_grave",
      activatingPlayerId: input.playerId, sourceCard: availability.sourceCard,
      sourceZoneIndex: availability.sourceZoneIndex,
      effectDefinitionId: availability.definition.id,
      returnPriorityToActivePlayer: state.priorityPlayerId !== state.activePlayerId &&
        state.pendingProgression !== null,
      ...(state.battleStep === undefined ? {} : { battleStepAtActivation: state.battleStep }),
      ...(state.battleContinuation === undefined ? {} : { damageResume: { declaration: state.battleContinuation.declaration, timing: state.battleContinuation.timing } }),
      ...(state.attackContext === undefined ? {} : { attackResume: { kind: "attack" as const, declaration: state.attackContext.declaration } }),
      pendingProgressionAtActivation: state.pendingProgression,
      ...(costResult.paidCards.length && { paidCards: costResult.paidCards }),
      targetsById: [...procedures.targetsById].map(([targetId, targets]) => ({ targetId, targets })),
      activationEvent: undefined,
    },
    timingPoints: builder.takeClosedTimingPoints(),
  };
}
