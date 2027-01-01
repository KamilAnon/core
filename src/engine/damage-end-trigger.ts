import { collectNonEffectDestruction } from "./when-trigger.js";
import { monsterObservers } from "./rules/monster-acquisition.js";
import { monsterSlots } from "../domain/monster-zones.js";
import { monsterEffectAllowsActivationLocation } from "../domain/monster-effect-location.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../domain/card-object.js";
import { isEventTriggerMonsterEffect } from "../domain/card.js";
import type { PlayingGameState } from "../domain/state.js";
import type { GameTimeline } from "../domain/timeline.js";
import type { TimingEventReference } from "../domain/timing-window.js";
import type { TriggerProcessingScope } from "../domain/trigger.js";
import { historyEventAt, sameHistoryIdentity as same } from "./history-binding.js";
import { addTriggerEligibility, recordTriggerEventReference } from "./trigger-scope.js";
import type { RuleContext } from "./rules/context.js";

/** Actual calculation and battle destruction are separate, committed evidence. */
export function battleEndSources(timeline: GameTimeline, opening: TimingEventReference) {
  const end = historyEventAt(timeline, opening);
  if (end.type !== "damage_timing_started" || end.timing !== "end") throw new Error("Battle end requires its actual end opening");
  const entries = timeline.timingPoints.flatMap(p => p.eventGroups.flatMap(g => g.events.map(event => ({ event, group: g,
    reference: { timingPointId: p.timingPointId, eventGroupId: g.eventGroupId, eventId: event.eventId } }))));
  const endIndex = entries.findIndex(e => same(e.reference, opening));
  const calculated = entries.slice(0, endIndex).find(({ event }) => event.type === "battle_damage_calculated" && same(event.declaration, end.declaration));
  if (calculated?.event.type !== "battle_damage_calculated" || !calculated.event.result.combatants) return [];
  const { attacker, target } = calculated.event.result.combatants;
  const aftermath = entries.slice(endIndex + 1);
  const battleMovement = (participant: typeof attacker) => aftermath.find(({ event }) => event.type === "card_moved" &&
      event.method === "destroy" && event.movementCause === "battle" && event.fromObject.zone === "monster_zone" &&
      (event.toObject.zone === "graveyard" || event.toObject.zone === "banished" && event.toObject.presentation === "face_up") &&
      event.toObject.playerId === participant.card.ownerId &&
      isSameCardObject(event.fromObject.objectId, participant.card) &&
      "source" in event.cause && event.cause.source === "battle" && same(event.cause.declaration, end.declaration));
  const participants = [attacker, ...(target.type === "monster" ? [target] : [])].map(combatant => {
    const opponent = target.type === "monster" ? (combatant === attacker ? target : attacker) : undefined;
    const destroyedOpponent = opponent !== undefined && aftermath.some(({ event }) =>
      event.type === "card_destroyed" && event.reason === "battle" &&
      isSameCardObject(event.card, opponent.card) && "source" in event.cause &&
      event.cause.source === "battle" && same(event.cause.declaration, end.declaration));
    const moved = battleMovement(combatant);
    const destination = moved?.event.type === "card_moved" ? moved.event.toObject : undefined;
    const opponentMove = destroyedOpponent ? battleMovement(opponent)?.event : undefined;
    const opponentSentToGraveyard = opponentMove?.type === "card_moved" && opponentMove.toObject.zone === "graveyard";
    return { combatant, opponent: opponent && { card: opponent.card, playerId: opponent.controllerId,
        zone: "monster_zone" as const, zoneIndex: opponent.zoneIndex },
      isAttacker: combatant === attacker, destroyedOpponent, opponentSentToGraveyard, calculated: calculated.reference, opening,
      sourceCard: destination ? { ...combatant.card, ...destination.objectId } : combatant.card,
      controllerId: destination?.playerId ?? combatant.controllerId,
      sourceZone: destination?.zone === "banished" ? "banished" as const : destination ? "graveyard" as const : "monster_zone" as const,
      movement: moved?.reference };
  });
  // A self-equip move and its relation share a group. Freeze the host by object,
  // keeping the equipment's own controller and occurrence for the activation.
  const equipment = entries.slice(0, entries.indexOf(calculated)).flatMap(({ event, group }) => {
    if (event.type !== "equip_changed" || event.outcome !== "equipped" || event.sourceEffectId === undefined) return [];
    const host = participants.find(s => s.opponentSentToGraveyard && isSameCardObject(s.combatant.card, event.monster));
    if (!host) return [];
    const move = group.events.find(e => e.type === "card_moved" && isSameCardObject(e.toObject.objectId, event.source));
    if (move?.type !== "card_moved" || move.toObject.zone !== "spell_trap_zone") return [];
    return [{ ...host, controllerId: move.toObject.playerId, sourceZone: "spell_trap_zone" as const,
      sourceCard: { ...move.card, ...event.source }, sourceEffectId: event.sourceEffectId, movement: undefined }];
  });
  return [...participants, ...equipment];
}
type BattleEffect = { readonly activationType?: string; readonly triggerCondition?: { readonly type: string; readonly fieldId?: string | undefined } };
function matchesOutcome(effect: BattleEffect, source: ReturnType<typeof battleEndSources>[number]) {
  const condition = effect.triggerCondition;
  if (source.sourceZone === "spell_trap_zone")
    return condition?.type === "equipped_monster_destroyed_opponent_to_graveyard" &&
      "equippedByEffectId" in effect && effect.equippedByEffectId === source.sourceEffectId;
  if (condition?.type !== "self_battled_damage_step_end") return false;
  if ("attackerOnly" in condition && condition.attackerOnly && !source.isAttacker) return false;
  if (!("destroyedOpponent" in condition) || condition.destroyedOpponent === undefined) return true;
  return condition.destroyedOpponent === "to_graveyard" ? source.opponentSentToGraveyard : source.destroyedOpponent;
}

