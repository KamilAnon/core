import { publicEffectIdentity } from "../domain/effect-id.js";
import { projectBattleCalculation } from "./damage-projection.js";
import { projectPlayerInfluence } from "../domain/player-influence-view.js";
import type { ExecutionOptions } from "../domain/execution-options.js";
import {
  playerTimelineSchema,
  type PlayerDomainEvent,
  type PlayerEventCard,
  type PlayerEventCause,
  type PlayerEventLocation,
  type PlayerTimeline,
} from "../domain/player-timeline.js";
import type { PlayerId } from "../domain/state.js";
import { isContinuousCounterCause } from "../domain/timeline.js";
import type {
  CardEventLocation,
  CardEventReference,
  DomainEvent,
  EventCause,
  GameTimeline,
  TimingPoint,
} from "../domain/timeline.js";
import { getCardVisibility } from "../domain/visibility-policy.js";

interface TimingProjectionContext {
  readonly cardsByInstanceId: ReadonlyMap<string, CardEventReference>;
  readonly summonPositions: ReadonlyMap<string, "attack" | "face_up_defense" | "face_down_defense">;
}

function visibleCard(card: CardEventReference): Extract<PlayerEventCard, { visibility: "visible" }> {
  return { visibility: "visible", ...card };
}

function hiddenCard(): PlayerEventCard {
  return { visibility: "hidden" };
}

function projectCard(card: CardEventReference, visible: boolean): PlayerEventCard {
  return visible ? visibleCard(card) : hiddenCard();
}

function projectLocation(location: CardEventLocation, viewerId: PlayerId): PlayerEventLocation {
  if (location.zone === "extra_deck" && location.playerId !== viewerId && location.presentation !== "face_up")
    return { playerId: location.playerId, zone: location.zone,
      ...(location.presentation === undefined ? {} : { presentation: location.presentation }) };
  return location.zone === "deck" || location.zone === "hand"
    ? { playerId: location.playerId, zone: location.zone }
    : {
        playerId: location.playerId,
        zone: location.zone,
        zoneIndex: location.zoneIndex,
        ...(location.presentation === undefined ? {} : { presentation: location.presentation }),
      };
}

function cardAtDefaultLocationIsVisible(
  card: CardEventReference,
  location: CardEventLocation,
  viewerId: PlayerId,
  context: TimingProjectionContext,
): boolean {
  const position = context.summonPositions.get(card.instanceId);
  return getCardVisibility({
    viewerId,
    relatedPlayerId: location.playerId,
    zone: location.zone,
    presentation: location.presentation !== undefined
      ? location.presentation
      : position === "face_down_defense" ? "face_down" :
      location.zone === "monster_zone" || location.zone === "spell_trap_zone" ||
        location.zone === "field_zone"
        ? "face_up"
        : "not_applicable",
    disclosure: { type: "default" },
  }) === "visible";
}

function causeCardIsVisible(
  cause: Extract<EventCause, { inputType: string }>,
  card: CardEventReference,
  viewerId: PlayerId,
  context: TimingProjectionContext,
): boolean {
  if (cause.inputType === "summon_monster") {
    const position = context.summonPositions.get(card.instanceId);
    return position !== "face_down_defense" || viewerId === cause.playerId;
  }
  if (cause.inputType === "set_spell_trap" || cause.inputType === "set_field_spell") {
    return viewerId === cause.playerId;
  }
  return cause.inputType !== "activate_spell" && cause.inputType !== "activate_spell_effect" && cause.inputType !== "activate_trap" &&
      cause.inputType !== "activate_monster_effect" &&
      cause.inputType !== "process_standby_maintenance" &&
      cause.inputType !== "attack_monster" &&
      cause.inputType !== "attack_player" && cause.inputType !== "return_end_phase_batch" && cause.inputType !== "expire_spell" && cause.inputType !== "expire_monster_acquisition" && cause.inputType !== "return_control" && cause.inputType !== "process_end_phase_destruction" && cause.inputType !== "change_position"
    ? viewerId === cause.playerId
    : true;
}

