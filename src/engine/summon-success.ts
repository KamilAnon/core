import type { CardDefinition, SpellEffect } from "../domain/card.js";
import { isSameCardObject } from "../domain/card-object.js";
import { readMonsterStat } from "../domain/monster-stat.js";
import { monsterSlots } from "../domain/monster-zones.js";
import type { Players, PlayerId } from "../domain/state.js";
import type { TimingEventReference } from "../domain/timing-window.js";
import type { RuleContext } from "./rules/context.js";
import type { DomainEventDraft, GameTimeline, TimingPoint } from "../domain/timeline.js";

// The effect controller creates tokens even on the other field. In a namesake
// summon each player instead performs their own part of the simultaneous group.
export function summoningPlayer(event: Extract<DomainEventDraft, { type: "monster_special_summoned" }>) {
  return event.sourceZone === "token" && "activatingPlayerId" in event.cause
    ? event.cause.activatingPlayerId : event.playerId;
}

export function isSummonSuccess(event: DomainEventDraft): boolean {
  return event.type === "monster_normal_summoned" || event.type === "monster_special_summoned" ||
    event.type === "battle_position_changed" && event.reason === "manual" &&
      event.from === "face_down_defense" && event.to === "attack";
}

export function respondsToSummon(effect: {
  readonly activationKind?: string | undefined;
  readonly activationEligibility?: { readonly type: string } | undefined;
}): effect is { activationKind: "card_activation"; activationEligibility: SummonEligibility } {
  return effect.activationKind === "card_activation" && effect.activationEligibility?.type === "summon_success";
}

export function summonCondition(effect: NonNullable<CardDefinition["effects"]>[number] | SpellEffect): SummonEligibility | undefined {
  if ("triggerCondition" in effect && effect.triggerCondition.type === "opponent_normal_or_special_summoned")
    return { type: "summon_success", summoningPlayer: "opponent" };
  return "activationKind" in effect && respondsToSummon(effect) ? effect.activationEligibility : undefined;
}

export interface SummonEligibility {
  type: "summon_success";
  summoningPlayer?: "opponent" | "self" | undefined;
  minimumAtk?: number | undefined;
  maximumAtk?: number | undefined;
}

export function summonBatch(timeline: GameTimeline, ref: TimingEventReference, condition: SummonEligibility,
  openingPoints: GameTimeline["timingPoints"] = []) {
  const point = openingPoints.find(p => p.timingPointId === ref.timingPointId) ??
    timeline.timingPoints.find(p => p.timingPointId === ref.timingPointId);
  const events = point?.eventGroups.find(g => g.eventGroupId === ref.eventGroupId)?.events ?? [];
  const members = events.flatMap(event => isSummonSuccess(event) && "card" in event && "playerId" in event
    ? [{ card: event.card, playerId: event.playerId, eventId: event.eventId }] : []);
  if (members[0]?.eventId !== ref.eventId) throw Error("Expected first summon success");
  return { members, condition };
}

export function eligibleSummons(context: Pick<RuleContext, "cardsById">, players: Players, controller: PlayerId,
  { members, condition }: ReturnType<typeof summonBatch>) {
  return ([0, 1] as const).flatMap(playerId => monsterSlots(players[playerId]).flatMap((card, zoneIndex) => {
    if (!card || !members.some(member => isSameCardObject(member.card, card) &&
        (!condition.summoningPlayer || (member.playerId === controller) === (condition.summoningPlayer === "self")))) return [];
    if (condition.minimumAtk !== undefined || condition.maximumAtk !== undefined) {
      if (card.position === "face_down_defense") return [];
      const atk = readMonsterStat(context.cardsById, players, card, "atk", "current");
      if (atk.status !== "value" ||
          (condition.minimumAtk !== undefined && atk.value < condition.minimumAtk) ||
          (condition.maximumAtk !== undefined && atk.value > condition.maximumAtk)) return [];
    }
    return [{ playerId, zone: "monster_zone" as const, zoneIndex, card }];
  }));
}

// Synchro and Xyz procedures have placement and success groups before their
// response. Only complete effect-draw pairs may intervene.
export function procedureResponse(point: TimingPoint | undefined) {
  const success = point?.eventGroups[1]?.events[0];
  let index = 2;
  while (point && success?.type === "monster_special_summoned") {
    const moves = point.eventGroups[index]?.events;
    const draws = point.eventGroups[index + 1]?.events;
    if (!moves?.length || draws?.length !== moves.length || !moves.every((move, i) => {
      const draw = draws[i];
      return move.type === "card_moved" && move.fromObject.zone === "deck" && move.toObject.zone === "hand" &&
        move.movementCause === "effect_resolution" && draw?.type === "card_drawn" &&
        "source" in move.cause && move.cause.source === "effect_resolution" &&
        draw.playerId !== success.playerId && draw.playerId === move.fromObject.playerId &&
        draw.playerId === move.toObject.playerId && isSameCardObject(draw.card, move.toObject.objectId);
    })) break;
    index += 2;
  }
  const window = point?.eventGroups[index]?.events[0];
  const deckOut = window?.type === "game_finished" && window.reason === "deck_out" &&
    "source" in window.cause && window.cause.source === "effect_resolution" &&
    success?.type === "monster_special_summoned" && window.loserId !== undefined && window.loserId !== success.playerId;
  return { index, window, deckOut };
}