function observedDestruction(context: Pick<RuleContext, "cardsById">,
  sources: ReturnType<typeof battleEndSources>, controllerId: 0 | 1, fieldId: string) {
  // The combatant can also be destroyed. Its destination and owner do not decide who observed the win.
  return sources.find(s => s.sourceZone !== "spell_trap_zone" && s.destroyedOpponent &&
    s.combatant.controllerId === controllerId &&
    context.cardsById.get(s.combatant.card.definitionId)?.cardFields?.includes(fieldId));
}

export function matchesBattleEndTrigger(context: Pick<RuleContext, "cardsById">, timeline: GameTimeline, opening: TimingEventReference,
  card: CardObjectId, controllerId: 0 | 1, sourceZone: string, effect: BattleEffect) {
  const condition = effect.triggerCondition;
  if (condition?.type === "controller_monster_destroyed_opponent_by_battle" && condition.fieldId) {
    const observed = sourceZone === "monster_zone" && observedDestruction(context, battleEndSources(timeline, opening), controllerId, condition.fieldId);
    return observed ? { calculated: observed.calculated, movement: undefined, opponent: undefined } : undefined;
  }
  return matchesBattleEndSource(timeline, opening, card, controllerId, sourceZone, effect);
}

export function matchesBattleEndSource(timeline: GameTimeline, opening: TimingEventReference,
  card: CardObjectId, controllerId: 0 | 1, sourceZone: string, effect: BattleEffect) {
  return battleEndSources(timeline, opening).find(s => isSameCardObject(s.sourceCard, card) &&
    s.controllerId === controllerId && s.sourceZone === sourceZone && matchesOutcome(effect, s));
}

