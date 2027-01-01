import { draftActivationOaths } from "../player-influences.js";
import { meetsActivationOaths } from "../activation-oaths.js";
import { hasOnlyZeroLifePointActions } from "../effects/life-point-amount.js";
import type { GameTimeline } from "../../domain/timeline.js";
import { pendulumEffectById, isPendulumSlot } from "../pendulum-zone.js";
import { declaredNameForbidsEffect } from "./continuous-influence.js";
import { meetsEmptyZoneCondition } from "../activation-condition.js";
import { counterCount } from "../../domain/card-counters.js";
import { lacksCounterRequirements } from "../effects/counter-requirements.js";
import { matchingDestructionRequirementsAreMet } from "../effects/matching-destruction-eligibility.js";
import { massPositionFailure } from "../effects/mass-position-eligibility.js";
import { equipEffectCompletion, equippedMonster } from "../../domain/equip.js";
import { damageStepAllowsEffectActivation } from "../damage-effect-eligibility.js";
import { cancelDamageEntry } from "./attack-lifecycle.js";
import { cancelBattleProgression, freezeActivationContext } from "./activation-context.js";
import { equippedTributeCandidate } from "../effects/monster-tribute-cost.js";
import { declaresNormalSummonBan, hasEquippedTributeCost, spellIndependentEffectById } from "../../domain/card.js";
import { validateNameDeclaration } from "./name-declaration.js";
import { bindCounterDraws, declaredDrawRequirementsAreMet, declaredMillRequirementsAreMet } from "../effects/draw-requirements.js";
import type { ActivateSpellEffectInput } from "../../domain/input.js";
import type { PendingEffectResolutionDraft } from "../../domain/pending-effect.js";
import type { MonsterCardDefinition, SpellCardDefinition, SpellTrapIndependentEffect } from "../../domain/card.js";
import type { TimingEventReference } from "../../domain/timing-window.js";
import type { CardInstance, GameState, PlayerState, PlayingGameState } from "../../domain/state.js";
import type { TimingPointDraft } from "../../domain/timeline.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import { applyActivationProcedures } from "../effects/apply-activation-procedures.js";
import { applyEffectCosts } from "../effects/apply-effect-costs.js";
import { assertActivationSelectionStructure } from "../effects/activation-preparation.js";
import { preCostTargetRequirementsAreMet } from "../effects/target.js";
import { resolutionChoiceRequirementsAreMet } from "../effects/card-selection.js";
import { GameRuleError } from "../errors.js";
import { createEventGroup, createRuleTimingBuilder, eventCause } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { assertEffectTurnUsageAvailable, consumeEffectTurnUsage } from "./effect-turn-usage.js";
import { consumePhaseTriggerUsage, assertPhaseTriggerUsageAvailable } from "./phase-trigger-usage.js";
import { phaseAllows } from "./phase-capabilities.js";
import { spellTriggerIsActionable } from "../trigger-eligibility.js";

