import { applyCounterLevel } from "./counter-level.js";
import { monsterCounterQualificationNegated } from "./counter-negation.js";
import { allowsCounterSupply, counterRecipients } from "./counter-supply.js";
import type { ResolutionAction, SpellEffect } from "../../domain/card.js";
import { counterCount, placementAmount, requiresCounterQualification } from "../../domain/card-counters.js";
import { instantiateCardFilter } from "../../domain/card-filter.js";
import { type CardObjectId, isSameCardObject } from "../../domain/card-object.js";
import { monsterAt, withMonsterAt } from "../../domain/monster-zones.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import { isContinuousCounterCause, type DomainEventDraft, type EventCause, type OperationResult } from "../../domain/timeline.js";
import { filterCards } from "../card-filter.js";
import { locateFieldSource } from "../responded-source.js";
import type { RuleContext } from "../rules/context.js";
import { hasContinuousInfluence } from "../rules/continuous-influence.js";
import { replacePlayer } from "../rules/shared.js";
import { cardEventReference, createEventGroup, createOperationResult } from "../timeline.js";
import type { EffectTargetsById } from "./target.js";

type Placement = Extract<ResolutionAction, { actionType: "place_counter" }>;

function isGroupPlacement(action: Placement): action is Extract<Placement, { source: { type: "own_monsters" } }> {
  return action.source.type === "own_monsters";
}

export function placeCounter(
  context: RuleContext, state: PlayingGameState, perspective: PlayerId,
  activation: SpellEffect["activation"], targets: EffectTargetsById,
  action: Placement, cause: EventCause,
  summonedMonster?: CardObjectId, destroyedCount?: number, battleOpponent?: CardObjectId,
): OperationResult<PlayingGameState> {
  const amount = typeof action.amount === "number" ? action.amount : destroyedCount;
  if (!amount) return createOperationResult(state, []);
  const targetId = action.source.type === "target" ? action.source.targetID : undefined;
  const binding = targetId === undefined ? {} : { targetId };
  const miss = (reason: "target_missing" | "source_missing" | "no_eligible_cards") => createOperationResult(state,
    [createEventGroup([{ type: "effect_not_applied", actionType: action.actionType, cause, ...binding, reason }])]);

  type Host = NonNullable<ReturnType<typeof locateFieldSource>>;
  let recipients: Iterable<{ host: Host; kind: string }>;
  if (isGroupPlacement(action)) {
    recipients = counterRecipients(context, state, perspective, action.counterType);
  } else if (targetId !== undefined) {
    // Recheck the original occurrences against one snapshot. Never fill a missing slot.
    const hosts = (targets.get(targetId) ?? []).map(t => locateFieldSource(state, t.card))
      .filter((host): host is Host => !!host);
    if (!hosts.length) return miss("target_missing");
    const filter = activation.find(a => a.selection.target.targetID === targetId)?.selection.target.filter;
    if (!filter) return miss("no_eligible_cards");
    const eligible = filterCards(context, state, instantiateCardFilter(filter, perspective), "target");
    const kind = action.counterType;
    recipients = hosts.filter(host => eligible.some(c => isSameCardObject(c.card, host.card)) &&
      allowsCounterSupply(context, state, host, kind)).map(host => ({ host, kind }));
  } else {
    const reference = action.source.type === "triggering_battle_opponent" ? battleOpponent :
      action.source.type === "summoned_monster" ? summonedMonster :
      "source" in cause && cause.source === "effect_resolution" ? cause.sourceCard : undefined;
    const host = reference && locateFieldSource(state, reference);
    if (!host || action.source.type === "triggering_battle_opponent" && host.zone !== "monster_zone") return miss("source_missing");
    if (action.source.type !== "effect_source" && !allowsCounterSupply(context, state, host, action.counterType))
      return miss("no_eligible_cards");
    recipients = [{ host, kind: action.counterType }];
  }

  const events: DomainEventDraft[] = [];
  let next = state;
  for (const { host, kind } of recipients) {
    const placed = increaseCounter(context, next, host, kind, amount, cause, binding, action.grantDestructionReplacement,
      "limit" in action ? action.limit : undefined);
    if (!placed) continue;
    events.push(placed.event);
    next = placed.state;
    if (action.setLevelWhilePresent && host.zone === "monster_zone") {
      const player = next.players[host.playerId];
      const monster = monsterAt(player, host.zoneIndex)!;
      const changed = applyCounterLevel(context, monster, kind, action.setLevelWhilePresent, cause, events);
      if (changed !== monster)
        next = { ...next, players: replacePlayer(next.players, withMonsterAt(player, host.zoneIndex, changed)) };
    }
  }
  return events.length ? createOperationResult(next, [createEventGroup(events)]) : miss("no_eligible_cards");
}