/** Merge into the movement scope so all same-end mandatory effects use one SEGOC. */
export function collectBattleEndTriggers(context: RuleContext, state: PlayingGameState, timeline: GameTimeline,
  initialScope: TriggerProcessingScope) {
  const end = timeline.timingPoints.flatMap(p => p.eventGroups.flatMap(g => g.events.flatMap(event =>
    event.type === "damage_timing_started" && event.timing === "end" && same(event.declaration, state.battleContinuation?.declaration)
      ? [{ timingPointId: p.timingPointId, eventGroupId: g.eventGroupId, eventId: event.eventId }] : []))).at(-1);
  if (!end) throw new Error("End collection requires its committed opening");
  let scope: TriggerProcessingScope = { ...recordTriggerEventReference(initialScope, end),
    eventReferences: [end, ...initialScope.eventReferences.filter(r => !same(r, end))] };
  const sources = battleEndSources(timeline, end);
  if (sources.some(s => s.movement && s.combatant.normalMonster)) {
    for (const controllerId of [0, 1] as const) for (const sourceCard of state.players[controllerId].graveyard) {
      const definition = context.cardsById.get(sourceCard.definitionId);
      if (definition?.cardType !== "trap" || definition.trapType !== "normal") continue;
      for (const effect of definition.effects) {
        if (!("triggerCondition" in effect) || effect.triggerCondition.type !== "normal_monster_destroyed_by_battle") continue;
        scope = addTriggerEligibility(scope, {
          eligibilityId: `${scope.scopeId}:${sourceCard.instanceId}:${sourceCard.zoneVersion}:${effect.effectId}`,
          scopeId: scope.scopeId, controllerId, sourceType: "trap_effect", sourceZone: "graveyard", sourceCard,
          effectId: effect.effectId, matchedEvents: [end], mandatory: false, timingPolicy: "when_optional", continuity: "continuous",
        });
      }
    }
  }
  if (sources.some(s => s.destroyedOpponent)) {
    for (const controllerId of [0, 1] as const) for (const source of monsterSlots(state.players[controllerId])) {
      if (!source || source.position === "face_down_defense") continue;
      for (const { effect, memberId, origin } of monsterObservers(context.cardsById, source)) {
        if (!isEventTriggerMonsterEffect(effect) ||
            effect.triggerCondition.type !== "controller_monster_destroyed_opponent_by_battle" ||
            !observedDestruction(context, sources, controllerId, effect.triggerCondition.fieldId)) continue;
        const { instanceId, zoneVersion, definitionId, ownerId } = source;
        scope = addTriggerEligibility(scope, {
          eligibilityId: `${scope.scopeId}:${instanceId}:${zoneVersion}:${memberId}`,
          scopeId: scope.scopeId, controllerId, sourceType: "monster_effect", ...origin, sourceZone: "monster_zone",
          sourceCard: { instanceId, zoneVersion, definitionId, ownerId }, effectId: effect.effectId,
          matchedEvents: [end], mandatory: false, timingPolicy: "when_optional", continuity: "continuous",
        });
      }
    }
  }
  for (const candidate of sources) {
    const { sourceCard, controllerId, sourceZone } = candidate;
    if (sourceZone === "graveyard" && candidate.movement) {
      const battleCard = context.cardsById.get(candidate.combatant.card.definitionId);
      if (candidate.combatant.normalMonster || battleCard?.cardType === "monster" && !battleCard.monsterTraits.includes("effect"))
        scope = collectNonEffectDestruction(context.cardsById, state.players[candidate.combatant.controllerId],
          scope, sourceCard, candidate.movement);
    }
    if (sourceZone === "spell_trap_zone" && !state.equipRelations?.some(r =>
        isSameCardObject(r.source, sourceCard) && isSameCardObject(r.monster, candidate.combatant.card) &&
        r.sourceEffectId === candidate.sourceEffectId)) continue;
    const source = (sourceZone === "spell_trap_zone" ? state.players[controllerId].spellTrapZone
      : sourceZone === "banished" ? state.players[controllerId].banishedCards.filter(c => c.presentation === "face_up").map(c => c.card)
      : sourceZone === "graveyard" ? state.players[controllerId].graveyard : monsterSlots(state.players[controllerId]))
      .find(c => c !== null && isSameCardObject(c, sourceCard));
    if (!source || "position" in source && source.position === "face_down_defense") continue;
    for (const { effect, memberId, origin } of monsterObservers(context.cardsById, source)) {
      if (!isEventTriggerMonsterEffect(effect) || !matchesOutcome(effect, candidate) ||
          !monsterEffectAllowsActivationLocation(effect, sourceZone)) continue;
      scope = addTriggerEligibility(scope, { eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${memberId}`,
        scopeId: scope.scopeId, controllerId, sourceType: "monster_effect", ...origin, sourceZone, sourceCard,
        effectId: effect.effectId, matchedEvents: [end], mandatory: !effect.optional, timingPolicy: effect.optional ? "when_optional" : "occasion",
        ...(effect.optional ? { continuity: "continuous" as const } : {}) });
    }
  }
  const winners = sources.filter(s => s.sourceZone === "monster_zone" && s.destroyedOpponent)
    .map(s => cardObjectIdOf(s.combatant.card))
    .filter(id => !state.battleDestroyersThisTurn?.some(previous => isSameCardObject(id, previous)));
  return { triggerScope: scope, state: winners.length
    ? { ...state, battleDestroyersThisTurn: [...state.battleDestroyersThisTurn ?? [], ...winners] }
    : state };
}