function projectCause(
  cause: EventCause,
  viewerId: PlayerId,
  context: TimingProjectionContext,
): PlayerEventCause {
  if ("source" in cause && cause.source === "effect_resolution") {
    return {
      ...cause,
      sourceCard: visibleCard(cause.sourceCard),
    };
  }
  if ("source" in cause && cause.source === "rule" && cause.rule === "xyz_material_cleanup")
    return { source: cause.source, rule: cause.rule, playerId: cause.playerId };
  if (!("inputType" in cause)) return cause;
  if (cause.inputType === "link_summon" || cause.inputType === "contact_summon" || cause.inputType === "synchro_summon" || cause.inputType === "xyz_summon")
    return { inputType: cause.inputType, playerId: cause.playerId, turnNumber: cause.turnNumber };
  const card = cause.cardInstanceId === undefined
    ? undefined
    : context.cardsByInstanceId.get(cause.cardInstanceId);
  return {
    inputType: cause.inputType,
    playerId: cause.playerId,
    ...(cause.inputType === "process_end_phase_destruction" && cause.originalTarget && { originalTarget: cause.originalTarget }),
    ...(cause.effectId === undefined ? {} : { effectId: cause.effectId }),
    ...(cause.cardInstanceId === undefined
      ? {}
      : {
          card: card === undefined
            ? hiddenCard()
            : projectCard(card, causeCardIsVisible(cause, card, viewerId, context)),
        }),
  };
}