export function increaseCounter(
  context: RuleContext, state: PlayingGameState, host: NonNullable<ReturnType<typeof locateFieldSource>>,
  counterType: string, requested: number, cause: EventCause, binding: { targetId?: number } = {}, grant = false, limit?: number,
) {
  const { playerId, zone, zoneIndex, card } = host;
  if (binding.targetId === undefined && zone === "monster_zone" && requiresCounterQualification(counterType) &&
      monsterCounterQualificationNegated(context, state, card)) return;
  const battle = state.battleContinuation?.calculation;
  if (battle?.status === "calculated" && battle.pendingDestruction.some(p => isSameCardObject(p.card, card)))
    return;

  // Resistance applies to placement on the current monster, not to targeting
  // or to the counters it already carries.
  if (zone === "monster_zone" && "source" in cause && (cause.source === "effect_resolution" ||
      isContinuousCounterCause(cause))) {
    const sourceType = cause.source === "effect_resolution"
      ? context.cardsById.get(cause.sourceCard.definitionId)?.cardType : "monster";
    if (hasContinuousInfluence(context, state, playerId, op =>
      op.type === "protect_own_monsters_from_counter_placement" && op.sourceType === sourceType))
      return;
  }
  const before = counterCount(card, counterType);
  const limits = context.cardsById.get(card.definitionId)?.counterLimits;
  const amount = placementAmount(limits, counterType, before, requested, limit);
  if (!amount) return;
  const after = before + amount;
  if (!Number.isSafeInteger(after)) return;
  const placed = applyCounterStock(state, host, counterType, after, grant ? amount : 0);
  if (!placed || zone !== "monster_zone" && zone !== "spell_trap_zone" && zone !== "field_zone") return;
  const event: Extract<DomainEventDraft, { type: "counters_placed" }> = {
    type: "counters_placed", cause, ...binding, card: cardEventReference(card), playerId,
    zone, zoneIndex, counterType, amount, before, after,
  };
  return { state: placed, event };
}

/** Apply a known stock without checking placement eligibility again. */
export function applyCounterStock(state: PlayingGameState, host: NonNullable<ReturnType<typeof locateFieldSource>>,
  counterType: string, after: number, granted = 0) {
  const { playerId, zone, zoneIndex, card } = host;
  const player = state.players[playerId];
  const counters = { ...card.counters, [counterType]: after };
  const stock = { counters, ...(granted > 0 && { counterGuards: {
    ...card.counterGuards, [counterType]: counterCount({ counters: card.counterGuards }, counterType) + granted,
  } }) };
  let updated;
  if (zone === "monster_zone") {
    const monster = monsterAt(player, zoneIndex);
    if (!monster || monster.position === "face_down_defense") return;
    updated = withMonsterAt(player, zoneIndex, { ...monster, ...stock });
  } else if (zone === "spell_trap_zone" || zone === "field_zone") {
    const slot = zone === "field_zone" ? player.fieldZone : player.spellTrapZone[zoneIndex];
    if (!slot || slot.presentation === "face_down") return;
    updated = zone === "field_zone" ? { ...player, fieldZone: { ...slot, ...stock } }
      : { ...player, spellTrapZone: player.spellTrapZone.map((c, i) => i === zoneIndex ? { ...slot, ...stock } : c) };
  } else return;
  return { ...state, players: replacePlayer(state.players, updated) };
}
