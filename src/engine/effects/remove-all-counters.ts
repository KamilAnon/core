import { releaseCounterLevels } from "./counter-level.js";
import { counterCount, withRemainingCounters } from "../../domain/card-counters.js";
import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import type { CardInState } from "../../domain/card-filter.js";
import type { ResolutionAction } from "../../domain/card.js";
import { locateMonsterObject, monsterSlots, withMonsterAt } from "../../domain/monster-zones.js";
import type { Players, PlayingGameState } from "../../domain/state.js";
import type { DomainEventDraft, EventCause, OperationResult } from "../../domain/timeline.js";
import { createEventGroup, createOperationResult, cardEventReference } from "../timeline.js";

export function* counterHosts(players: Players) {
  for (const playerId of [0, 1] as const) {
    const player = players[playerId];
    for (const [zoneIndex, card] of monsterSlots(player).entries())
      if (card?.counters) yield { playerId, zone: "monster_zone" as const, zoneIndex, card };
    for (const [zoneIndex, card] of player.spellTrapZone.entries())
      if (card?.counters) yield { playerId, zone: "spell_trap_zone" as const, zoneIndex, card };
    if (player.fieldZone?.counters)
      yield { playerId, zone: "field_zone" as const, zoneIndex: 0, card: player.fieldZone };
  }
}

// These guards were applied at resolution. Neither the original
// source nor the recipient's current susceptibility is checked again.
export function replaceWithGuard(state: PlayingGameState, card: CardInState["card"], cause: EventCause) {
  if ("destructionProtectionThisTurn" in card && card.destructionProtectionThisTurn) {
    const host = locateMonsterObject(state.players, card);
    if (host?.monster.destructionProtectionThisTurn) {
      const { playerId, zoneIndex, monster: { destructionProtectionThisTurn, ...rest } } = host;
      const player = withMonsterAt(state.players[playerId], zoneIndex, rest);
      return createOperationResult({ ...state, players: { ...state.players, [playerId]: player } },
        [createEventGroup([{ type: "destruction_protection", cause, card: cardEventReference(host.monster),
          turnNumber: state.turnNumber, change: "consumed" }])]);
    }
  }
  const counterType = Object.keys(card.counterGuards ?? {}).find(kind => counterCount(card, kind) > 0);
  if (!counterType) return;
  return removeCounters(state, cause, {
    actionType: "remove_source_counters", counterType, quantity: { exact: 1 },
  }, { card, placementReplacement: true });
}

type SourceRemoval = Extract<ResolutionAction, { actionType: "remove_source_counters" }>;

export function removalAmount(before: number, quantity: SourceRemoval["quantity"]) {
  if (quantity === "all") return before;
  if ("upTo" in quantity) return Math.min(quantity.upTo, before);
  return before >= quantity.exact ? quantity.exact : 0;
}

/** Removal affects the counters, not the cards carrying them. All changes share one event group. */
export function removeCounters(state: PlayingGameState, cause: EventCause,
  action: SourceRemoval | Extract<ResolutionAction, { actionType: "remove_all_counters" }>,
  replacement?: { card: CardObjectId; effectId: number } | { card: CardObjectId; placementReplacement: true }): OperationResult<PlayingGameState> {
  const players = { ...state.players };
  const events: DomainEventDraft[] = [];
  const fromPlacement = replacement && "placementReplacement" in replacement;
  const source = replacement?.card ?? ("source" in cause && cause.source === "effect_resolution" ? cause.sourceCard : undefined);
  for (const host of counterHosts(state.players)) {
    const { zone, zoneIndex, playerId } = host;
    const player = players[playerId];
    const remaining = { ...host.card.counters };
    if (action.actionType === "remove_source_counters" && (!source || !isSameCardObject(host.card, source))) continue;
    for (const [counterType, before] of Object.entries(remaining)) {
      if (action.actionType === "remove_source_counters" && action.counterType !== counterType) continue;
      const amount = action.actionType === "remove_all_counters" ? before : removalAmount(before, action.quantity);
      if (!amount) continue;
      const after = before - amount;
      if (after) remaining[counterType] = after;
      else delete remaining[counterType];
      events.push({ type: "counters_removed", playerId, zone, zoneIndex, card: cardEventReference(host.card),
        cause, counterType, amount, before, after, ...(fromPlacement
          ? { placementReplacement: true as const } : replacement && { replacementEffectId: replacement.effectId }) });
    }
    const guard = fromPlacement && action.actionType === "remove_source_counters"
      ? action.counterType : undefined;
    if (host.zone === "monster_zone") {
      players[playerId] = withMonsterAt(player, zoneIndex,
        releaseCounterLevels(withRemainingCounters(host.card, remaining, guard), cause, events));
    } else {
      const updated = withRemainingCounters(host.card, remaining, guard);
      players[playerId] = zone === "field_zone" ? { ...player, fieldZone: updated }
        : { ...player, spellTrapZone: player.spellTrapZone.map((slot, i) => i === zoneIndex ? updated : slot) };
    }
  }
  if (!events.length) return createOperationResult(state, [createEventGroup([{
    type: "effect_not_applied", cause, actionType: action.actionType, reason: "no_eligible_cards",
  }])]);
  return createOperationResult({ ...state, players }, [createEventGroup(events)]);
}