export function applyActivateContinuousSpellEffectRule(
  context: RuleContext, state: PlayingGameState, input: ActivateSpellEffectInput, timeline?: GameTimeline,
): { readonly status: "pending"; readonly state: PlayingGameState; readonly pending: PendingEffectResolutionDraft;
  readonly timingPoints: readonly TimingPointDraft[] } |
  { readonly status: "finished"; readonly state: GameState; readonly timingPoints: readonly TimingPointDraft[] } {
  const { source, sourceZone, zoneIndex, definition, effect, triggerEvent, sourceCountersAtActivation } = prepareSpellEffectActivation(
    context, state, input, timeline,
  );
  const binding = triggerEvent ? { triggerEvent } : {};
  const declaration = validateNameDeclaration(context, declaresNormalSummonBan(effect), input.declaredNameId);
  const builder = createRuleTimingBuilder();
  const costResult = applyEffectCosts(
    context, state, input.playerId, effect, source, input.effectSelection.cost, eventCause(input),
  );
  costResult.eventGroups.forEach((group) => builder.appendEventGroup(group));
  if (costResult.status === "finished") {
    builder.closeTimingPoint("effect_resolution_completed");
    return { status: "finished", state: costResult.state, timingPoints: builder.takeClosedTimingPoints() };
  }
  const procedures = applyActivationProcedures(
    context, costResult.state, input.playerId, effect, source,
    input.effectSelection.activation, eventCause(input), undefined, { beforeCost: state, cost: input.effectSelection.cost },
  );
  procedures.eventGroups.forEach((group) => builder.appendEventGroup(group));
  const continuationId = `spell-effect:${source.instanceId}:${effect.effectId}:${state.completedActionCount + 1}`;
  const building = state.chainLifecycle?.status === "chain_building" ? state.chainLifecycle : undefined;
  const sequenceId = building?.sequenceId ?? `chain:${continuationId}`;
  const chainNumber = (building?.chains.length ?? 0) + 1;
  const usage = consumeEffectTurnUsage(costResult.state, source, definition, effect, input.playerId, eventCause(input), state);
  const phaseUsage = effect.activationType === "phase_trigger"
    ? consumePhaseTriggerUsage(usage.state, source, effect, input.playerId, eventCause(input))
    : { state: usage.state, eventGroups: [] };
  cancelBattleProgression(state, eventCause(input)).forEach(group => builder.appendEventGroup(group));
  const attackActivation = cancelDamageEntry(phaseUsage.state, eventCause(input));
  builder.appendOperation(attackActivation);
  const sourceCard = { ...cardObjectIdOf(source), definitionId: source.definitionId, ownerId: source.ownerId };
  builder.appendEventGroup(createEventGroup([{
    ...binding, type: "spell_effect_activated", activationContext: freezeActivationContext(state), cause: eventCause(input), card: sourceCard, playerId: input.playerId,
    sourceZone, zoneIndex, effectId: effect.effectId, ...declaration,
  }, ...[...usage.eventGroups, ...phaseUsage.eventGroups].flatMap(({ events }) => events),
  ...(chainNumber === 1 ? [{ type: "chain_started" as const, cause: eventCause(input), sequenceId }] : []),
  { type: "chain_added", cause: eventCause(input), sequenceId, chainNumber, playerId: input.playerId, spellSpeed: 1,
    ...(chainNumber > 1 ? { respondsToChainNumber: chainNumber - 1 } : {}) },
  ...draftActivationOaths(attackActivation.value, input.playerId, sourceCard,
    "activationOaths" in effect ? effect.activationOaths ?? [] : [],
    { sequenceId, chainNumber, continuationId, activationType: "spell_effect_activated" }, eventCause(input))]));
  builder.closeTimingPoint("effect_activated");
  return { status: "pending", state: attackActivation.value, timingPoints: builder.takeClosedTimingPoints(), pending: {
    ...(sourceCountersAtActivation && { sourceCountersAtActivation }),
    ...binding, continuationId, effectType: "spell", activationKind: "effect_activation", effectId: effect.effectId,
    activatingPlayerId: input.playerId, sourceCard,
    sourceZone, sourceZoneIndex: zoneIndex,
    completionStrategy: definition.cardType === "monster" ? "preserve_pendulum_spell"
      : definition.spellType === "equip" ? equipEffectCompletion(definition, sourceZone, effect.effectId)
      : sourceZone === "field_zone" ? "preserve_field_spell"
      : sourceZone === "graveyard" ? "none" : "preserve_continuous_spell",
    effectDefinitionId: definition.id,
    ...(costResult.paidCards.length && { paidCards: costResult.paidCards }),
    targetsById: [...procedures.targetsById].map(([targetId, targets]) => ({ targetId, targets })),
    returnPriorityToActivePlayer: false,
    ...(state.battleStep === undefined ? {} : { battleStepAtActivation: state.battleStep }),
      ...(state.battleContinuation === undefined ? {} : { damageResume: { declaration: state.battleContinuation.declaration, timing: state.battleContinuation.timing } }),
      ...(state.attackContext === undefined ? {} : { attackResume: { kind: "attack" as const, declaration: state.attackContext.declaration } }),
      pendingProgressionAtActivation: null, activationEvent: undefined,
  } };
}

