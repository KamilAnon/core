import { releaseCounterLevels } from "./counter-level.js";
import { withRemainingCounters, hasCounterGrant, qualifiesForCounter, requiresCounterQualification } from "../../domain/card-counters.js";
import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { monsterSlots, withMonsterAt } from "../../domain/monster-zones.js";
import type { PlayingGameState } from "../../domain/state.js";
import { statZoneDependencies } from "../../domain/stat-zone-count.js";
import type { DomainEventDraft, EventGroup, TimingPoint } from "../../domain/timeline.js";
import { fieldCounterNegations, monsterCounterNegation, activeContinuousEffects, hasContinuousInfluence } from "../rules/continuous-influence.js";
import type { RuleContext } from "../rules/context.js";
import { cardEventReference, type TimedState } from "../timeline.js";

export function monsterCounterQualificationNegated(context: RuleContext, state: PlayingGameState, card: CardObjectId) {
  if (monsterCounterNegation(context, state, card)) return true;
  return ([0, 1] as const).some(id => hasContinuousInfluence(context, state, id,
    op => op.type === "negate_monster_counter_qualification"));
}

/** When suppression starts, clear all dependent kinds together without touching unrelated stock. */
export function clearNegatedCounters(context: RuleContext, state: PlayingGameState,
  sourceCard: CardObjectId, events: DomainEventDraft[]) {
  const established = ([0, 1] as const).some(id => [...activeContinuousEffects(context, state, id)].some(({ source, effect }) =>
    effect.influence.type === "negate_monster_counter_qualification" && isSameCardObject(source, sourceCard)));
  if (!established) return state;
  return clearDependentCounters(context, state, events);
}

export function clearDependentCounters(context: RuleContext, state: PlayingGameState,
  events: DomainEventDraft[], beforeExpiry?: PlayingGameState, negations?: ReturnType<typeof fieldCounterNegations>) {
  const players = { ...state.players };
  for (const playerId of [0, 1] as const) {
    for (const [zoneIndex, host] of monsterSlots(players[playerId]).entries()) {
      if (!host?.counters) continue;
      const counterNegation = negations?.(host.definitionId, host);
      if (negations && !counterNegation) continue;
      const { counters } = host;
      const retained = { ...counters };
      const cause = { source: "rule", rule: beforeExpiry ? "turn_end_influence_expiry" : "counter_qualification_negated",
        playerId: beforeExpiry ? state.activePlayerId : playerId, turnNumber: state.turnNumber } as const;
      for (const [counterType, amount] of Object.entries(counters)) {
        if (!requiresCounterQualification(counterType)) continue;
        if (beforeExpiry) {
          const definition = context.cardsById.get(host.definitionId);
          if (!hasCounterGrant(beforeExpiry.players[playerId], counterType) ||
              hasCounterGrant(state.players[playerId], counterType) ||
              definition && qualifiesForCounter(definition, "monster_zone", counterType)) continue;
        }
        delete retained[counterType];
        events.push({ type: "counters_removed", playerId, zone: "monster_zone", zoneIndex,
          ...(counterNegation && { counterNegation }), card: cardEventReference(host), counterType, amount, before: amount, after: 0,
          cause });
      }
      if (Object.keys(retained).length === Object.keys(counters).length) continue;
      players[playerId] = withMonsterAt(players[playerId], zoneIndex,
        releaseCounterLevels(withRemainingCounters(host, retained), cause, events));
    }
  }
  return { ...state, players };
}

type CounterRemoval = Extract<DomainEventDraft, { type: "counters_removed" | "monster_level_changed" }>;
export function clearMarkedCounters(context: RuleContext, state: PlayingGameState, events: DomainEventDraft[]) {
  if (!statZoneDependencies(context.cardsById).counterSuppression) return state;
  return clearDependentCounters(context, state, events, undefined, fieldCounterNegations(context, state));
}

type CounterGroup = { eventGroupId: number; events: (CounterRemoval & { eventId: number })[] };
type UpdatedPoint = Omit<TimingPoint, "eventGroups"> & { eventGroups: (EventGroup | CounterGroup)[] };

// An arrival or flip can establish suppression even without a placement.
export function applyCounterNegations(context: RuleContext, state: PlayingGameState, timingPoints: readonly TimingPoint[]):
  TimedState | { state: PlayingGameState; timingPoints: (TimingPoint | UpdatedPoint)[] } {
  const events: CounterRemoval[] = [];
  const point = timingPoints.at(-1);
  if (!point) return { state, timingPoints };
  const cleared = clearMarkedCounters(context, state, events);
  if (!events.length) return { state, timingPoints };
  const group = { eventGroupId: point.eventGroups.length, events: events.map((e, eventId) => ({ ...e, eventId })) };
  return { state: cleared, timingPoints: [...timingPoints.slice(0, -1),
    { ...point, eventGroups: [...point.eventGroups, group] }] };
}
