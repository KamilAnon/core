import { monsterObservers } from "./rules/monster-acquisition.js";
import { eligibleSummons, respondsToSummon, summonBatch } from "./summon-success.js";
import { monsterAt, monsterSlots } from "../domain/monster-zones.js";
import { spellTrapCardActivationEffect, isEventTriggerMonsterEffect, type CardDatabase } from "../domain/card.js";
import type { CardObjectId } from "../domain/card-object.js";
import type { PlayingGameState, PlayerId } from "../domain/state.js";
import type { TimingEventReference } from "../domain/timing-window.js";
import type { TriggerProcessingScope } from "../domain/trigger.js";
import type { GameTimeline, TimingPoint, TimingPointDraft } from "../domain/timeline.js";
import { commitTimingPointDrafts, createEventGroup } from "./timeline.js";
import { decisionTimeTriggerEligibilities } from "./trigger-eligibility.js";
import type { RuleContext } from "./rules/context.js";
import { matchesActivationTriggerPredicate, matchesTriggerEventPredicate } from "./trigger-event-predicate.js";
import { createRuleActionTriggerScope, addTriggerEligibility, recordTriggerEventReference } from "./trigger-scope.js";

/** Freeze monster triggers for either selection. Only a declaration opens set-card responses. */
export function collectAttackSelectionTriggers(
  context: RuleContext,
  stateAtEvent: PlayingGameState,
  points: readonly TimingPoint[],
): TriggerProcessingScope {
  const selections = points.flatMap((point) => point.eventGroups.flatMap((group) =>
    group.events.flatMap((event) => event.type === "attack_declared" || event.type === "attack_target_reselected" ? [{ event,
      reference: { timingPointId: point.timingPointId, eventGroupId: group.eventGroupId,
        eventId: event.eventId } }] : [])));
  if (selections.length !== 1) throw new Error("Attack trigger collection requires one committed selection");
  const { event, reference } = selections[0]!;
  if (event.type === "attack_declared") {
    const attacker = monsterAt(stateAtEvent.players[event.playerId], event.zoneIndex);
    if (attacker === null || attacker === undefined || attacker.position !== "attack" ||
        attacker.instanceId !== event.attacker.instanceId || attacker.zoneVersion !== event.attacker.zoneVersion ||
        attacker.definitionId !== event.attacker.definitionId || attacker.ownerId !== event.attacker.ownerId) {
      throw new Error("Attack declaration must identify the actual public attacking object");
    }
  }
  let scope = recordTriggerEventReference(createRuleActionTriggerScope(
    `${event.type === "attack_declared" ? "attack-declaration" : "attack-reselection"}:${reference.timingPointId}:${reference.eventGroupId}:${reference.eventId}`,
  ), reference);
  for (const controllerId of [0, 1] as const) {
    const player = stateAtEvent.players[controllerId];
    const hand = event.type === "attack_declared" && event.target.type === "player" && controllerId !== event.playerId
      ? player.hand : [];
    for (const source of [...monsterSlots(player), ...hand]) {
      if (source === null || "position" in source && source.position === "face_down_defense") continue;
      const sourceZone = "position" in source ? "monster_zone" : "hand";
      for (const { effect, memberId, origin } of monsterObservers(context.cardsById, source)) {
        if (!isEventTriggerMonsterEffect(effect) || effect.activationLocation !== sourceZone ||
            !matchesTriggerEventPredicate(effect.triggerCondition, event, { sourceCard: source, controllerId })) continue;
        scope = addTriggerEligibility(scope, {
          eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${memberId}`,
          scopeId: scope.scopeId, controllerId, sourceType: "monster_effect", ...origin, sourceZone,
          sourceCard: { instanceId: source.instanceId, zoneVersion: source.zoneVersion,
            definitionId: source.definitionId, ownerId: source.ownerId },
          effectId: effect.effectId, matchedEvents: [reference], mandatory: !effect.optional,
          ...(effect.optional && effect.triggerTiming === "when"
            ? { timingPolicy: "when_optional" as const, continuity: "continuous" as const } : {}),
        });
      }
    }
    if (event.type === "attack_declared" && controllerId !== event.playerId) for (const source of stateAtEvent.players[controllerId].spellTrapZone) {
      if (source === null || source.presentation !== "face_down") continue;
      const definition = context.cardsById.get(source.definitionId);
      if (definition?.cardType !== "trap" || definition.trapType !== "normal") continue;
      const effect = spellTrapCardActivationEffect(definition.effects);
      if (effect === undefined || !("activationEligibility" in effect) ||
          effect.activationEligibility?.type !== "event_response") continue;
      scope = addTriggerEligibility(scope, {
        eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${effect.effectId}`,
        scopeId: scope.scopeId, controllerId, sourceType: "trap_card_activation", sourceZone: "spell_trap_zone",
        sourceCard: { instanceId: source.instanceId, zoneVersion: source.zoneVersion,
          definitionId: source.definitionId, ownerId: source.ownerId },
        effectId: effect.effectId, matchedEvents: [reference], mandatory: false,
        timingPolicy: "when_optional", continuity: "continuous",
      });
    }
  }
  return scope;
}

/** Collect the committed explicit timing after its automatic responsibilities. */
export function collectDamageBattleTimingTriggers(context: RuleContext, state: PlayingGameState,
  points: readonly TimingPoint[]): TriggerProcessingScope {
  const starts = points.flatMap(p => p.eventGroups.flatMap(g => g.events.flatMap(event =>
    event.type === "damage_timing_started" && (event.timing === "start" || event.timing === "before_calculation" || event.timing === "calculation") ? [{ event,
      reference: { timingPointId: p.timingPointId, eventGroupId: g.eventGroupId, eventId: event.eventId } }] : [])));
  if (starts.length !== 1 || starts[0]!.event.timing === "start" && starts[0]!.event.combatants === undefined)
    throw new Error("Battle timing collection requires its committed fact");
  const { event, reference } = starts[0]!;
  let scope = recordTriggerEventReference(createRuleActionTriggerScope(
    `damage-${event.timing}:${reference.timingPointId}:${reference.eventGroupId}:${reference.eventId}`), reference);
  for (const controllerId of [0, 1] as const) {
    const sourceZone = event.timing === "calculation" ? "graveyard" as const : "monster_zone" as const;
    for (const source of sourceZone === "graveyard" ? state.players[controllerId].graveyard : monsterSlots(state.players[controllerId])) {
    if (source === null || "position" in source && source.position === "face_down_defense") continue;
    for (const { effect, memberId, origin } of monsterObservers(context.cardsById, source)) {
      if (!isEventTriggerMonsterEffect(effect) || effect.activationLocation !== sourceZone ||
          (effect.triggerCondition.type !== "self_battle_damage_timing" && effect.triggerCondition.type !== "controller_battle_damage_timing") ||
          !matchesTriggerEventPredicate(effect.triggerCondition, event, { sourceCard: source, controllerId, cardsById: context.cardsById })) continue;
      scope = addTriggerEligibility(scope, {
        eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${memberId}`,
        scopeId: scope.scopeId, controllerId, sourceType: "monster_effect", ...origin, sourceZone,
        sourceCard: { instanceId: source.instanceId, zoneVersion: source.zoneVersion,
          definitionId: source.definitionId, ownerId: source.ownerId }, effectId: effect.effectId,
        matchedEvents: [reference], mandatory: !effect.optional,
        ...(effect.optional ? { timingPolicy: "when_optional" as const, continuity: "continuous" as const } : {}),
      });
    }
  }
  }
  return scope;
}

/** Records one committed monster-effect activation without consulting timeline history. */
export function collectMonsterActivationForOccasionTriggers(
  stateAtEvent: PlayingGameState,
  stateAfterEvent: PlayingGameState,
  cardsById: ReadonlyMap<CardDatabase[number]["id"], CardDatabase[number]>,
  sequenceId: string,
  activationPlayerId: PlayerId,
  eventReference: TimingEventReference,
): PlayingGameState {
  return collectActivationForOccasionTriggers(
    stateAtEvent, stateAfterEvent, cardsById, sequenceId,
    activationPlayerId, "monster_effect_activated", eventReference,
  );
}

export function collectActivationForOccasionTriggers(
  stateAtEvent: PlayingGameState,
  stateAfterEvent: PlayingGameState,
  cardsById: ReadonlyMap<CardDatabase[number]["id"], CardDatabase[number]>,
  sequenceId: string,
  activationPlayerId: PlayerId,
  activationType: "monster_effect_activated" | "spell_activated" | "spell_effect_activated" |
    "trap_activated" | "trap_effect_activated",
  eventReference: TimingEventReference,
): PlayingGameState {
  const scope: TriggerProcessingScope = stateAfterEvent.triggerScope ?? {
    scopeId: `trigger-scope:${sequenceId}`,
    type: "chain_sequence",
    sequenceId,
    eventReferences: [],
    eligibilities: [],
  };
  if (scope.type !== "chain_sequence" || scope.sequenceId !== sequenceId) {
    throw new Error("Trigger processing scope must follow exactly one ChainSequence");
  }
  if (scope.eventReferences.some((reference) => sameReference(reference, eventReference))) {
    return stateAfterEvent;
  }
  const eligibilities = [...scope.eligibilities];
  ([0, 1] as const).forEach((controllerId) => {
    if (controllerId === activationPlayerId) return [];
    monsterSlots(stateAtEvent.players[controllerId]).forEach((source) => {
      if (source === null || source.position === "face_down_defense") return [];
      monsterObservers(cardsById, source).forEach(({ effect, memberId, origin }) => {
        if (!isEventTriggerMonsterEffect(effect) ||
            !matchesActivationTriggerPredicate(effect.triggerCondition, activationType,
              activationPlayerId, controllerId)) return [];
        const eligibilityId = `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${memberId}`;
        const existing = scope.eligibilities.find((entry) => entry.eligibilityId === eligibilityId);
        if (existing !== undefined) {
          const index = eligibilities.findIndex((entry) => entry.eligibilityId === eligibilityId);
          eligibilities[index] = { ...existing,
            matchedEvents: [...existing.matchedEvents, eventReference] };
          return;
        }
        eligibilities.push({
          eligibilityId,
          scopeId: scope.scopeId,
          controllerId,
          sourceType: "monster_effect", ...origin,
          sourceZone: "monster_zone",
          sourceCard: { instanceId: source.instanceId, zoneVersion: source.zoneVersion,
            definitionId: source.definitionId, ownerId: source.ownerId },
          effectId: effect.effectId,
          matchedEvents: [eventReference],
          mandatory: !effect.optional,
        });
      });
    });
    stateAtEvent.players[controllerId].spellTrapZone.forEach((source) => {
      if (source === null || !continuousCardCanObserveOccasionTrigger(
        stateAtEvent, controllerId, source,
      )) return;
      const definition = cardsById.get(source.definitionId);
      const isSpell = definition?.cardType === "spell" && definition.spellType === "continuous";
      const isTrap = definition?.cardType === "trap" && definition.trapType === "continuous";
      if (!isSpell && !isTrap) return;
      definition.effects?.forEach((effect) => {
        if (!("activationKind" in effect) || effect.activationKind !== "effect_activation" ||
            effect.activationType !== "trigger" ||
            !matchesActivationTriggerPredicate(effect.triggerCondition, activationType,
              activationPlayerId, controllerId)) return;
        const eligibilityId = `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${effect.effectId}`;
        const existing = scope.eligibilities.find((entry) => entry.eligibilityId === eligibilityId);
        if (existing !== undefined) {
          const index = eligibilities.findIndex((entry) => entry.eligibilityId === eligibilityId);
          eligibilities[index] = { ...existing,
            matchedEvents: [...existing.matchedEvents, eventReference] };
          return;
        }
        eligibilities.push({
          eligibilityId,
          scopeId: scope.scopeId,
          controllerId,
          sourceType: isSpell ? "spell_effect" : "trap_effect",
          sourceZone: "spell_trap_zone",
          sourceCard: { instanceId: source.instanceId, zoneVersion: source.zoneVersion,
            definitionId: source.definitionId, ownerId: source.ownerId },
          effectId: effect.effectId,
          matchedEvents: [eventReference],
          mandatory: !effect.optional,
        });
      });
    });
  });
  return { ...stateAfterEvent, triggerScope: {
    ...scope,
    eventReferences: [...scope.eventReferences, eventReference],
    eligibilities,
  } };
}

/** Checks the event-time observation gate for a face-up Continuous Spell trigger source. */
export function continuousCardCanObserveOccasionTrigger(
  stateAtEvent: PlayingGameState,
  controllerId: PlayerId,
  sourceCard: CardObjectId,
): boolean {
  return stateAtEvent.players[controllerId].spellTrapZone.some((source) =>
    source !== null && source.instanceId === sourceCard.instanceId &&
    source.zoneVersion === sourceCard.zoneVersion && source.presentation === "face_up" &&
    source.continuousCardActivation === "resolved"
  );
}

function sameReference(left: TimingEventReference, right: TimingEventReference): boolean {
  return left.timingPointId === right.timingPointId &&
    left.eventGroupId === right.eventGroupId && left.eventId === right.eventId;
}

export function commitOpeningOccasionTriggerTiming(
  context: RuleContext,
  state: PlayingGameState,
  drafts: readonly TimingPointDraft[],
  timeline: GameTimeline,
  explicitSourceEvent?: TimingEventReference,
): { readonly state: PlayingGameState; readonly timingPoints: readonly TimingPoint[] } {
  const scope = state.triggerScope;
  const finalDraft = drafts.at(-1);
  if (scope === undefined || finalDraft === undefined) {
    throw new Error("Trigger timing requires a frozen scope and a completed operation");
  }
  const committedBoundary = commitTimingPointDrafts(timeline, drafts).at(-1)!;
  let sourceGroup = finalDraft.eventGroups.length - 1;
  // Attached materials are sent simultaneously with their hosts. Their independent
  // rule cause belongs to the cleanup alone, never to the response window.
  const boundary = finalDraft.eventGroups[sourceGroup]?.events ?? [];
  let sourceEvent = boundary.length - 1;
  while (sourceEvent >= 0) {
    const candidate = boundary[sourceEvent]!;
    if (candidate.type !== "card_moved" || candidate.fromObject.zone !== "xyz_material") break;
    --sourceEvent;
  }
  finalDraft.eventGroups.forEach((group, groupIndex) => group.events.forEach((event, eventIndex) => {
    // A non-Chain draw follows a successful procedure without replacing the summon window.
    if (event.type === "chain_ended" || finalDraft.closedBy === "summon_completed" &&
        boundary[0]?.type === "card_drawn" && event.type === "monster_special_summoned" && eventIndex === 0) {
      sourceGroup = groupIndex;
      sourceEvent = eventIndex;
    }
  }));
  // A battle replacement can occupy its own group after the timing starts.
  // Keep the delayed trigger window tied to that opening, not the detached material.
  if (sourceEvent < 0 && explicitSourceEvent?.timingPointId === committedBoundary.timingPointId) {
    sourceGroup = explicitSourceEvent.eventGroupId;
    sourceEvent = explicitSourceEvent.eventId;
  }
  const event = finalDraft.eventGroups[sourceGroup]?.events[sourceEvent];
  if (event === undefined) throw new Error("Trigger timing requires a boundary source event");
  const layer = "turn_player_mandatory" as const;
  const currentPlayerId = state.activePlayerId;
  const openedDraft = { ...finalDraft, eventGroups: [...finalDraft.eventGroups, createEventGroup([{
    type: "trigger_timing_opened" as const, cause: event.cause, scopeId: scope.scopeId,
    currentPlayerId, layer,
  }])] };
  const timingPoints = commitTimingPointDrafts(timeline, [...drafts.slice(0, -1), openedDraft]);
  // Freeze the threshold before any link can pay costs. Activation and resolution
  // still check the live batch independently.
  const liveEligibilities = decisionTimeTriggerEligibilities(context, state, scope, {
    ...timeline, timingPoints: [...timeline.timingPoints, ...timingPoints],
  }).filter(candidate => {
    if (candidate.sourceType === "spell_card_activation") {
      const spell = context.cardsById.get(candidate.sourceCard.definitionId);
      if (spell?.cardType !== "spell" || !("summonResponse" in spell && spell.summonResponse)) return false;
      const response = spell.summonResponse;
      const opponent = state.players[candidate.controllerId === 0 ? 1 : 0];
      if (response.requireOpponentFaceUpMonster && !monsterSlots(opponent).some(card =>
          card && card.position !== "face_down_defense")) return false;
      const batch = summonBatch(timeline, candidate.matchedEvents[0]!, {
        type: "summon_success", summoningPlayer: "self", maximumAtk: response.maximumAtk,
      }, timingPoints);
      return eligibleSummons(context, state.players, candidate.controllerId, batch).length === 1;
    }
    if (candidate.sourceType !== "trap_card_activation") return true;
    const trap = context.cardsById.get(candidate.sourceCard.definitionId);
    const effect = trap?.cardType === "trap" && spellTrapCardActivationEffect(trap.effects);
    if (!effect || !respondsToSummon(effect) ||
        (effect.activationEligibility.minimumAtk === undefined && effect.activationEligibility.maximumAtk === undefined)) return true;
    const batch = summonBatch(timeline, candidate.matchedEvents[0]!, effect.activationEligibility, timingPoints);
    return eligibleSummons(context, state.players, candidate.controllerId, batch).length > 0;
  });
  return { state: { ...state, priorityPlayerId: currentPlayerId, pendingProgression: null,
    triggerTiming: { status: "collecting", scopeId: scope.scopeId,
      sourceEvent: explicitSourceEvent ?? { timingPointId: committedBoundary.timingPointId,
        eventGroupId: committedBoundary.eventGroups[sourceGroup]!.eventGroupId,
        eventId: committedBoundary.eventGroups[sourceGroup]!.events[sourceEvent]!.eventId },
      layer, currentPlayerId,
      candidates: liveEligibilities,
      remainingCandidateIds: liveEligibilities.filter((candidate) =>
        candidate.mandatory && candidate.controllerId === currentPlayerId
      ).map(({ eligibilityId }) => eligibilityId) } }, timingPoints };
}
