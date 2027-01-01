import { isSummonSuccess } from "./summon-success.js";
import { isPendulumMonster } from "./pendulum-zone.js";
import { historyEventAt, sameHistoryIdentity } from "./history-binding.js";
import { counterCount } from "../domain/card-counters.js";
import { isSameCardObject } from "../domain/card-object.js";
import type { CardObjectId } from "../domain/card-object.js";
import type { CardDatabase, MonsterTrait, TriggerCondition } from "../domain/card.js";
import type { DomainEventDraft, GameTimeline, TimingPointDraft } from "../domain/timeline.js";
import type { cardMovedEvent } from "./card-movement.js";

export function movementOrigin(event: ReturnType<typeof cardMovedEvent>) {
  return event.fromPendingSummon ? undefined : event.fromObject.zone;
}

export function isSentToGraveyard(event: DomainEventDraft): boolean {
  return event.type === "card_moved" && event.toObject.zone === "graveyard" && event.fromObject.zone !== "banished";
}

export interface TriggerEventPredicateContext {
  readonly timeline?: GameTimeline;
  readonly pendingPoints?: readonly (readonly TimingPointDraft[])[];
  readonly point?: TimingPointDraft;
  readonly negatedCardActivation?: boolean;
  readonly pointOpening?: DomainEventDraft | undefined;
  readonly groupEvents?: readonly DomainEventDraft[];
  readonly sourceCard: CardObjectId;
  readonly controllerId: 0 | 1;
  readonly cardsById?: ReadonlyMap<number, CardDatabase[number]>;
}

/** Activation observation needs only the real event kind and activating player. */
export function matchesActivationTriggerPredicate(
  condition: TriggerCondition,
  type: "monster_effect_activated" | "spell_activated" | "spell_effect_activated" |
    "trap_activated" | "trap_effect_activated",
  playerId: 0 | 1,
  controllerId: 0 | 1,
): boolean {
  if (condition.type === "any_of") return condition.conditions.some((candidate) =>
    matchesActivationTriggerPredicate(candidate, type, playerId, controllerId));
  if (playerId === controllerId) return false;
  return (condition.type === "opponent_monster_effect_activated" && type === "monster_effect_activated") ||
    (condition.type === "opponent_spell_card_activated" && type === "spell_activated") ||
    (condition.type === "opponent_spell_effect_activated" &&
      (type === "spell_activated" || type === "spell_effect_activated")) ||
    (condition.type === "opponent_trap_effect_activated" &&
      (type === "trap_activated" || type === "trap_effect_activated"));
}

/** Material selection and release close one segment before the summon lands.
 * Ritual uses the same selection IDs but never selects an Extra Deck target. */
function matchesFusionMaterial(move: ReturnType<typeof cardMovedEvent>, point?: TimingPointDraft) {
  if (move.method !== "move" || move.movementCause !== "effect_resolution" ||
      point?.closedBy !== "effect_resolution_segment_completed" ||
      !point.eventGroups.at(-1)?.events.includes(move)) return false;
  const choices = point.eventGroups.at(-2)?.events;
  if (!choices) return false;
  const target = choices[0];
  return target?.type === "card_selected" && target.selectionId === 0 && target.location.zone === "extra_deck" &&
    sameHistoryIdentity(target.cause, move.cause) &&
    choices.some(e => e.type === "card_selected" && e.selectionId === 1 &&
      isSameCardObject(e.card, move.fromObject.objectId) && e.location.zone === move.fromObject.zone &&
      e.location.playerId === move.fromObject.playerId && e.location.zoneIndex === move.fromObject.zoneIndex);
}

