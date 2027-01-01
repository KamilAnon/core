import { materialRequirementsMet } from "./material-activation.js";
import { declaresEntryBan } from "./continuous-influence.js";
import { validateNameDeclaration } from "./name-declaration.js";
import { draftActivationOaths } from "../player-influences.js";
import { activationCounterEvents } from "../effects/activation-counters.js";
import { cancelDamageEntry } from "./attack-lifecycle.js";
import type { PlayingDuelState } from "../../domain/duel-state.js";
import { cancelBattleProgression, freezeActivationContext } from "./activation-context.js";
import { declaresDeckBanishment, spellTrapCardActivationEffect } from "../../domain/card.js";
import type { ActivateSpellInput } from "../../domain/input.js";
import type { PendingEffectResolutionDraft } from "../../domain/pending-effect.js";
import type { GameState, PlayingGameState } from "../../domain/state.js";
import type { TimingPointDraft } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { cardMovedEvent } from "../card-movement.js";
import { applyActivationProcedures } from "../effects/apply-activation-procedures.js";
import { applyEffectCosts } from "../effects/apply-effect-costs.js";
import { paymentTargetContext } from "../effects/deck-cost-targets.js";
import { assertActivationSelectionStructure } from "../effects/activation-preparation.js";
import { createEventGroup, createRuleTimingBuilder, eventCause } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { spellActivationSpeed, validateSpellActivation } from "./spell-activation.js";
import { draftCardActivationReservation } from "./card-name-card-activation-usage.js";
import { consumeEffectTurnUsage } from "./effect-turn-usage.js";

export type SpellActivationResult =
  | { readonly status: "pending"; readonly state: PlayingGameState;
      readonly pending: PendingEffectResolutionDraft; readonly timingPoints: readonly TimingPointDraft[];
      readonly spellSpeed: 1 | 2 }
  | { readonly status: "finished"; readonly state: GameState;
      readonly timingPoints: readonly TimingPointDraft[] };

