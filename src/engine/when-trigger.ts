import { trapSetTurnEligible } from "./trap-set-turn.js";
import { matchesMonsterFilter } from "./card-filter.js";
import { monsterObservers } from "./rules/monster-acquisition.js";
import { usesSynchroDraw } from "./effects/draw-requirements.js";
import { monsterEffectAllowsActivationLocation } from "../domain/monster-effect-location.js";
import { handMaterialCount } from "./fusion-material-selection.js";
import { nonTunerCount } from "./synchro-material-count.js";
import { isSummonSuccess, respondsToSummon } from "./summon-success.js";
import { cardEventReference } from "./timeline.js";
import { hasGeminiSummonStatus } from "./rules/continuous-influence.js";
import { locateMonsterObject, monsterSlots } from "../domain/monster-zones.js";
import {
  isEventTriggerMonsterEffect, isReceivedDamageCondition, spellTrapCardActivationEffect,
  type CardDatabase,
} from "../domain/card.js";
import type { TriggerEligibility, TriggerProcessingScope } from "../domain/trigger.js";
import { isSameCardObject, type CardObjectId } from "../domain/card-object.js";
import type { TimingEventReference } from "../domain/timing-window.js";
import type { PlayerState, PlayingGameState, PlayerId } from "../domain/state.js";
import type { CardEventReference, DomainEventDraft, GameTimeline, TimingPointDraft } from "../domain/timeline.js";
import { continuousCardCanObserveOccasionTrigger } from "./occasion-trigger.js";
import { bindHistoryChainReference, sameHistoryIdentity } from "./history-binding.js";
import { isSentToGraveyard, matchesTriggerEventPredicate } from "./trigger-event-predicate.js";
import {
  addTriggerEligibility,
  breakOptionalWhenContinuity,
  createRuleActionTriggerScope,
  recordTriggerEventReference,
} from "./trigger-scope.js";

function addOccurrence(scope: TriggerProcessingScope, entry: TriggerEligibility): TriggerProcessingScope {
  const existing = scope.eligibilities.find(candidate => candidate.eligibilityId === entry.eligibilityId);
  if (!existing) return addTriggerEligibility(scope, entry);
  const reference = entry.matchedEvents[0]!;
  return { ...recordTriggerEventReference(scope, reference), eligibilities: scope.eligibilities.map(candidate =>
    candidate === existing ? { ...candidate, matchedEvents: [...candidate.matchedEvents, reference],
      ...(entry.destroyedMonsters && { destroyedMonsters: [...candidate.destroyedMonsters ?? [], ...entry.destroyedMonsters] }) } : candidate) };
}

export function collectNonEffectDestruction(
  cardsById: ReadonlyMap<number, CardDatabase[number]>, player: PlayerState,
  scope: TriggerProcessingScope, destroyed: TriggerEligibility["sourceCard"], reference: TimingEventReference,
) {
  for (const source of player.hand) {
    const definition = cardsById.get(source.definitionId);
    if (definition?.cardType !== "monster") continue;
    for (const effect of definition.effects ?? []) {
      if (!isEventTriggerMonsterEffect(effect) || effect.triggerCondition.type !== "own_non_effect_monster_destroyed") continue;
      const eligibilityId = `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${effect.effectId}`;
      scope = addOccurrence(scope, { eligibilityId, scopeId: scope.scopeId, controllerId: player.id,
        sourceType: "monster_effect", sourceZone: "hand", sourceCard: cardEventReference(source),
        effectId: effect.effectId, mandatory: false, matchedEvents: [reference], timingPolicy: "occasion",
        destroyedMonsters: [destroyed] });
    }
  }
  return scope;
}