function matchesEquipLoss(
  move: ReturnType<typeof cardMovedEvent>,
  events: readonly DomainEventDraft[] | undefined,
  requiresTribute: boolean,
): boolean {
  if (!events || move.fromObject.presentation !== "face_up") return false;
  const source = move.fromObject.objectId;
  if (requiresTribute && (move.method !== "destroy" || move.movementCause !== "rule" ||
      !("source" in move.cause) || move.cause.source !== "rule" || move.cause.rule !== "equip_release" ||
      !events.some(e => e.type === "card_destroyed" && e.reason === "rule" && isSameCardObject(e.card, source)))) {
    return false;
  }
  return events.some(loss => {
    if (loss.type !== "equip_changed" || !isSameCardObject(loss.source, source)) return false;
    if (!requiresTribute) return loss.outcome === "source_lost" || loss.outcome === "target_lost";
    return loss.outcome === "target_lost" && events.some(e => e.type === "card_moved" &&
      e.fromObject.zone === "monster_zone" && e.method === "tribute" &&
      isSameCardObject(e.fromObject.objectId, loss.monster));
  });
}

/** Damage is already reduced/prevented by the battle calculation. */
export function battleDamageSource({ damage, combatants }: Extract<import("../domain/damage-step.js").BattleCalculation, { status: "calculated" }>) {
  if (!damage || damage.amount <= 0 || !combatants) return undefined;
  const { attacker, target } = combatants;
  if (damage.playerId !== attacker.controllerId) return attacker;
  return target.type === "monster" ? target : undefined;
}

/** Follow the exact successful hand summon back through its own activation, never a recent LP change. */
export function damageBehindSummon(timeline: GameTimeline, event: DomainEventDraft,
  condition: Extract<TriggerCondition, { type: "self_summoned_by_damage_effect" }>) {
  if (event.type !== "monster_special_summoned" || event.sourceZone !== "hand" ||
      !("source" in event.cause) || event.cause.source !== "effect_resolution") return;
  const activation = historyEventAt(timeline, event.cause.activationEvent);
  if (activation.type !== "monster_effect_activated" || activation.effectId !== condition.effectId ||
      activation.sourceZone !== "hand" || activation.playerId !== event.playerId || !activation.triggerEvent ||
      !isSameCardObject(activation.card, event.cause.sourceCard) || activation.card.instanceId !== event.card.instanceId ||
      activation.card.zoneVersion + 1 !== event.card.zoneVersion) return;
  const damage = historyEventAt(timeline, activation.triggerEvent);
  if (damage.type === "damage_inflicted" && damage.playerId === event.playerId &&
      damage.damageType === condition.damageType) return damage;
}

// Payment precedes the summon response and can already belong to the committed timeline.
function matchesLinkMaterial(event: Extract<DomainEventDraft, { type: "monster_special_summoned" }>,
  traits: readonly MonsterTrait[], context: TriggerEventPredicateContext) {
  const cause = event.cause;
  if (!("inputType" in cause) || cause.inputType !== "link_summon") return false;
  for (const points of [...(context.pendingPoints ?? []), context.timeline?.timingPoints ?? []]) {
    for (let i = points.length - 1; i >= 0; i--) {
      for (const group of points[i]!.eventGroups) for (const move of group.events) {
        if (move.type !== "card_moved" || move.movementCause !== "summon_procedure" ||
            !cause.materials.some(id => isSameCardObject(id, move.fromObject.objectId)) ||
            !sameHistoryIdentity(move.cause, cause)) continue;
        const material = context.cardsById?.get(move.card.definitionId);
        if (material?.cardType === "monster" && traits.some(trait => material.monsterTraits.includes(trait))) return true;
      }
    }
  }
  return false;
}