function projectEvent(
  event: DomainEvent,
  viewerId: PlayerId,
  context: TimingProjectionContext,
): PlayerDomainEvent {
  const envelope = {
    eventId: event.eventId,
    cause: projectCause(event.cause, viewerId, context),
  };
  switch (event.type) {
    case "damage_timing_started": {
      const projectCombatant = (combatant: NonNullable<typeof event.combatants>["attacker"]) => ({
        controllerId: combatant.controllerId, zoneIndex: combatant.zoneIndex, position: combatant.position,
        card: projectCard(combatant.card, getCardVisibility({ viewerId,
          relatedPlayerId: combatant.controllerId, zone: "monster_zone",
          presentation: combatant.position === "face_down_defense" ? "face_down" : "face_up",
          disclosure: { type: "default" } }) === "visible"),
      });
      return { ...envelope, type: event.type, declaration: event.declaration, timing: event.timing,
        ...(event.combatants === undefined ? {} : { combatants: {
          attacker: projectCombatant(event.combatants.attacker), target: event.combatants.target.type === "player"
            ? event.combatants.target : { ...projectCombatant(event.combatants.target), type: "monster" as const },
        } }) };
    }
    case "damage_timing_ended":
    case "battle_damage_calculation_skipped":
      return { ...event, ...envelope };
    case "battle_damage_calculated":
      return { ...event, ...envelope, result: projectBattleCalculation(event.result) };
    case "battle_destruction_determined":
      return { ...event, ...envelope, object: { instanceId: event.object.card.instanceId, playerId: event.object.playerId, ownerId: event.object.ownerId } };
    case "attack_replay_required":
      return { ...envelope, type: event.type, declaration: event.declaration };
    case "attack_replay_selection_opened":
      return { ...envelope, type: event.type, declaration: event.declaration, condition: event.condition };
    case "attack_target_reselected":
      return { ...envelope, type: event.type, declaration: event.declaration, condition: event.condition, playerId: event.playerId,
        target: event.target.type === "player" ? event.target : { ...event.target, card: projectCard(event.target.card,
          getCardVisibility({ viewerId, relatedPlayerId: event.target.playerId, zone: "monster_zone",
            presentation: event.target.presentation ?? "face_up", disclosure: { type: "default" } }) === "visible") } };
    case "attack_eligibility_lost":
      return { ...envelope, type: event.type, declaration: event.declaration, reason: event.reason };
    case "attack_declaration_window_closed":
    case "damage_entry_requested":
    case "damage_entry_cancelled":
    case "damage_entry_confirmed":
    case "attack_terminated":
      return { ...event, ...envelope };
    case "monster_acquisition":
      return { ...envelope, type: event.type, acquiredDefinitionId: event.acquiredDefinitionId,
        change: event.change, card: visibleCard(event.card) };
    case "monster_attribute_override":
      return { ...envelope, type: event.type, change: event.change, attribute: event.attribute, card: visibleCard(event.card) };
    case "monster_level_changed":
      return { ...envelope, type: event.type, delta: event.delta, card: visibleCard(event.card) };
    case "destruction_protection":
      return { ...envelope, type: event.type, change: event.change, turnNumber: event.turnNumber, card: visibleCard(event.card) };
    case "other_effect_immunity":
    case "spell_trap_immunity":
    case "banish_on_leave_granted":
    case "double_attack_permission":
    case "direct_attack_permission":
      return { ...envelope, type: event.type, change: event.change, turnNumber: event.turnNumber, card: visibleCard(event.card) };
    case "attacking_atk":
      return { ...envelope, type: event.type, change: event.change, turnNumber: event.turnNumber,
        card: visibleCard(event.card), delta: event.delta };
    case "attack_limit":
      return { ...envelope, type: event.type, change: event.change, turnNumber: event.turnNumber,
        card: visibleCard(event.card), limit: event.limit };
    case "spell_trap_negation":
      return { ...envelope, type: event.type, change: event.change, negation: event.negation, card: visibleCard(event.card) };
    case "monster_negation":
      return { ...envelope, type: event.type, change: event.change, negation: event.negation, card: visibleCard(event.card) };
    case "monster_stat_expired": {
      const { instanceId, definitionId, ownerId } = event.card;
      return { ...envelope, type: event.type, card: { visibility: "visible", instanceId, definitionId, ownerId },
        playerId: event.playerId, zoneIndex: event.zoneIndex, axis: event.modifier.axis,
        operation: event.modifier.operation, amount: event.modifier.amount };
    }
    case "counters_removed":
    case "counters_placed":
    case "monster_stat_applied": {
      const publicCard = ({ instanceId, definitionId, ownerId }: CardEventReference) =>
        ({ visibility: "visible" as const, instanceId, definitionId, ownerId });
      if (event.type === "counters_removed" && "source" in envelope.cause &&
          envelope.cause.source === "rule" && (envelope.cause.rule === "counter_qualification_negated" ||
            envelope.cause.rule === "counter_depletion" ||
            envelope.cause.rule === "turn_end_influence_expiry"))
        return { ...event, card: publicCard(event.card), cause: { ...envelope.cause, rule: envelope.cause.rule } };
      if (event.type === "counters_placed" && isContinuousCounterCause(event.cause))
        return { ...event, card: publicCard(event.card), cause: event.cause };
      if (event.type === "counters_placed" && "inputType" in envelope.cause && "card" in envelope.cause)
        return { ...event, card: publicCard(event.card), cause: envelope.cause };
      if (event.type === "counters_removed" && "source" in envelope.cause && (envelope.cause.source === "battle" ||
          envelope.cause.source === "rule" && (envelope.cause.rule === "substitute_destruction" || envelope.cause.rule === "targeted_self_destruction")))
        return { ...event, card: publicCard(event.card), cause: envelope.cause };
      if (event.type === "counters_removed" && "inputType" in envelope.cause && "card" in envelope.cause) {
        return { ...event, card: publicCard(event.card), cause: { ...envelope.cause, inputType: envelope.cause.inputType } };
      }
      if (!("source" in event.cause) || event.cause.source !== "effect_resolution")
        throw new Error("Missing effect resolution");
      const common = { eventId: event.eventId, card: publicCard(event.card),
        cause: { source: event.cause.source, activatingPlayerId: event.cause.activatingPlayerId,
          sourceCard: publicCard(event.cause.sourceCard) },
        playerId: event.playerId, zoneIndex: event.zoneIndex, before: event.before, after: event.after } as const;
      if (event.type === "counters_placed" || event.type === "counters_removed") return { ...common, type: event.type,
        zone: event.zone, counterType: event.counterType, amount: event.amount,
        ...(event.type === "counters_removed" && event.placementReplacement && { placementReplacement: true as const }),
        ...(event.type === "counters_removed" && event.replacementEffectId !== undefined &&
          { replacementEffectId: event.replacementEffectId }) };
      return { ...common, type: event.type, axis: event.modifier.axis,
        operation: event.modifier.operation, lifetime: event.modifier.lifetime.type === "until_phase" ? event.modifier.lifetime : event.modifier.lifetime.type, readValue: event.readValue,
        amount: event.modifier.amount };
    }
    case "player_influence_revoked":
    case "player_influence_applied":
    case "player_influence_expired": {
      const cause = "source" in event.cause && event.cause.source === "effect_resolution"
        ? { source: "effect_resolution" as const, activatingPlayerId: event.cause.activatingPlayerId,
            sourceCard: { visibility: "visible" as const, ...event.cause.sourceCard } }
        : envelope.cause;
      const common = { eventId: event.eventId, cause, playerId: event.playerId,
        influence: projectPlayerInfluence(event.influence, viewerId) };
      if (event.type === "player_influence_revoked")
        return { ...common, type: event.type, reason: event.reason, negationSource: event.negationSource };
      return { ...common, type: event.type };
    }
    case "xyz_material_attached":
      return { ...envelope, type: event.type, card: visibleCard(event.card),
        ...(event.endedNegation && { endedNegation: event.endedNegation }),
        ...(event.controlEnded && { controlEnded: event.controlEnded }),
        ...(event.clearedCounters && { clearedCounters: { ...event.clearedCounters } }),
        playerId: event.fromObject.playerId, zoneIndex: event.fromObject.zoneIndex,
        position: event.originalPosition, level: event.level, materialIndex: event.materialIndex };
    case "card_moved": {
      const disclosure = event.disclosure;
      const visible = event.toObject.zone === "disappeared" ? true : event.movementCause === "rule" &&
          event.fromObject.zone === "deck" && event.toObject.zone === "hand"
        ? viewerId === event.toObject.playerId
        : disclosure !== undefined
          ? getCardVisibility({
              viewerId,
              relatedPlayerId: event.toObject.playerId,
              zone: event.toObject.zone,
              presentation: event.toObject.zone === "banished" && event.toObject.presentation !== undefined
                ? event.toObject.presentation
                : "not_applicable",
              disclosure,
            }) === "visible"
          : cardAtDefaultLocationIsVisible(
              { ...event.card, zoneVersion: event.toObject.objectId.zoneVersion },
              event.toObject, viewerId, context,
            );
      return {
        ...envelope,
        type: event.type,
        card: projectCard({
          ...event.card,
          zoneVersion: event.toObject.objectId.zoneVersion,
        }, visible),
        fromObject: event.fromObject.zone === "xyz_material"
          ? { zone: event.fromObject.zone, playerId: event.fromObject.playerId, zoneIndex: event.fromObject.zoneIndex,
              materialIndex: event.fromObject.materialIndex, objectId: event.fromObject.objectId }
          : projectObjectLocation(event.fromObject, visible, viewerId),
        toObject: projectObjectLocation(event.toObject, visible, viewerId),
        method: event.method,
        movementCause: event.movementCause,
        ...(event.transferredCounters && { transferredCounters: { ...event.transferredCounters } }),
        ...(event.endedNegation && { endedNegation: event.endedNegation }),
        ...(event.controlEnded && { controlEnded: event.controlEnded }),
        ...(event.clearedCounters && { clearedCounters: { ...event.clearedCounters } }),
        ...(event.randomlySelectedBy === undefined ? {} : { randomlySelectedBy: event.randomlySelectedBy }),
        ...(visible && event.properSummonState !== undefined ? { properSummonState: event.properSummonState } : {}),
        ...(event.fromPendingSummon && { fromPendingSummon: event.fromPendingSummon }),
        ...(event.negatedCardActivation === undefined ? {} : { negatedCardActivation: event.negatedCardActivation }),
      };
    }
    case "card_drawn":
      return {
        ...envelope,
        type: event.type,
        card: projectCard(event.card, viewerId === event.playerId),
        playerId: event.playerId,
      };
    case "equip_changed":
      // Only a successful equip guarantees both objects are still public.
      return { ...envelope, type: event.type, outcome: event.outcome,
        ...(event.outcome === "equipped" ? {
          sourceInstanceId: event.source.instanceId, monsterInstanceId: event.monster.instanceId,
        } : {}) };
    case "card_destroyed":
      return {
        ...(event.negatedSummon && { negatedSummon: event.negatedSummon }),
        ...envelope,
        type: event.type,
        card: projectCard(
          event.card,
          cardAtDefaultLocationIsVisible(event.card, event.location, viewerId, context),
        ),
        location: projectLocation(event.location, viewerId),
        reason: event.reason,
      };
    case "monster_normal_summoned":
    case "monster_set": {
      const { summonProvenance, ...details } = event;
      const visible = event.type === "monster_normal_summoned" || viewerId === event.playerId;
      // A missing option only for self effects would distinguish them from ordinary Sets.
      const showOption = visible || summonProvenance?.tributeOption.type === "continuous_effect";
      return {
        ...details,
        ...envelope,
        card: projectCard(event.card, visible),
        ...(!showOption || !summonProvenance ? {} : {
          summonProvenance: {
            ...summonProvenance,
            tributeOption: summonProvenance.tributeOption.type === "self_effect"
              ? summonProvenance.tributeOption
              : projectSummonProvenanceChoice(summonProvenance.tributeOption),
            positionPermission: projectSummonProvenanceChoice(summonProvenance.positionPermission),
          },
        }),
      };
    }
    case "synchro_materials_used":
      return { ...envelope, type: event.type,
        materials: event.materials.map(({ card, zoneIndex, position, level, tuner }) =>
          ({ card: visibleCard(card), zoneIndex, position, level, tuner })) };
    case "monster_special_summoned": {
      const { statModifiers, ...summon } = event;
      return { ...envelope, ...summon, cause: envelope.cause, card: visibleCard(event.card),
        ...(statModifiers && { statModifiers: statModifiers.map(({ axis, operation, amount }) => ({ axis, operation, amount })) }) };
    }
    case "card_set":
      return {
        ...envelope, type: event.type,
        card: projectCard(event.card, viewerId === event.playerId),
        playerId: event.playerId, zone: event.zone, zoneIndex: event.zoneIndex,
        setAtTurnNumber: event.setAtTurnNumber,
      };
    case "spell_activated":
    case "trap_activated":
    case "spell_effect_activated":
    case "trap_effect_activated":
      return { ...event, ...envelope, card: visibleCard(event.card) };
    case "monster_effect_activated": {
      const card = visibleCard(event.card);
      if (event.sourceZone === "hand") {
        const { zoneIndex: _zoneIndex, ...publicEvent } = event;
        return { ...publicEvent, ...envelope, ...publicEffectIdentity(event), card };
      }
      return { ...event, ...envelope, ...publicEffectIdentity(event), card };
    }
    case "source_effect_usage_consumed":
      return { ...envelope, ...event, cause: envelope.cause, card: visibleCard(event.card) };
    case "card_name_card_activation_reserved":
    case "card_name_card_activation_consumed":
    case "card_name_card_activation_released":
    case "card_name_effect_usage_consumed":
      return { ...envelope, ...event, cause: envelope.cause, card: visibleCard(event.card) };
    case "phase_trigger_usage_consumed":
      return { ...envelope, ...event, cause: envelope.cause, card: visibleCard(event.card) };
    case "source_effect_usage_reset":
      return { ...envelope, ...event, cause: envelope.cause, card: visibleCard(event.card) };
    case "target_selected":
      return {
        ...envelope,
        type: event.type,
        ...(event.destinationZoneIndex !== undefined && { destinationZoneIndex: event.destinationZoneIndex }),
        targetId: event.targetId,
        card: projectCard(
          event.card,
          cardAtDefaultLocationIsVisible(event.card, event.location, viewerId, context),
        ),
        location: projectLocation(event.location, viewerId),
      };
    case "card_selected":
      return {
        ...envelope,
        type: event.type,
        selectionId: event.selectionId,
        card: projectCard(
          event.card,
          getCardVisibility({
            viewerId,
            relatedPlayerId: event.location.playerId,
            zone: event.location.zone,
            presentation: event.location.presentation ?? "not_applicable",
            disclosure: event.location.presentation === "face_down" ? { type: "default" } : event.disclosure,
          }) === "visible",
        ),
        location: projectLocation(event.location, viewerId),
      };
    case "cards_revealed":
      return { ...envelope, type: event.type, playerId: event.playerId, zone: event.zone,
        cards: event.cards.map(visibleCard) };
    case "player_selected":
    case "number_selected":
      return { ...event, cause: envelope.cause };
    case "monster_control_changed": {
      if (!event.term) return { ...event, cause: envelope.cause,
        card: projectCard(event.card, event.position !== "face_down_defense" || viewerId === event.playerId) };
      const { source: _source, ...term } = event.term;
      return { ...event, cause: envelope.cause, term,
        card: projectCard(event.card, event.position !== "face_down_defense" || viewerId === event.playerId) };
    }
    case "monster_relocated":
      return { ...event, cause: envelope.cause,
        card: projectCard(event.card, event.position !== "face_down_defense" || viewerId === event.playerId) };
    case "battle_position_changed": {
      const { successfulResultID: _internal, ...visible } = event;
      return { ...envelope, ...visible, cause: envelope.cause, card: visibleCard(event.card),
        ...(event.clearedCounters && { clearedCounters: { ...event.clearedCounters } }) };
    }
    case "attack_declared": {
      const { defenderSnapshot: _snapshot, targetAtkHigher: _higher, targetHasXyzMaterials: _materials, ...publicEvent } = event;
      return {
        ...envelope,
        ...publicEvent,
        cause: envelope.cause,
        attacker: visibleCard(event.attacker),
        target: event.target.type === "player"
          ? event.target
          : { ...event.target, card: projectCard(event.target.card, getCardVisibility({
              viewerId, relatedPlayerId: event.target.playerId, zone: "monster_zone",
              presentation: event.target.presentation ?? "face_up", disclosure: { type: "default" },
            }) === "visible") },
      };
    }
    case "damage_inflicted":
    case "life_points_paid":
    case "priority_passed":
    case "chain_response_passed":
    case "chain_started":
    case "chain_added":
    case "chain_resolution_started":
    case "chain_activation_skipped":
    case "chain_effect_negated":
    case "chain_ended":
    case "progression_confirmed":
    case "hand_adjustment_window_opened":
    case "hand_adjustment_completed":
    case "mandatory_phase_action_window_opened":
    case "mandatory_phase_action_window_consumed":
    case "progression_cancelled":
    case "priority_changed":
    case "quick_timing_opened":
    case "quick_timing_passed":
    case "quick_timing_closed":
    case "trigger_timing_opened":
    case "trigger_timing_passed":
    case "trigger_timing_exhausted":
    case "trigger_timing_completed":
    case "battle_step_started":
    case "battle_step_ended":
    case "phase_started":
    case "phase_ended":
    case "phase_skipped":
    case "phase_automatic_processed":
    case "turn_started":
    case "turn_ended":
    case "game_finished":
      return { ...event, cause: envelope.cause };
    case "chain_resolved": {
      const { targetRedirection, ...visible } = event;
      return { ...visible, cause: envelope.cause, ...(targetRedirection && { targetRedirection: {
        target: targetRedirection.target, playerId: targetRedirection.replacement.playerId,
        zoneIndex: targetRedirection.replacement.zoneIndex,
      } }) };
    }
    case "life_points_recovered":
    case "chain_activation_negated": {
      const { successfulResultID: _internal, ...visible } = event;
      return { ...visible, cause: envelope.cause };
    }
    case "effect_not_applied": {
      const { statFailure: _internal, ...visible } = event;
      return { ...visible, cause: envelope.cause };
    }
    case "die_rolled":
      return { ...envelope, type: event.type, playerId: event.playerId, face: event.face };
    case "deck_shuffled":
      return { ...envelope, type: event.type, playerId: event.playerId };
  }
}