export function collectReceivedDamage(
  cardsById: ReadonlyMap<number, CardDatabase[number]>, player: PlayerState,
  scope: TriggerProcessingScope, event: Extract<DomainEventDraft, { type: "damage_inflicted" }>,
  reference: TimingEventReference,
) {
  const controllerId = event.playerId;
  if (player.id !== controllerId) return scope;
  const occupied = monsterSlots(player).some(Boolean) || player.spellTrapZone.some(Boolean) || player.fieldZone;
  for (const sourceCard of player.hand) {
    const definition = cardsById.get(sourceCard.definitionId);
    if (definition?.cardType !== "monster") continue;
    for (const effect of definition.effects ?? []) {
      if (!isEventTriggerMonsterEffect(effect) || !isReceivedDamageCondition(effect.triggerCondition) ||
          (effect.triggerCondition.type === "opponent_damage_on_empty_field" && occupied) ||
          !matchesTriggerEventPredicate(effect.triggerCondition, event, { sourceCard, controllerId })) continue;
      scope = addOccurrence(scope, {
        eligibilityId: `${scope.scopeId}:${sourceCard.instanceId}:${sourceCard.zoneVersion}:${effect.effectId}:${reference.timingPointId}`,
        scopeId: scope.scopeId, controllerId, sourceType: "monster_effect", sourceZone: "hand",
        sourceCard, effectId: effect.effectId, matchedEvents: [reference], mandatory: false,
        timingPolicy: "when_optional", continuity: "continuous",
      });
    }
  }
  return scope;
}

function collectContinuousObservers(
  cardsById: ReadonlyMap<CardDatabase[number]["id"], CardDatabase[number]>,
  stateAtEvent: PlayingGameState,
  scope: TriggerProcessingScope,
  event: DomainEventDraft,
  reference: TimingEventReference,
): TriggerProcessingScope {
  for (const controllerId of [0, 1] as const) {
    for (const source of stateAtEvent.players[controllerId].spellTrapZone) {
      if (!source || !continuousCardCanObserveOccasionTrigger(stateAtEvent, controllerId, source)) continue;
      const definition = cardsById.get(source.definitionId);
      if (!(definition?.cardType === "trap" && definition.trapType === "continuous") &&
          !(definition?.cardType === "spell" && definition.spellType === "continuous")) continue;
      for (const effect of definition.effects ?? []) {
        if (!("triggerCondition" in effect) || effect.triggerTiming !== "occasion" ||
            !matchesTriggerEventPredicate(effect.triggerCondition, event, { sourceCard: source, controllerId, cardsById })) continue;
        const eligibilityId = `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${effect.effectId}`;
        scope = addOccurrence(scope, {
          eligibilityId, scopeId: scope.scopeId, controllerId,
          sourceType: definition.cardType === "trap" ? "trap_effect" : "spell_effect",
          sourceZone: "spell_trap_zone", sourceCard: { instanceId: source.instanceId,
            zoneVersion: source.zoneVersion, definitionId: source.definitionId, ownerId: source.ownerId },
          effectId: effect.effectId, matchedEvents: [reference], mandatory: !effect.optional,
          timingPolicy: "occasion",
        });
      }
    }
  }
  return scope;
}

export function collectRuleActionWhenTriggers(
  cardsById: ReadonlyMap<CardDatabase[number]["id"], CardDatabase[number]>,
  actionId: string,
  drafts: readonly TimingPointDraft[],
  timeline: GameTimeline,
  stateAtEvent?: PlayingGameState,
): TriggerProcessingScope | undefined {
  return collectWhenTriggers(
    cardsById, createRuleActionTriggerScope(actionId), drafts, timeline, [], stateAtEvent,
  );
}

export function collectChainWhenTriggers(
  cardsById: ReadonlyMap<CardDatabase[number]["id"], CardDatabase[number]>,
  sequenceId: string,
  existingScope: TriggerProcessingScope | undefined,
  drafts: readonly TimingPointDraft[],
  timeline: GameTimeline,
  earlierSegments: readonly TimingPointDraft[] = [],
  stateAtEvent?: PlayingGameState,
  opponentAtDamage?: PlayerState,
): TriggerProcessingScope | undefined {
  if (existingScope !== undefined &&
      (existingScope.type !== "chain_sequence" || existingScope.sequenceId !== sequenceId)) {
    throw new Error("Chain trigger collection cannot cross processing scopes");
  }
  const scope: TriggerProcessingScope = existingScope ?? {
    scopeId: `trigger-scope:${sequenceId}`,
    type: "chain_sequence",
    sequenceId,
    eventReferences: [],
    eligibilities: [],
  };
  return collectWhenTriggers(cardsById, scope, drafts, timeline, earlierSegments, stateAtEvent, opponentAtDamage);
}