/** Matches one freshly produced event; callers remain responsible for scope and timing eligibility. */
export function matchesTriggerEventPredicate(
  condition: TriggerCondition,
  event: DomainEventDraft,
  context: TriggerEventPredicateContext,
): boolean {
  if (condition.type === "any_of") {
    return condition.conditions.some((candidate) =>
      matchesTriggerEventPredicate(candidate, event, context));
  }
  switch (condition.type) {
    case "counter_threshold_crossed":
      if (condition.direction === "up") return event.type === "counters_placed" &&
        event.counterType === condition.counterType && event.before < condition.threshold &&
        event.after >= condition.threshold;
      return event.type === "counters_removed" && event.counterType === condition.counterType &&
        event.before > condition.threshold && event.after <= condition.threshold &&
        !("source" in event.cause && event.cause.source === "rule" &&
          (event.cause.rule === "counter_qualification_negated" || event.cause.rule === "turn_end_influence_expiry"));
    case "own_monster_destroyed":
      return event.type === "card_destroyed" && event.reason !== "rule" &&
        event.location.zone === "monster_zone" && event.location.playerId === context.controllerId;
    case "own_face_up_monster_card_destroyed_by_effect":
      return event.type === "card_destroyed" && event.reason === "effect" && !event.negatedSummon &&
        event.location.playerId === context.controllerId &&
        (event.location.zone === "monster_zone" ? event.location.presentation !== "face_down" :
          (event.location.zone === "spell_trap_zone" || event.location.zone === "field_zone") &&
          event.location.presentation === "face_up") &&
        context.cardsById?.get(event.card.definitionId)?.cardType === "monster";
    case "own_face_up_pendulum_card_left_field": {
      if (event.type !== "card_moved" || event.fromObject.playerId !== context.controllerId ||
          event.fromObject.presentation === "face_down" ||
          !(event.fromObject.zone === "monster_zone" ||
            (event.fromObject.zone === "spell_trap_zone" && event.fromPendulumZone)) ||
          ["monster_zone", "spell_trap_zone", "field_zone"].includes(event.toObject.zone)) return false;
      const card = context.cardsById?.get(event.card.definitionId);
      return isPendulumMonster(card) &&
        (!condition.fieldId || (card?.cardFields ?? []).includes(condition.fieldId));
    }
    case "monster_left_field":
      return event.type === "card_moved" && event.fromObject.zone === "monster_zone" &&
        !["monster_zone", "spell_trap_zone", "field_zone"].includes(event.toObject.zone) &&
        counterCount({ counters: event.clearedCounters }, condition.withCounter) > 0;
    case "self_destroyed_opponent_after_calculation": {
      if (event.type !== "battle_damage_calculated" || event.result.combatants?.target.type !== "monster") return false;
      const { attacker, target } = event.result.combatants;
      const source = isSameCardObject(attacker.card, context.sourceCard) ? attacker : target;
      const opponent = source === attacker ? target : attacker;
      return source.controllerId === context.controllerId && isSameCardObject(source.card, context.sourceCard) &&
        event.result.pendingDestruction.some(entry => isSameCardObject(entry.card, opponent.card));
    }
    case "self_dealt_battle_damage": {
      if (event.type !== "battle_damage_calculated") return false;
      if (condition.directAttackOnly && event.result.combatants?.target.type !== "player") return false;
      const source = battleDamageSource(event.result);
      return source !== undefined && source.controllerId === context.controllerId &&
        isSameCardObject(source.card, context.sourceCard);
    }
    case "monsters_sent_to_graveyard_together": // Requires the entire group and a prior graveyard source.
      return false;
    case "equipped_monster_destroyed_opponent_to_graveyard":
    case "own_face_up_monster_destroyed_by_opponent_effect":
    case "own_face_up_monster_destroyed_to_graveyard_by_opponent_effect":
    case "own_non_effect_monster_destroyed":
      return false; // Requires the original field identity and its destination object.
    case "normal_monster_destroyed_by_battle":
    case "controller_monster_destroyed_opponent_by_battle":
    case "self_battled_damage_step_end":
      return false; // Requires the calculated-to-end closure, collected separately.
    case "opponent_flip_summoned":
      return event.type === "battle_position_changed" && isSummonSuccess(event) && event.playerId !== context.controllerId;
    case "self_flip_summoned":
      return event.type === "battle_position_changed" && isSummonSuccess(event) &&
        event.playerId === context.controllerId && isSameCardObject(event.card, context.sourceCard);
    case "self_flipped":
      return event.type === "battle_position_changed" && !event.suppressFlipTriggers &&
        event.from === "face_down_defense" && event.to !== "face_down_defense" &&
        event.playerId === context.controllerId && isSameCardObject(event.card, context.sourceCard);
    case "controller_battle_damage_timing": {
      if (event.type !== "damage_timing_started" || event.timing !== condition.timing || !event.combatants) return false;
      const { attacker, target } = event.combatants;
      return [attacker, ...(target.type === "monster" ? [target] : [])].some(combatant => {
        if (combatant.controllerId !== context.controllerId || combatant.position === "face_down_defense") return false;
        const definition = context.cardsById?.get(combatant.card.definitionId);
        return definition?.cardType === "monster" && (definition.cardFields ?? []).includes(condition.cardFieldId);
      });
    }
    case "self_battle_damage_timing": {
      if (event.type !== "damage_timing_started" || event.timing !== condition.timing ||
          event.combatants?.target.type !== "monster") return false;
      const { attacker, target } = event.combatants;
      const attacking = attacker.controllerId === context.controllerId && isSameCardObject(attacker.card, context.sourceCard);
      const defending = target.controllerId === context.controllerId && isSameCardObject(target.card, context.sourceCard);
      const source = attacking ? attacker : defending ? target : undefined;
      const opponent = attacking ? target : attacker;
      if (condition.opponentAttribute || condition.opponentMatchesEquippedAttributeOfEffect !== undefined) {
        // A hidden monster has no public attribute, even for a negated comparison.
        if (opponent.position === "face_down_defense") return false;
        const definition = context.cardsById?.get(opponent.card.definitionId);
        if (definition?.cardType !== "monster") return false;
        const fixed = condition.opponentAttribute;
        if (fixed && (definition.attribute === fixed.attribute) === fixed.negated) return false;
        if (condition.opponentMatchesEquippedAttributeOfEffect !== undefined && !source?.hostEquipment?.some(equip => {
          if (equip.effectId !== condition.opponentMatchesEquippedAttributeOfEffect) return false;
          const equipped = context.cardsById?.get(equip.definitionId);
          return equipped?.cardType === "monster" && equipped.attribute === definition.attribute;
        })) return false;
      }
      return source !== undefined && source.position !== "face_down_defense" &&
        (condition.role === "either" || condition.role === "attacker" && attacking ||
          condition.role === "defender" && defending) &&
        (condition.opponentPosition === undefined || (condition.opponentPosition === "defense"
          ? opponent.position !== "attack" : opponent.position === condition.opponentPosition));
    }
    case "self_selected_as_attack_target":
      return (event.type === "attack_declared" || event.type === "attack_target_reselected") &&
        event.target.type === "monster" && event.target.playerId === context.controllerId &&
        isSameCardObject(event.target.card, context.sourceCard) &&
        (!condition.withoutXyzMaterials || !event.targetHasXyzMaterials);
    case "any_attack_declared":
      return event.type === "attack_declared";
    case "opponent_direct_attack_declared":
      return event.type === "attack_declared" && event.playerId !== context.controllerId && event.target.type === "player";
    case "opponent_attack_declared":
      return event.type === "attack_declared" && event.playerId !== context.controllerId;
    case "self_attack_declared":
    case "self_direct_attack_declared":
      return event.type === "attack_declared" && event.playerId === context.controllerId &&
        (condition.type === "self_direct_attack_declared" ? event.target.type === "player" :
          !condition.targetAtk || event.target.type === "monster" && event.targetAtkHigher === true) &&
        event.attacker.instanceId === context.sourceCard.instanceId &&
        event.attacker.zoneVersion === context.sourceCard.zoneVersion;
    case "received_battle_damage":
      return event.type === "damage_inflicted" && event.playerId === context.controllerId &&
        event.amount > 0 && event.damageType === "battle" && "source" in event.cause && event.cause.source === "battle";
    case "opponent_damage_on_empty_field":
      return event.type === "damage_inflicted" && event.playerId === context.controllerId &&
        "source" in event.cause && (event.damageType === "battle" ? event.cause.source === "battle" :
          event.cause.source === "effect_resolution" && event.cause.activatingPlayerId !== context.controllerId);
    case "opponent_normal_or_special_summoned":
      return (event.type === "monster_normal_summoned" || event.type === "monster_special_summoned") &&
        event.playerId !== context.controllerId;
    case "opponent_special_summoned":
      return event.type === "monster_special_summoned" && event.playerId !== context.controllerId;
    case "special_summoned_from_own_graveyard":
      return event.type === "monster_special_summoned" && event.sourceZone === "graveyard" &&
        event.sourcePlayerId === context.controllerId;
    case "self_added_to_hand_except_draw":
      // Draws emit a move and a separate draw group. Other cards may enter in the same point.
      return event.type === "card_moved" && event.toObject.zone === "hand" &&
        event.toObject.playerId === context.controllerId && isSameCardObject(event.toObject.objectId, context.sourceCard) &&
        !!context.point && !context.point.eventGroups.some(group => group.events.some(other =>
          other.type === "card_drawn" && isSameCardObject(other.card, context.sourceCard)));
    case "self_drawn":
      return event.type === "card_drawn" &&
        event.card.instanceId === context.sourceCard.instanceId &&
        event.card.zoneVersion === context.sourceCard.zoneVersion;
    case "self_moved":
      return event.type === "card_moved" &&
        event.fromObject.objectId.instanceId === context.sourceCard.instanceId &&
        event.fromObject.objectId.zoneVersion === context.sourceCard.zoneVersion &&
        (!("summonMethod" in condition) || !condition.summonMethod || !!context.timeline?.timingPoints.some(point =>
          point.eventGroups.some(group => group.events.some(e => e.type === "monster_special_summoned" &&
            e.summonMethod === condition.summonMethod && isSameCardObject(e.card, context.sourceCard))))) &&
        event.toObject.playerId === event.card.ownerId &&
        (!("asFusionMaterial" in condition) || matchesFusionMaterial(event, context.point)) &&
        (!("asSynchroMaterial" in condition) ||
          event.method === "move" && event.movementCause === "summon_procedure" &&
          "inputType" in event.cause && event.cause.inputType === "synchro_summon" &&
          context.pointOpening?.type === "synchro_materials_used" &&
          isSameCardObject(context.pointOpening.target, event.cause.target) &&
          context.pointOpening.materials.some(m => isSameCardObject(m.card, context.sourceCard) &&
            m.zoneIndex === event.fromObject.zoneIndex && m.card.definitionId === event.card.definitionId)) &&
        (!("withCounter" in condition) || counterCount({ counters: event.clearedCounters }, condition.withCounter) > 0) &&
        (!("wasEquipped" in condition) ||
          matchesEquipLoss(event, context.groupEvents, condition.equippedMonsterTributed === true)) &&
        (condition.destination === "owner_graveyard" ? isSentToGraveyard(event) : event.toObject.zone === "banished") &&
        (!("movementCause" in condition) || condition.movementCause === undefined ||
          event.movementCause === condition.movementCause) &&
        (!("method" in condition) || condition.method === undefined ||
          event.method === condition.method) &&
        (condition.fromZone === undefined || ((condition.fromZone === "field"
          ? ["monster_zone", "spell_trap_zone", "field_zone"].includes(event.fromObject.zone)
          : movementOrigin(event) === condition.fromZone) &&
          event.negatedCardActivation === undefined && !context.negatedCardActivation)) &&
        // cardMovedEvent records only face-down positions by default for monsters.
        (!("fromPresentation" in condition) || condition.fromPresentation === undefined ||
          (event.fromObject.presentation ?? (event.fromObject.zone === "monster_zone" ? "face_up" : undefined)) ===
            condition.fromPresentation) &&
        (!("toPresentation" in condition) ||
          event.toObject.presentation === condition.toPresentation) &&
        // The attack declarer can lose the battle. The opposing combatant is on the other side.
        (!("causedByOpponent" in condition) || condition.causedByOpponent === undefined || (event.movementCause === "battle"
          ? event.fromObject.playerId === context.controllerId
          : "source" in event.cause && event.cause.source === "effect_resolution" &&
            event.cause.activatingPlayerId !== context.controllerId)) &&
        (!("causedByOpponentEffect" in condition) || condition.causedByOpponentEffect === undefined ||
          ("source" in event.cause && event.cause.source === "effect_resolution" &&
            event.cause.activatingPlayerId !== context.controllerId));
    case "opponent_monster_effect_activated":
      return event.type === "monster_effect_activated" && matchesActivationTriggerPredicate(
        condition, event.type, event.playerId, context.controllerId);
    case "opponent_spell_card_activated":
    case "opponent_spell_effect_activated":
      return (event.type === "spell_activated" || event.type === "spell_effect_activated") &&
        matchesActivationTriggerPredicate(condition, event.type, event.playerId, context.controllerId);
    case "opponent_trap_effect_activated":
      return (event.type === "trap_activated" || event.type === "trap_effect_activated") &&
        matchesActivationTriggerPredicate(condition, event.type, event.playerId, context.controllerId);
    case "other_synchro_summoned":
      return event.type === "monster_special_summoned" && event.summonMethod === "synchro_summon" &&
        !isSameCardObject(event.card, context.sourceCard);
    case "pendulum_summoned":
      return event.type === "monster_special_summoned" && "inputType" in event.cause && event.cause.inputType === "pendulum_summon";
    case "own_normal_summon": {
      if (event.type !== "monster_normal_summoned" || event.playerId !== context.controllerId) return false;
      const monster = context.cardsById?.get(event.card.definitionId);
      return monster?.cardType === "monster" && (condition.cardId === undefined || monster.id === condition.cardId) &&
        (!condition.fieldId || !!monster.cardFields?.includes(condition.fieldId));
    }
    case "self_normal_summoned":
      return event.type === "monster_normal_summoned" &&
        event.card.instanceId === context.sourceCard.instanceId &&
        event.card.zoneVersion === context.sourceCard.zoneVersion;
    case "self_special_summoned_from_graveyard":
    case "self_special_summoned_from_hand":
      return event.type === "monster_special_summoned" &&
        event.sourceZone === (condition.type === "self_special_summoned_from_hand" ? "hand" : "graveyard") &&
        event.card.instanceId === context.sourceCard.instanceId &&
        event.card.zoneVersion === context.sourceCard.zoneVersion;
    case "self_summoned_by_damage_effect":
      return event.type === "monster_special_summoned" && event.playerId === context.controllerId &&
        isSameCardObject(event.card, context.sourceCard) && context.timeline !== undefined &&
        damageBehindSummon(context.timeline, event, condition) !== undefined;
    case "self_special_summoned": {
      if (event.type !== "monster_special_summoned") return false;
      const traits = "linkMaterialTraits" in condition && condition.linkMaterialTraits;
      if (traits && !matchesLinkMaterial(event, traits, context)) return false;
      return (!("procedureEffectId" in condition) || condition.procedureEffectId === undefined ||
          ("inputType" in event.cause && event.cause.inputType === "special_summon_monster" &&
            event.cause.cardInstanceId === event.card.instanceId && event.cause.effectId === condition.procedureEffectId)) &&
        (!("summonMethod" in condition) || condition.summonMethod === undefined || condition.summonMethod === event.summonMethod) &&
        event.card.instanceId === context.sourceCard.instanceId &&
        event.card.zoneVersion === context.sourceCard.zoneVersion;
    }
  }
}