function projectSummonProvenanceChoice<T extends "standard" | "default">(choice: {
  readonly type: T | "continuous_effect";
  readonly sourceDefinitionId?: number;
  readonly effectId?: number;
}) {
  return choice.type === "continuous_effect"
    ? { type: choice.type, sourceDefinitionId: choice.sourceDefinitionId!, effectId: choice.effectId! }
    : { type: choice.type };
}

function projectObjectLocation(
  location: Extract<DomainEvent, { type: "card_moved" }>["toObject"],
  visible: boolean,
  viewerId: PlayerId,
) {
  if (location.zone === "disappeared") return location;
  const privateLocation = location.playerId !== viewerId &&
    (location.zone === "hand" || location.zone === "extra_deck" && location.presentation !== "face_up" ||
      location.zone === "monster_zone" && location.presentation === "face_down");
  return {
    ...projectLocation(location, viewerId),
    ...(visible && !privateLocation ? { objectId: location.objectId } : {}),
  };
}

function timingContext(point: TimingPoint): TimingProjectionContext {
  const cardsByInstanceId = new Map<string, CardEventReference>();
  const summonPositions = new Map<
    string,
    "attack" | "face_up_defense" | "face_down_defense"
  >();
  for (const event of point.eventGroups.flatMap((group) => group.events)) {
    if ("card" in event && event.type !== "card_moved") {
      cardsByInstanceId.set(event.card.instanceId, event.card);
    }
    if (event.type === "attack_declared" || event.type === "attack_target_reselected") {
      if (event.type === "attack_declared") cardsByInstanceId.set(event.attacker.instanceId, event.attacker);
      if (event.target.type === "monster") {
        cardsByInstanceId.set(event.target.card.instanceId, event.target.card);
      }
    }
    if (event.type === "monster_normal_summoned" || event.type === "monster_special_summoned" ||
        event.type === "monster_set") {
      summonPositions.set(event.card.instanceId, event.position);
    }
  }
  return { cardsByInstanceId, summonPositions };
}

/** Pure field-level projection; it never appends, deletes, or merges authority events. */
export function projectTimeline(timeline: GameTimeline, viewerId: PlayerId, options?: ExecutionOptions): PlayerTimeline {
  const result: PlayerTimeline = {
    schemaVersion: 4,
    viewerId,
    timingPoints: timeline.timingPoints.map((point) => {
      const context = timingContext(point);
      return {
        timingPointId: point.timingPointId,
        closedBy: point.closedBy,
        eventGroups: point.eventGroups.map((group) => ({
          eventGroupId: group.eventGroupId,
          events: group.events.map((event) => projectEvent(event, viewerId, context)),
        })),
      };
    }),
  };
  return options?.fullValidation ? playerTimelineSchema.parse(result) : result;
}