function collectGraveyardBatch(
  cardsById: ReadonlyMap<number, CardDatabase[number]>, scope: TriggerProcessingScope,
  sources: Iterable<CardEventReference>, events: readonly DomainEventDraft[], timingPointId: number, eventGroupId: number,
): TriggerProcessingScope {
  const sent = events.flatMap((event, eventId) => event.type === "card_moved" && isSentToGraveyard(event) &&
    cardsById.get(event.card.definitionId)?.cardType === "monster" ? [eventId] : []);
  if (!sent.length) return scope;
  for (const source of sources) {
    const definition = cardsById.get(source.definitionId);
    if (definition?.cardType !== "monster") continue;
    for (const effect of definition.effects ?? []) {
      if (!isEventTriggerMonsterEffect(effect) || effect.triggerCondition.type !== "monsters_sent_to_graveyard_together" ||
          sent.length < effect.triggerCondition.minimum) continue;
      scope = addOccurrence(scope, {
        eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${effect.effectId}`,
        scopeId: scope.scopeId, controllerId: source.ownerId, sourceType: "monster_effect",
        sourceZone: "graveyard", sourceCard: source, effectId: effect.effectId, mandatory: false,
        matchedEvents: [{ timingPointId, eventGroupId, eventId: sent[0]! }], timingPolicy: "occasion",
      });
    }
  }
  return scope;
}

export function collectWhenTriggers(
  cardsById: ReadonlyMap<CardDatabase[number]["id"], CardDatabase[number]>,
  initialScope: TriggerProcessingScope,
  drafts: readonly TimingPointDraft[],
  timeline: GameTimeline,
  earlierSegments: readonly TimingPointDraft[] = [],
  stateAtEvent?: PlayingGameState,
  opponentAtDamage?: PlayerState,
): TriggerProcessingScope | undefined {
  let scope = initialScope;
  const firstTimingPointId = (timeline.timingPoints.at(-1)?.timingPointId ?? -1) + 1;
  // Only rule cleanup carries negatedCardActivation. Keep the resolution's
  // negations across trigger collection boundaries without collecting twice.
  const negations = earlierSegments.flatMap(p => p.eventGroups.flatMap(g => g.events))
    .filter(e => e.type === "chain_activation_negated");
  // Resolution supplies the pre-link state, while costs can supply the post-payment state.
  // Track zone versions through earlier groups and always exclude this group's arrivals.
  let graveyard: Map<string, CardEventReference> | undefined;
  function applyMoves(events: readonly DomainEventDraft[]) {
    for (const event of events) {
      if (!graveyard || event.type !== "card_moved") continue;
      if (event.fromObject.zone === "graveyard") graveyard.delete(event.card.instanceId);
      if (event.toObject.zone === "graveyard") graveyard.set(event.card.instanceId, {
        ...event.toObject.objectId, definitionId: event.card.definitionId, ownerId: event.card.ownerId,
      });
    }
  }
  drafts.forEach((point, pointOffset) => point.eventGroups.forEach((group, eventGroupId) => {
    if (stateAtEvent && group.events.some(isSentToGraveyard)) {
      if (!graveyard) {
        graveyard = new Map(Object.values(stateAtEvent.players).flatMap(player =>
          player.graveyard.map(card => [card.instanceId, cardEventReference(card)] as const)));
        for (const prior of [...earlierSegments, ...drafts.slice(0, pointOffset)])
          for (const previous of prior.eventGroups) applyMoves(previous.events);
        for (const previous of point.eventGroups.slice(0, eventGroupId)) applyMoves(previous.events);
      }
      for (const event of group.events)
        if (event.type === "card_moved" && event.toObject.zone === "graveyard") graveyard.delete(event.card.instanceId);
      scope = collectGraveyardBatch(cardsById, scope, graveyard.values(), group.events,
        firstTimingPointId + earlierSegments.length + pointOffset, eventGroupId);
    }
    if (graveyard) applyMoves(group.events);
    group.events.forEach((event, eventId) => {
      if (eventGroupId === 0 && eventId === 0 && pointOffset > 0 &&
          drafts[pointOffset - 1]?.closedBy !== "effect_resolution_segment_completed") negations.length = 0;
      if (event.type === "chain_activation_negated") negations.push(event);
      if (eventGroupId === 0 && eventId === 0 &&
          (drafts[pointOffset - 1]?.closedBy === "synchro_materials_completed" ||
           drafts[pointOffset - 1]?.closedBy === "xyz_materials_completed"))
        scope = breakOptionalWhenContinuity(scope);
      if (stateAtEvent && (event.type === "card_destroyed" ||
          event.type === "card_moved" && (event.fromObject.zone === "monster_zone" || event.fromPendulumZone) ||
          event.type === "counters_placed" || event.type === "counters_removed")) {
        const reference = { timingPointId: firstTimingPointId + earlierSegments.length + pointOffset,
          eventGroupId, eventId };
        scope = collectContinuousObservers(cardsById, stateAtEvent, scope, event, reference);
      }
      if (stateAtEvent && event.type === "card_moved" && event.method === "destroy" &&
          event.movementCause === "effect_resolution" && event.fromObject.zone === "monster_zone") {
        const host = locateMonsterObject(stateAtEvent.players, event.fromObject.objectId);
        if (host && host.monster.position !== "face_down_defense" &&
            "source" in event.cause && event.cause.source === "effect_resolution" &&
            event.cause.activatingPlayerId !== host.playerId) {
          for (const sourceZone of ["hand", "graveyard"] as const) {
            // Only the hand trigger binds the destroyed monster in its controller's Graveyard.
            if (sourceZone === "hand" &&
                (event.toObject.zone !== "graveyard" || event.toObject.playerId !== host.playerId)) continue;
            for (const source of stateAtEvent.players[host.playerId][sourceZone]) {
              const definition = cardsById.get(source.definitionId);
              if (definition?.cardType !== "monster") continue;
              for (const effect of definition.effects ?? []) {
                if (!isEventTriggerMonsterEffect(effect) ||
                    (effect.triggerCondition.type !== "own_face_up_monster_destroyed_to_graveyard_by_opponent_effect" &&
                     effect.triggerCondition.type !== "own_face_up_monster_destroyed_by_opponent_effect") ||
                    effect.activationLocation !== sourceZone ||
                    !matchesMonsterFilter({ cardsById }, host.playerId, effect.triggerCondition.filter,
                      { ...host, card: host.monster }, stateAtEvent)) continue;
                scope = addOccurrence(scope, {
                  eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${effect.effectId}`,
                  scopeId: scope.scopeId, controllerId: host.playerId, sourceType: "monster_effect", sourceZone,
                  sourceCard: cardEventReference(source), effectId: effect.effectId, mandatory: false, timingPolicy: "occasion",
                  matchedEvents: [{ timingPointId: firstTimingPointId + earlierSegments.length + pointOffset, eventGroupId, eventId }],
                  ...(sourceZone === "hand" && { destroyedMonster: {
                    card: { ...event.card, ...event.toObject.objectId }, position: host.monster.position,
                  } }),
                });
              }
            }
          }
        }
        if (event.toObject.zone === "graveyard" && host && host.monster.position !== "face_down_defense" &&
            matchesMonsterFilter({ cardsById }, host.playerId,
            { anyOf: [{ allOf: [{ type: "monster_trait", trait: "effect", negated: true }] }] },
            { ...host, card: host.monster }, stateAtEvent))
          scope = collectNonEffectDestruction(cardsById, stateAtEvent.players[host.playerId], scope,
            { ...event.card, ...event.toObject.objectId }, { timingPointId: firstTimingPointId + earlierSegments.length + pointOffset,
              eventGroupId, eventId });
      }
      if (stateAtEvent && event.type === "card_destroyed" && event.reason === "effect") {
        const controllerId = event.location.playerId;
        for (const source of stateAtEvent.players[controllerId].hand) {
          const definition = cardsById.get(source.definitionId);
          if (definition?.cardType !== "monster") continue;
          for (const effect of definition.effects ?? []) {
            if (!isEventTriggerMonsterEffect(effect) ||
                effect.triggerCondition.type !== "own_face_up_monster_card_destroyed_by_effect" ||
                !matchesTriggerEventPredicate(effect.triggerCondition, event, { sourceCard: source, controllerId, cardsById })) continue;
            scope = addOccurrence(scope, {
              eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${effect.effectId}`,
              scopeId: scope.scopeId, controllerId, sourceType: "monster_effect", sourceZone: "hand",
              sourceCard: cardEventReference(source), effectId: effect.effectId, mandatory: false,
              matchedEvents: [{ timingPointId: firstTimingPointId + earlierSegments.length + pointOffset, eventGroupId, eventId }],
              timingPolicy: "occasion",
            });
          }
        }
      }
      if (opponentAtDamage && event.type === "damage_inflicted" && event.damageType === "effect")
        scope = collectReceivedDamage(cardsById, opponentAtDamage, scope, event, {
          timingPointId: firstTimingPointId + earlierSegments.length + pointOffset, eventGroupId, eventId,
        });
      if (stateAtEvent && event.type === "monster_special_summoned") {
        const timingPointId = firstTimingPointId + earlierSegments.length + pointOffset;
        for (const controllerId of [0, 1] as const) {
          const observesRevival = event.sourceZone === "graveyard" && event.sourcePlayerId === controllerId;
          if (!observesRevival && controllerId === event.playerId) continue;
          for (const sourceZone of ["hand", "graveyard"] as const) {
            if (sourceZone === "graveyard" && controllerId === event.playerId) continue;
            for (const source of stateAtEvent.players[controllerId][sourceZone]) {
              const definition = cardsById.get(source.definitionId);
              if (definition?.cardType !== "monster") continue;
              for (const effect of definition.effects ?? []) {
                if (!isEventTriggerMonsterEffect(effect) ||
                    (effect.triggerCondition.type !== "special_summoned_from_own_graveyard" &&
                     effect.triggerCondition.type !== "opponent_special_summoned") ||
                    !monsterEffectAllowsActivationLocation(effect, sourceZone) ||
                    !matchesTriggerEventPredicate(effect.triggerCondition, event, { sourceCard: source, controllerId })) continue;
                // All matching members of a simultaneous batch share one opportunity per source object.
                scope = addTriggerEligibility(scope, {
                  eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${effect.effectId}:${timingPointId}:${eventGroupId}`,
                  scopeId: scope.scopeId, controllerId, sourceType: "monster_effect", sourceZone,
                  sourceCard: cardEventReference(source), effectId: effect.effectId, mandatory: false,
                  matchedEvents: [{ timingPointId, eventGroupId, eventId }], timingPolicy: "when_optional", continuity: "continuous",
                });
              }
            }
          }
        }
      }
      if (stateAtEvent && event.type === "monster_special_summoned" && event.summonMethod === "synchro_summon") {
        for (const controllerId of [0, 1] as const) {
          for (const source of monsterSlots(stateAtEvent.players[controllerId])) {
            if (!source || source.position === "face_down_defense") continue;
            for (const { effect, memberId, origin } of monsterObservers(cardsById, source)) {
              if (!isEventTriggerMonsterEffect(effect) || effect.triggerCondition.type !== "other_synchro_summoned" ||
                  !matchesTriggerEventPredicate(effect.triggerCondition, event, { sourceCard: source, controllerId })) continue;
              scope = addTriggerEligibility(scope, {
                eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${memberId}`,
                scopeId: scope.scopeId, controllerId, sourceType: "monster_effect", ...origin, sourceZone: "monster_zone",
                sourceCard: cardEventReference(source), effectId: effect.effectId, mandatory: !effect.optional,
                matchedEvents: [{ timingPointId: firstTimingPointId + earlierSegments.length + pointOffset, eventGroupId, eventId }],
                timingPolicy: "occasion",
              });
            }
          }
        }
      }
      const sentToGrave = event.type === "card_moved" && isSentToGraveyard(event);
      const banished = event.type === "card_moved" && event.toObject.zone === "banished";
      const summoned = event.type === "monster_normal_summoned" || event.type === "monster_special_summoned";
      const drawn = event.type === "card_drawn";
      const enteredHand = event.type === "card_moved" && event.toObject.zone === "hand";
      const flipped = event.type === "battle_position_changed" && event.reason !== "battle_flip" &&
        event.from === "face_down_defense" && event.to !== "face_down_defense";
      if (!sentToGrave && !banished && !summoned && !drawn && !enteredHand && !flipped && event.type !== "monster_set") return;
      // The completed summon follows tribute payments, but is itself the last fact.
      if (event.type === "monster_normal_summoned" || event.type === "monster_set") scope = breakOptionalWhenContinuity(scope);
      if (event.type === "monster_normal_summoned" && stateAtEvent) {
        const controllerId = event.playerId;
        for (const source of stateAtEvent.players[controllerId].spellTrapZone) {
          if (!source || !continuousCardCanObserveOccasionTrigger(stateAtEvent, controllerId, source)) continue;
          const spell = cardsById.get(source.definitionId);
          if (spell?.cardType !== "spell" || spell.spellType !== "continuous") continue;
          for (const effect of spell.effects) {
            if (!("triggerCondition" in effect) || effect.triggerCondition.type !== "own_normal_summon" ||
                !matchesTriggerEventPredicate(effect.triggerCondition, event, { sourceCard: source, controllerId, cardsById })) continue;
            scope = addTriggerEligibility(scope, {
              scopeId: scope.scopeId, eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${effect.effectId}`,
              controllerId, sourceType: "spell_effect", sourceZone: "spell_trap_zone", sourceCard: cardEventReference(source),
              effectId: effect.effectId, mandatory: false,
              ...(effect.triggerTiming === "occasion" ? { timingPolicy: "occasion" as const }
                : { timingPolicy: "when_optional" as const, continuity: "continuous" as const }),
              summonedMonster: event.card, matchedEvents: [{
                timingPointId: firstTimingPointId + earlierSegments.length + pointOffset, eventGroupId, eventId,
              }],
            });
          }
        }
      }
      // The first success identifies the whole group, including at resolution.
      if (stateAtEvent && isSummonSuccess(event) && group.events.findIndex(isSummonSuccess) === eventId) {
        const timingPointId = firstTimingPointId + earlierSegments.length + pointOffset;
        for (const controllerId of [0, 1] as const) {
          if (event.type === "monster_special_summoned") {
            if (event.playerId === controllerId && group.events.filter(isSummonSuccess).length === 1) {
              for (const sourceZone of ["hand", "spell_trap_zone"] as const) {
                const player = stateAtEvent.players[controllerId];
                if (sourceZone === "hand" && controllerId !== stateAtEvent.activePlayerId) continue;
                for (const source of sourceZone === "hand" ? player.hand : player.spellTrapZone) {
                  if (!source || ("presentation" in source && (source.presentation !== "face_down" ||
                      source.setAtTurnNumber === undefined || source.setAtTurnNumber >= stateAtEvent.turnNumber))) continue;
                  const spell = cardsById.get(source.definitionId);
                  if (spell?.cardType !== "spell" || !("summonResponse" in spell && spell.summonResponse)) continue;
                  for (const effect of spell.effects) {
                    if (!("activationKind" in effect) || effect.activationKind !== "card_activation") continue;
                    scope = addTriggerEligibility(scope, {
                      eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${effect.effectId}:${timingPointId}`,
                      scopeId: scope.scopeId, controllerId, sourceType: "spell_card_activation", sourceZone,
                      sourceCard: cardEventReference(source), effectId: effect.effectId, mandatory: false,
                      matchedEvents: [{ timingPointId, eventGroupId, eventId }],
                      timingPolicy: "when_optional", continuity: "continuous",
                    });
                  }
                }
              }
            }
            for (const source of stateAtEvent.players[controllerId].spellTrapZone) {
              if (source?.presentation !== "face_up") continue;
              const definition = cardsById.get(source.definitionId);
              const effects = source.pendulumZone === "resolved" && definition?.cardType === "monster"
                ? definition.pendulumEffects : source.continuousCardActivation === "resolved" &&
                  definition?.cardType === "spell" && definition.spellType === "continuous" ? definition.effects : undefined;
              for (const effect of effects ?? []) {
                if (!("triggerCondition" in effect) || effect.triggerCondition.type !== "pendulum_summoned" ||
                    !matchesTriggerEventPredicate(effect.triggerCondition, event, { sourceCard: source, controllerId })) continue;
                scope = addTriggerEligibility(scope, {
                  eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${effect.effectId}`,
                  scopeId: scope.scopeId, controllerId, sourceType: "spell_effect", sourceZone: "spell_trap_zone",
                  sourceCard: cardEventReference(source), effectId: effect.effectId, mandatory: !effect.optional,
                  matchedEvents: [{ timingPointId, eventGroupId, eventId }], timingPolicy: "occasion",
                });
              }
            }
          }
          if ("playerId" in event && event.playerId !== controllerId) {
            for (const source of monsterSlots(stateAtEvent.players[controllerId])) {
              if (!source || source.position === "face_down_defense") continue;
              for (const { effect, memberId, origin } of monsterObservers(cardsById, source)) {
                if (!isEventTriggerMonsterEffect(effect) ||
                    (effect.triggerCondition.type !== "opponent_normal_or_special_summoned" &&
                     effect.triggerCondition.type !== "opponent_flip_summoned") ||
                    !matchesTriggerEventPredicate(effect.triggerCondition, event, { sourceCard: source, controllerId })) continue;
                scope = addTriggerEligibility(scope, {
                  eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${memberId}:${timingPointId}:${eventGroupId}`,
                  scopeId: scope.scopeId, controllerId, sourceType: "monster_effect", ...origin, sourceZone: "monster_zone",
                  sourceCard: cardEventReference(source), effectId: effect.effectId, mandatory: !effect.optional,
                  matchedEvents: [{ timingPointId, eventGroupId, eventId }],
                  ...(effect.optional ? { timingPolicy: "when_optional", continuity: "continuous" } as const
                    : { timingPolicy: "occasion" } as const),
                });
              }
            }
          }
          for (const source of stateAtEvent.players[controllerId].spellTrapZone) {
            if (!source || source.presentation !== "face_down") continue;
            const trap = cardsById.get(source.definitionId);
            if (trap?.cardType !== "trap" || trap.trapType !== "normal" ||
                !trapSetTurnEligible(trap, source.setAtTurnNumber, stateAtEvent.turnNumber)) continue;
            const effect = spellTrapCardActivationEffect(trap.effects);
            if (!effect || !respondsToSummon(effect)) continue;
            const { instanceId, definitionId, ownerId, zoneVersion } = source;
            scope = addTriggerEligibility(scope, {
              eligibilityId: `${scope.scopeId}:${instanceId}:${zoneVersion}:${effect.effectId}:${timingPointId}`,
              scopeId: scope.scopeId, controllerId, sourceType: "trap_card_activation", sourceZone: "spell_trap_zone",
              sourceCard: { instanceId, definitionId, ownerId, zoneVersion }, effectId: effect.effectId,
              matchedEvents: [{ timingPointId, eventGroupId, eventId }], mandatory: false,
              timingPolicy: "when_optional", continuity: "continuous",
            });
          }
        }
      }
      const definition = cardsById.get(event.card.definitionId);
      const negatedCardActivation = event.type === "card_moved" && negations.some(fact => {
        if (!sameHistoryIdentity(fact.cause, event.cause)) return false;
        const target = bindHistoryChainReference(timeline, fact.target).event;
        return (target.type === "trap_activated" || target.type === "spell_activated") &&
          isSameCardObject(target.card, event.fromObject.objectId);
      });
      if (((sentToGrave || banished) && definition?.cardType === "trap" && (definition.trapType === "normal" || definition.trapType === "continuous")) ||
          (sentToGrave && definition?.cardType === "spell")) {
        const isSpell = definition.cardType === "spell";
        const controllerId = isSpell ? event.card.ownerId : event.fromObject.playerId;
        definition.effects.forEach((effect) => {
          if (!("activationKind" in effect) || effect.activationKind !== "effect_activation" ||
              effect.activationType !== "trigger" ||
              !("activationLocation" in effect) ||
              effect.activationLocation !== (sentToGrave ? "graveyard" : "banished") ||
              !matchesTriggerEventPredicate(effect.triggerCondition, event, {
                sourceCard: event.fromObject.objectId,
                controllerId, groupEvents: group.events, negatedCardActivation,
              })) return;
          const reference = { timingPointId: firstTimingPointId + earlierSegments.length + pointOffset,
            eventGroupId, eventId };
          scope = addTriggerEligibility(scope, {
            eligibilityId: `${scope.scopeId}:${event.fromObject.objectId.instanceId}:${event.fromObject.objectId.zoneVersion}:${effect.effectId}`,
            scopeId: scope.scopeId,
            controllerId,
            sourceType: isSpell ? "spell_effect" : "trap_effect",
            sourceZone: sentToGrave ? "graveyard" : "banished",
            sourceCard: { ...event.toObject.objectId, definitionId: event.card.definitionId,
              ownerId: event.card.ownerId },
            effectId: effect.effectId,
            matchedEvents: [reference],
            mandatory: !effect.optional,
            timingPolicy: "occasion",
          });
        });
        return;
      }
      if (definition?.cardType !== "monster" || !definition.monsterTraits.includes("effect")) return;
      const collect = (effect: NonNullable<typeof definition.effects>[number], sourceBefore: CardObjectId,
        sourceAfter: CardObjectId, controllerId: PlayerId, sourceZone: "graveyard" | "banished" | "monster_zone" | "hand",
        triggerEvent: DomainEventDraft) => {
        if (!isEventTriggerMonsterEffect(effect) || effect.activationLocation !== sourceZone ||
            !matchesTriggerEventPredicate(effect.triggerCondition, triggerEvent, {
              sourceCard: sourceBefore, controllerId, timeline, cardsById, pendingPoints: [drafts, earlierSegments],
              point, negatedCardActivation, pointOpening: point.eventGroups[0]?.events[0],
            })) return;
        const reference = { timingPointId: firstTimingPointId + earlierSegments.length + pointOffset,
          eventGroupId, eventId };
        if ("afterGeminiSummon" in effect && effect.afterGeminiSummon) {
          const host = stateAtEvent && locateMonsterObject(stateAtEvent.players, sourceAfter);
          if (!stateAtEvent || !host || !hasGeminiSummonStatus({ cardsById }, stateAtEvent, host.monster)) return;
        }
        const eligibilityId = `${scope.scopeId}:${sourceBefore.instanceId}:${sourceBefore.zoneVersion}:${effect.effectId}`;
        const add = effect.triggerCondition.type === "self_flipped" ? addOccurrence : addTriggerEligibility;
        scope = add(scope, {
          eligibilityId,
          scopeId: scope.scopeId, controllerId, sourceType: "monster_effect", sourceZone,
          sourceCard: { instanceId: sourceAfter.instanceId, zoneVersion: sourceAfter.zoneVersion,
            definitionId: event.card.definitionId, ownerId: event.card.ownerId },
          effectId: effect.effectId, matchedEvents: [reference], mandatory: !effect.optional,
          ...(effect.activation.some(a => a.selection.target.limitBy === "fusion_hand_material_count") ? {
            fusionHandMaterialCount: handMaterialCount(sourceAfter, drafts, earlierSegments, timeline.timingPoints),
          } : {}),
          ...(effect.activation.some(a => a.selection.target.limitBy === "synchro_non_tuner_count") || usesSynchroDraw(effect) ? {
            synchroNonTunerCount: nonTunerCount(sourceAfter, drafts, earlierSegments, timeline.timingPoints),
          } : {}),
          timingPolicy: effect.optional && effect.triggerTiming === "when" ? "when_optional" : "occasion",
          ...(effect.optional && effect.triggerTiming === "when" ? { continuity: "continuous" as const } : {}),
        });
      };
      (definition.effects ?? []).forEach((effect) => {
        if (!isEventTriggerMonsterEffect(effect)) return;
        if (sentToGrave || banished) {
          collect(effect, event.fromObject.objectId, event.toObject.objectId,
            event.toObject.playerId, sentToGrave ? "graveyard" : "banished", event);
        } else if (enteredHand) {
          collect(effect, event.toObject.objectId, event.toObject.objectId, event.toObject.playerId, "hand", event);
        } else if (drawn) {
          collect(effect, event.card, event.card, event.playerId, "hand", event);
        } else if (summoned || flipped) {
          collect(effect, event.card, event.card, event.playerId, "monster_zone", event);
        }
      });
    });
  }));
  return scope;
}