export function applyActivateSpellRule(
  context: RuleContext,
  duel: PlayingDuelState,
  input: ActivateSpellInput,
): SpellActivationResult {
  const state = duel.state;
  const { player, definition, effect, preparedState: prepared, sourceCard, sourceMovement,
    fieldReplacementMovement, destinationZone, triggerEvent } = validateSpellActivation(
    context, duel, input.playerId, input.cardInstanceId, input.zoneIndex, input.sourceZone, input.effectId,
  );
  const { declaredNameId } = input;
  const pendulum = definition.cardType === "monster";
  const deck = declaresDeckBanishment(effect) ? player.deck : undefined;
  const declaration = validateNameDeclaration(context, !!deck || !pendulum && declaresEntryBan(definition), declaredNameId, deck);
  const activator = prepared.players[input.playerId];
  const preparedState = declaredNameId === undefined ? prepared : { ...prepared, players: {
    ...prepared.players, [input.playerId]: { ...activator, spellTrapZone: activator.spellTrapZone.map(
      (slot, i) => slot && i === input.zoneIndex ? { ...slot, ...declaration } : slot) },
  } };
  assertActivationSelectionStructure(effect, input.effectSelection);
  const costResult = applyEffectCosts(
    context, preparedState, input.playerId, effect, sourceCard,
    input.effectSelection.cost, eventCause(input),
  );
  const builder = createRuleTimingBuilder(context);
  if (fieldReplacementMovement !== undefined) {
    builder.appendEventGroup(createEventGroup([cardMovedEvent({
      movement: fieldReplacementMovement.movement, cause: eventCause(input), method: "move",
      movementCause: "rule",
    })]));
    builder.closeTimingPoint("field_replacement_completed", { ...state, players: fieldReplacementMovement.players });
  }
  if (sourceMovement !== undefined) builder.appendEventGroup(createEventGroup([cardMovedEvent({
    movement: sourceMovement.movement, cause: eventCause(input), method: "move",
    movementCause: "card_activation", toPresentation: "face_up",
  })]));
  costResult.eventGroups.forEach((group) => builder.appendEventGroup(group));
  if (costResult.status === "finished") {
    builder.closeTimingPoint("effect_resolution_completed");
    return { status: "finished", state: costResult.state, timingPoints: builder.takeClosedTimingPoints() };
  }
  const targeting = paymentTargetContext(context, preparedState, player.id, sourceCard.instanceId, effect);
  if (effect.cost.length && !materialRequirementsMet(targeting, costResult.state, player.id, effect, sourceCard))
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "No complete material summon after payment");
  const procedures = applyActivationProcedures(
    context, costResult.state, player.id, effect, sourceCard,
    input.effectSelection.activation, eventCause(input),
  );
  procedures.eventGroups.forEach((group) => builder.appendEventGroup(group));
  const usageResult = consumeEffectTurnUsage(
    costResult.state, sourceCard, definition, effect, input.playerId, eventCause(input),
  );
  const nextState = usageResult.state;
  const continuationId = `spell:${sourceCard.instanceId}:${nextState.completedActionCount + 1}`;
  const sequenceId = state.chainLifecycle?.status === "chain_building"
    ? state.chainLifecycle.sequenceId : `chain:${continuationId}`;
  const chainNumber = state.chainLifecycle?.status === "chain_building"
    ? state.chainLifecycle.chains.length + 1 : 1;
  const spellSpeed = spellActivationSpeed(definition);
  const inherentActivationMember = spellTrapCardActivationEffect(pendulum ? [] : definition.effects, input.effectId);
  cancelBattleProgression(state, eventCause(input)).forEach(group => builder.appendEventGroup(group));
  const attackActivation = cancelDamageEntry(nextState, eventCause(input));
  builder.appendOperation(attackActivation);
  builder.appendEventGroup(createEventGroup([{
    type: "spell_activated", ...declaration, ...(triggerEvent && { triggerEvent }), activationContext: freezeActivationContext(state),
    cause: eventCause(input),
    card: sourceCard,
    playerId: input.playerId,
    sourceZone: destinationZone,
    zoneIndex: input.zoneIndex,
    ...(inherentActivationMember === undefined ? {} : { effectId: inherentActivationMember.effectId }),
  }, ...activationCounterEvents(definition, sourceCard, input.playerId, destinationZone, input.zoneIndex, eventCause(input)),
  ...draftCardActivationReservation(nextState, input.playerId, definition, sourceCard,
    { sequenceId, chainNumber, continuationId, activationType: "spell_activated" }, eventCause(input)),
    ...usageResult.eventGroups.flatMap((group) => group.events), ...(chainNumber === 1 ? [{
    type: "chain_started" as const, cause: eventCause(input), sequenceId,
  }] : []), {
    type: "chain_added" as const, cause: eventCause(input), sequenceId, chainNumber,
    playerId: input.playerId, spellSpeed,
    ...(chainNumber > 1 ? { respondsToChainNumber: chainNumber - 1 } : {}),
  }, ...draftActivationOaths(nextState, input.playerId, sourceCard,
    inherentActivationMember && "activationOaths" in inherentActivationMember ? inherentActivationMember.activationOaths ?? [] : [],
    { sequenceId, chainNumber, continuationId, activationType: "spell_activated" }, eventCause(input))]));
  builder.closeTimingPoint("effect_activated");

  return {
    status: "pending",
    state: attackActivation.value,
    spellSpeed,
    pending: {
      continuationId,
      effectType: "spell",
      activationKind: "card_activation",
      ...(triggerEvent && { triggerEvent }),
      ...(inherentActivationMember === undefined ? {} : { effectId: inherentActivationMember.effectId }),
      sourceZone: destinationZone,
      completionStrategy: pendulum ? "preserve_pendulum_spell"
        : definition.spellType === "field" ? "preserve_field_spell"
        : definition.spellType === "equip" ? "resolve_equip_spell"
        : definition.spellType === "continuous" ? "preserve_continuous_spell"
        : definition.destroyAfterOpponentTurns ? "preserve_timed_spell"
        : "send_non_continuous_spell_trap_to_grave",
      activatingPlayerId: player.id,
      sourceCard,
      sourceZoneIndex: input.zoneIndex,
      effectDefinitionId: definition.id,
      returnPriorityToActivePlayer: spellSpeed === 2 &&
        state.priorityPlayerId !== state.activePlayerId && state.pendingProgression !== null,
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