export type PreparedSpellEffectActivation = {
  player: PlayerState;
  source: CardInstance;
  sourceZone: "graveyard" | "spell_trap_zone" | "field_zone";
  zoneIndex: number;
  definition: SpellCardDefinition | MonsterCardDefinition;
  effect: SpellTrapIndependentEffect;
  sourceCountersAtActivation?: Readonly<Record<string, number>> | undefined;
  triggerEvent: TimingEventReference | undefined;
};

export function prepareSpellEffectActivation(
  context: RuleContext,
  state: PlayingGameState,
  input: ActivateSpellEffectInput,
  timeline?: GameTimeline,
): PreparedSpellEffectActivation {
  const player = state.players[input.playerId];
  const fieldIndex = player.spellTrapZone.findIndex((card) => card?.instanceId === input.cardInstanceId);
  const graveyardIndex = player.graveyard.findIndex((card) => card.instanceId === input.cardInstanceId);
  const sourceZone = player.fieldZone?.instanceId === input.cardInstanceId ? "field_zone" as const
    : fieldIndex >= 0 ? "spell_trap_zone" as const
    : graveyardIndex >= 0 ? "graveyard" as const : undefined;
  const zoneIndex = sourceZone === "field_zone" ? 0 : fieldIndex >= 0 ? fieldIndex : graveyardIndex;
  const onField = sourceZone === "field_zone" ? player.fieldZone
    : sourceZone === "spell_trap_zone" ? player.spellTrapZone[zoneIndex]
    : undefined;
  const source = sourceZone === "graveyard" ? player.graveyard[zoneIndex] : onField;
  if (sourceZone === undefined || source === undefined || source === null) {
    throw new GameRuleError("CARD_NOT_SPELL", "Spell effect source is not in a supported location");
  }
  if (declaredNameForbidsEffect(context, state, source.definitionId, sourceZone)) {
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "A name declaration prohibits this effect");
  }
  const definition = context.cardsById.get(source.definitionId);
  if (definition?.cardType !== "spell" && (definition?.cardType !== "monster" ||
      sourceZone !== "spell_trap_zone" || !isPendulumSlot(zoneIndex) || !definition.pendulumEffects)) {
    throw new GameRuleError("CARD_NOT_SPELL", "Source is not a Spell with an independent effect");
  }
  const pendulum = pendulumEffectById(definition, input.effectId);
  const declared = definition.cardType === "monster" ? pendulum
    : spellIndependentEffectById(definition, input.effectId);
  if (pendulum?.activationType === "ignition" && pendulum.otherPendulumFields) {
    const other = player.spellTrapZone[4 - zoneIndex];
    const fields = other?.pendulumZone === "resolved" && other.presentation === "face_up"
      ? context.cardsById.get(other.definitionId)?.cardFields : undefined;
    if (!pendulum.otherPendulumFields.some(id => fields?.includes(id)))
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Other Pendulum Zone does not meet the field requirement");
  }
  const effect = declared && onField ? bindCounterDraws(declared, onField) : declared;
  const activationLocation = effect && "activationLocation" in effect
    ? effect.activationLocation ?? "spell_trap_zone" : "spell_trap_zone";
  if (effect === undefined || activationLocation !== sourceZone) {
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", `Unknown Spell effect: ${input.effectId}`);
  }
  if (!damageStepAllowsEffectActivation(state, effect)) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Effect is not permitted in the Damage Step");
  }
  if (sourceZone === "spell_trap_zone" || sourceZone === "field_zone") {
    const active = definition.cardType === "monster" ? onField?.pendulumZone === "resolved"
      : definition.spellType === "equip"
      ? equippedMonster(state, source) !== undefined
      : (definition.spellType === "continuous" || definition.spellType === "field") && "continuousCardActivation" in source &&
        source.continuousCardActivation === "resolved";
    if (!active || !("presentation" in source) || source.presentation !== "face_up") {
      throw new GameRuleError("CARD_NOT_SPELL", "Spell source is not active and face-up");
    }
  }
  let triggerEvent;
  if (effect.activationType === "phase_trigger") {
    const condition = effect.phaseCondition;
    const timingMatches = condition.phase === "standby"
      ? onField?.standbyPhasesSinceActivation === condition.afterActivation
      : state.battleStep === condition.battleStep;
    if (state.phase !== condition.phase || !timingMatches || state.phaseLifecycle !== "open" ||
        (condition.turn !== "either" && (condition.turn === "self") !== (state.activePlayerId === input.playerId)) ||
        state.priorityPlayerId !== input.playerId || state.pendingProgression !== null ||
        state.quickTiming || state.triggerTiming || state.pendingEffectResolution ||
        state.chainLifecycle && state.chainLifecycle.status !== "idle")
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Spell phase condition not met");
    assertPhaseTriggerUsageAvailable(state, source, effect);
  } else if (effect.activationType === "ignition") {
    if (effect.activationOaths && (!timeline || !meetsActivationOaths(context, { state, timeline }, input.playerId, effect.activationOaths)))
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Activation oath conflicts with prior actions");
    if (hasOnlyZeroLifePointActions(context, state, input.playerId, effect, cardObjectIdOf(source)))
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Spell effect has no life point change");
    if (effect.activationAndResolutionCondition && !meetsEmptyZoneCondition(context, player, effect.activationAndResolutionCondition))
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Spell effect requires an empty zone");
    const requirement = effect.sourceCounterRequirement;
    if (requirement && (!onField || counterCount(onField, requirement.counterType) < requirement.minimum))
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Source counter requirement not met");
    if (state.chainLifecycle !== undefined || state.quickTiming !== undefined || state.triggerTiming !== undefined ||
        input.playerId !== state.activePlayerId || !phaseAllows(state.phase, "ignition_effect")) {
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Spell ignition effects require the turn player's open Main Phase");
    }
  } else {
    const eligibility = state.triggerTiming?.candidates.find((candidate) =>
      candidate.controllerId === input.playerId && candidate.sourceType === "spell_effect" &&
      candidate.sourceCard.instanceId === source.instanceId &&
      candidate.sourceCard.zoneVersion === source.zoneVersion && candidate.effectId === effect.effectId
    );
    if (eligibility?.sourceZone !== sourceZone || state.quickTiming !== undefined ||
        state.triggerTiming?.currentPlayerId !== input.playerId || eligibility === undefined ||
        state.triggerTiming.pendingTriggerSelection !== eligibility.eligibilityId ||
        !spellTriggerIsActionable(context, state, eligibility)) {
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Spell trigger requires a current SEGOC eligibility");
    }
    if (effect.triggerCondition.type === "own_normal_summon") triggerEvent = eligibility.matchedEvents[0];
  }
  assertEffectTurnUsageAvailable(state, source, definition, effect, input.playerId);
  // Trigger eligibility was already rechecked above, including optional resolution requirements.
  if (effect.activationType !== "trigger") {
    if (!preCostTargetRequirementsAreMet(context, state, input.playerId, effect, source))
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Required target group is incomplete before cost payment");
    if (lacksCounterRequirements(context, state, input.playerId, effect, source))
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Counter requirements are not met");
    if (!matchingDestructionRequirementsAreMet(context, state, effect, input.playerId))
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "The destroy action has no card it can currently affect");
    const positionFailure = massPositionFailure(context, state, input.playerId, effect);
    if (positionFailure) throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", positionFailure);
    if (!declaredMillRequirementsAreMet(state, effect, input.playerId)) {
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "The Deck does not meet the send-to-grave requirements");
    }
    if (!declaredDrawRequirementsAreMet(state, effect, input.playerId)) {
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Spell effect draws exceed the available cards");
    }
    if (!resolutionChoiceRequirementsAreMet(context, state, input.playerId, { card: source }, effect)) {
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Spell effect has no legal mandatory resolution choice");
    }
  }
  assertActivationSelectionStructure(effect, input.effectSelection);
  if (hasEquippedTributeCost(effect) && !equippedTributeCandidate(context, state, input.playerId, source))
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Equipped tribute requires your own face-up monster");
  return { player, source, sourceZone, zoneIndex, definition, effect, triggerEvent,
    sourceCountersAtActivation: effect !== declared ? onField?.counters : undefined };
}
