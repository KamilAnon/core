import { releaseCounterLevels } from "./counter-level.js";
import type { CostAction } from "../../domain/card.js";
import { withRemainingCounters, counterCount, type CounterHost } from "../../domain/card-counters.js";
import type { CostEffectAction, CounterPayment } from "../../domain/input.js";
import { withMonsterAt } from "../../domain/monster-zones.js";
import type { Players, PlayerId } from "../../domain/state.js";
import type { DomainEventDraft, EventCause, OperationResult } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { cardEventReference, createEventGroup, createOperationResult } from "../timeline.js";
import { counterHosts } from "./remove-all-counters.js";

type Distribution = Extract<CostAction, { card: { type: "counter_selection" } }>;

export function inCounterScope(scope: Distribution["card"]["scope"], payer: PlayerId, controller: PlayerId) {
  return scope === "both" || (scope === "self") === (payer === controller);
}

type ScopedPayment = Distribution | Extract<CostAction, { card: { type: "counter_scope" } }>;

function candidates(players: Players, payer: PlayerId, cost: ScopedPayment) {
  return [...counterHosts(players)].filter(host => inCounterScope(cost.card.scope, payer, host.playerId) &&
    (host.zone === "monster_zone" ? host.card.position !== "face_down_defense" : host.card.presentation === "face_up") &&
    counterCount(host.card, cost.counterType) > 0);
}

/** One entry per host, not one choice per indistinguishable counter. */
export function counterDistributions(players: Players, payer: PlayerId, cost: Distribution): CounterPayment[] {
  const hosts = candidates(players, payer, cost);
  const stock = hosts.map(h => Math.min(cost.amount, counterCount(h.card, cost.counterType)));
  const capacity = [...stock, 0];
  for (let i = hosts.length - 1; i >= 0; --i)
    capacity[i] = Math.min(cost.amount, stock[i]! + capacity[i + 1]!);
  const result: CounterPayment[] = [];
  const ids: string[] = [];
  const cards: CounterPayment["cards"][number][] = [];
  function visit(i: number, left: number) {
    if (!left) {
      result.push({ type: "remove_counter", costID: cost.card.costID, counterType: cost.counterType,
        cardInstanceIds: [...ids], cards: [...cards] });
      return;
    }
    if (capacity[i]! < left) return;
    const { playerId, zone, zoneIndex, card } = hosts[i]!;
    for (let amount = Math.min(left, stock[i]!); amount >= Math.max(0, left - capacity[i + 1]!); --amount) {
      if (!amount) { visit(i + 1, left); continue; }
      ids.push(card.instanceId);
      cards.push({ playerId, zone, zoneIndex, zoneVersion: card.zoneVersion, amount });
      visit(i + 1, left - amount);
      cards.pop();
      ids.pop();
    }
  }
  visit(0, cost.amount);
  return result;
}

function remainingStock<T extends CounterHost>(host: T, kind: string, after: number, substitutionTurn?: number) {
  const { counters } = host;
  const remaining = { ...counters };
  if (after) remaining[kind] = after;
  else delete remaining[kind];
  return withRemainingCounters(substitutionTurn ? { ...host, counterSubstitutionTurn: substitutionTurn } : host, remaining);
}

export function payDistributedCounters(players: Players, payer: PlayerId, cost: ScopedPayment,
  selection: CostEffectAction | undefined, cause: EventCause, substitutionTurn?: number): OperationResult<Players> {
  const invalid = () => new GameRuleError("INVALID_EFFECT_SELECTION", "Invalid counter payment");
  const { counterType } = cost;
  const hosts = candidates(players, payer, cost);
  if (cost.amount === "all") {
    if (!hosts.length) throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "No counters in the payment scope");
    selection = { type: "remove_counter", costID: cost.card.costID, counterType,
      cardInstanceIds: hosts.map(h => h.card.instanceId),
      cards: hosts.map(({ playerId, zone, zoneIndex, card }) => ({
        playerId, zone, zoneIndex, zoneVersion: card.zoneVersion, amount: counterCount(card, counterType),
      })) };
  } else if (selection?.type !== "remove_counter" ||
      (selection.depletionReplacementEffectId !== undefined && !selection.substitute) || selection.costID !== cost.card.costID ||
      selection.counterType !== counterType || selection.cards.length !== selection.cardInstanceIds.length ||
      new Set(selection.cardInstanceIds).size !== selection.cards.length ||
      selection.cards.reduce((sum, c) => sum + c.amount, 0) !== cost.amount) throw invalid();
  const updated = { ...players };
  const events: DomainEventDraft[] = [];
  for (const [i, payment] of selection.cards.entries()) {
    const { playerId, zone, zoneIndex, zoneVersion, amount } = payment;
    const host = hosts.find(h => h.playerId === playerId && h.zone === zone && h.zoneIndex === zoneIndex);
    if (!host || host.card.instanceId !== selection.cardInstanceIds[i] || host.card.zoneVersion !== zoneVersion)
      throw invalid();
    const before = counterCount(host.card, counterType);
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > before) throw invalid();
    const after = before - amount;
    events.push({ type: "counters_removed", ...(selection.substitute && { substitute: true as const }), cause, playerId, zone, zoneIndex, amount, before, after, counterType,
      card: cardEventReference(host.card) });
    const player = updated[playerId];
    if (host.zone === "monster_zone") {
      updated[playerId] = withMonsterAt(player, zoneIndex,
        releaseCounterLevels(remainingStock(host.card, counterType, after, substitutionTurn), cause, events));
    } else {
      const card = remainingStock(host.card, counterType, after, substitutionTurn);
      updated[playerId] = zone === "field_zone" ? { ...player, fieldZone: card }
        : { ...player, spellTrapZone: player.spellTrapZone.map((slot, j) => j === zoneIndex ? card : slot) };
    }
  }
  return createOperationResult(updated, [createEventGroup(events)]);
}
