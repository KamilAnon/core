import { isSummonSuccess } from "../summon-success.js";
import type { TimedState } from "../timeline.js";
import { clearMarkedCounters } from "./counter-negation.js";
import { placementAmount } from "../../domain/card-counters.js";
import { type CardObjectId, isSameCardObject } from "../../domain/card-object.js";
import type { PlayingGameState } from "../../domain/state.js";
import { isContinuousCounterCause, type DomainEvent, type DomainEventDraft, type EventGroupDraft, type OperationResult, type TimingPoint, type TimingPointDraft } from "../../domain/timeline.js";
import { locateFieldSource } from "../responded-source.js";
import type { RuleContext } from "../rules/context.js";
import { activeContinuousEffects } from "../rules/continuous-influence.js";
import { applyCounterStock, increaseCounter } from "./place-counter.js";

type Events = readonly (DomainEvent | DomainEventDraft)[];

function fieldMove(event: Events[number]) {
  return event.type === "card_moved" && !event.negatedCardActivation &&
    (event.fromObject.zone === "monster_zone" || event.fromObject.zone === "spell_trap_zone" ||
      event.fromObject.zone === "field_zone") &&
    (event.toObject.zone === "graveyard" || event.method === "destroy" && !!event.clearedCounters);
}

// The movement owns the stock immediately before clearing. Read each occurrence
// once, independently of its destination or any subsequent occupants of its slot.
function movementCounts(events: Events) {
  let sent = 0;
  let setPlayers: Set<number> | undefined;
  const destroyed = new Map<string, number>();
  for (const event of events) {
    if (event.type === "battle_position_changed" && event.reason === "effect" &&
        event.from !== "face_down_defense" && event.to === "face_down_defense")
      (setPlayers ??= new Set()).add(event.playerId);
    if (event.type !== "card_moved" || !fieldMove(event)) continue;
    if (event.toObject.zone === "graveyard") sent++;
    if (event.method === "destroy" && event.clearedCounters) {
      for (const [kind, count] of Object.entries(event.clearedCounters))
        destroyed.set(kind, (destroyed.get(kind) ?? 0) + count);
    }
  }
  return { sent, destroyed, setPlayers };
}

const operationByRule = {
  own_monster_set_counter: "place_counter_on_own_monster_turned_face_down",
  field_to_grave_counter: "place_counter_per_field_card_sent_to_grave",
  destroyed_card_counters: "place_counters_from_destroyed_cards",
  flip_summon_counter: "place_counter_on_other_flip_summon",
  battle_flip_counter: "place_counter_on_other_battle_flip",
} as const;

type Rule = keyof typeof operationByRule;

function requestedAmount(rule: Rule, kind: string, playerId: number, moves?: ReturnType<typeof movementCounts>) {
  switch (rule) {
    case "own_monster_set_counter": return moves?.setPlayers?.has(playerId) ? 1 : 0;
    case "flip_summon_counter":
    case "battle_flip_counter": return moves ? 0 : 1;
    case "field_to_grave_counter": return moves?.sent ?? 0;
    case "destroyed_card_counters": return moves?.destroyed.get(kind) ?? 0;
  }
}

function summonedFields(context: Pick<RuleContext, "cardsById">, events: Events) {
  let fields: Set<string> | undefined;
  for (const e of events) {
    if (e.type !== "monster_normal_summoned" && e.type !== "monster_special_summoned") continue;
    for (const field of context.cardsById.get(e.card.definitionId)?.cardFields ?? [])
      (fields ??= new Set()).add(field);
  }
  return fields;
}

export function isSummonPlacement(e: DomainEvent) {
  return e.type === "counters_placed" && "source" in e.cause && e.cause.source === "rule" &&
    e.cause.rule === "summon_counter";
}

export function isMovementPlacement(event: DomainEvent | DomainEventDraft) {
  return event.type === "counters_placed" && "source" in event.cause && event.cause.source === "rule" &&
    (event.cause.rule === "field_to_grave_counter" || event.cause.rule === "destroyed_card_counters");
}

export function assertContinuousPlacements(context: Pick<RuleContext, "cardsById">, events: readonly DomainEvent[]) {
  let seen: Set<string> | undefined;
  let moves: ReturnType<typeof movementCounts> | undefined;
  for (const e of events) {
    if (e.type !== "counters_placed") continue;
    const cause = e.cause;
    if (!isContinuousCounterCause(cause) || cause.rule === "spell_activation_counter") continue;
    const definition = context.cardsById.get(e.card.definitionId);
    const key = JSON.stringify([e.card.instanceId, cause.effectId]);
    seen ??= new Set<string>();
    if (cause.rule === "summon_counter") {
      const effect = definition?.effects?.find(effect => effect.effectId === cause.effectId);
      const op = effect && "influence" in effect && effect.influence;
      if (seen.has(key) || !op || op.type !== "place_counters_on_summon" || op.counterType !== e.counterType ||
          !summonedFields(context, events)?.has(op.fieldId) || cause.playerId !== e.playerId || e.targetId !== undefined ||
          e.amount !== placementAmount(definition?.counterLimits, e.counterType, e.before, op.amount))
        throw new Error("Invalid summon counter placement");
      seen.add(key);
      continue;
    }
    const flipped = cause.rule === "battle_flip_counter" || cause.rule === "flip_summon_counter";
    const operation = operationByRule[cause.rule];
    if (!flipped) moves ??= movementCounts(events);
    const requested = requestedAmount(cause.rule, e.counterType, e.playerId, flipped ? undefined : moves);
    const first = events[0];
    if (cause.rule === "flip_summon_counter" && (first?.type !== "battle_position_changed" ||
        !isSummonSuccess(first) || isSameCardObject(first.card, e.card)))
      throw new Error("Missing Flip Summon for counter placement");
    if (cause.rule === "battle_flip_counter" && (first?.type !== "battle_position_changed" || first.reason !== "battle_flip" ||
        first.from !== "face_down_defense" || first.to !== "face_up_defense" ||
        !("source" in first.cause) || first.cause.source !== "battle" || isSameCardObject(first.card, e.card)))
      throw new Error("Missing battle flip for counter placement");
    if (seen.has(key) || cause.playerId !== e.playerId || e.targetId !== undefined ||
        !definition?.effects?.some(effect => "influence" in effect && effect.effectId === cause.effectId &&
          effect.influence.type === operation &&
          effect.influence.counterType === e.counterType) ||
        events.some(m => m.type === "card_moved" && isSameCardObject(m.fromObject.objectId, e.card)) ||
        e.amount !== placementAmount(definition.counterLimits, e.counterType, e.before, requested))
      throw new Error(cause.rule === "own_monster_set_counter" ? "Invalid own monster set counter placement" :
        cause.rule === "flip_summon_counter" ? "Invalid Flip Summon counter placement" :
        flipped ? "Invalid battle flip counter placement" :
        cause.rule === "destroyed_card_counters" ? "Invalid destroyed card counter placement" : "Invalid field-to-grave counter placement");
    seen.add(key);
  }
}

type Observation = { flipped: CardObjectId; rule: "battle_flip_counter" | "flip_summon_counter" } | { moves: Events; before?: PlayingGameState } | { summons: Events };

function collect(context: RuleContext, state: PlayingGameState, observation: Observation) {
  const placements: Extract<DomainEventDraft, { type: "counters_placed" }>[] = [];
  const moves = "moves" in observation ? movementCounts(observation.moves) : undefined;
  const fields = "summons" in observation ? summonedFields(context, observation.summons) : undefined;
  if ((moves && !moves.sent && !moves.destroyed.size && !moves.setPlayers) || ("summons" in observation && !fields)) return { state, placements };
  for (const playerId of [0, 1] as const) {
    for (const { source, effect } of activeContinuousEffects(context, state, playerId)) {
      const op = effect.influence;
      let rule: Rule | "summon_counter";
      let amount = 0;
      switch (op.type) {
        case operationByRule.own_monster_set_counter: rule = "own_monster_set_counter"; break;
        case operationByRule.field_to_grave_counter: rule = "field_to_grave_counter"; break;
        case operationByRule.destroyed_card_counters: rule = "destroyed_card_counters"; break;
        case operationByRule.flip_summon_counter:
        case operationByRule.battle_flip_counter:
          if (!("flipped" in observation) || op.type !== operationByRule[observation.rule] ||
              isSameCardObject(source, observation.flipped)) continue;
          rule = observation.rule; break;
        case "place_counters_on_summon":
          if (!fields?.has(op.fieldId)) continue;
          rule = "summon_counter"; amount = op.amount; break;
        default: continue;
      }
      const { counterType } = op;
      const count = rule === "summon_counter" ? amount : requestedAmount(rule, counterType, playerId, moves);
      if (!count) continue;
      if ("before" in observation && observation.before && !locateFieldSource(observation.before, source)) continue;
      const host = locateFieldSource(state, source);
      if (!host) continue;
      const result = increaseCounter(context, state, host, counterType, count, {
        source: "rule", rule, playerId, turnNumber: state.turnNumber, effectId: effect.effectId,
      });
      if (!result) continue;
      state = result.state;
      placements.push(result.event);
    }
  }
  return { state, placements };
}

// Observe only completed flips, before the next response or trigger collection.
export function collectFlip(context: RuleContext, flip: OperationResult<PlayingGameState>) {
  const group = flip.eventGroups[0];
  const event = group?.events[0];
  if (!group || event?.type !== "battle_position_changed") return flip;
  const rule = event.reason === "battle_flip" ? "battle_flip_counter" :
    isSummonSuccess(event) ? "flip_summon_counter" : undefined;
  if (!rule) return flip;
  const result = collect(context, flip.value, { flipped: event.card, rule });
  if (!result.placements.length) return flip;
  return { value: result.state, eventGroups: [{ ...group, events: [...group.events, ...result.placements] }] };
}

// A simultaneous batch counts once for each active source, regardless of the summoning player.
function collectSummon(context: RuleContext, state: PlayingGameState, group: EventGroupDraft) {
  const result = collect(context, state, { summons: group.events });
  return { state: result.state, group: appendPlacements(group, result.placements) };
}

function appendPlacements(group: EventGroupDraft, placements: Events): EventGroupDraft {
  if (!placements.length) return group;
  return { ...group, events: [...group.events, ...placements],
    ...(group.actionPaths && { actionPaths: [...group.actionPaths, ...placements.map(() => null)] }) };
}

export function collectProcedureSummons(context: RuleContext, value: PlayingGameState, points: readonly TimingPointDraft[]) {
  const timingPoints = points.map(point => ({ ...point, eventGroups: point.eventGroups.map(group => {
    const result = collectSummon(context, value, group);
    value = result.state;
    return result.group;
  }) }));
  return { value, timingPoints };
}

// Resolve each movement group before the next action or choice can inspect the stock.
export function collectAfterMoves(context: RuleContext, state: PlayingGameState, groups: EventGroupDraft[], start = 0) {
  for (let i = start; i < groups.length; i++) {
    const { group, state: afterSummon } = collectSummon(context, state, groups[i]!);
    const result = collect(context, afterSummon, { moves: group.events });
    state = result.state;
    groups[i] = appendPlacements(group, result.placements);
  }
  if (groups.length > start) {
    const removals: DomainEventDraft[] = [];
    const cleared = clearMarkedCounters(context, state, removals);
    if (removals.length) {
      groups.push({ events: removals });
      return cleared;
    }
  }
  return state;
}

// Summon procedures and battle moves are atomic. A newly summoned source cannot count its own materials.
export function collectRuleMoves(context: RuleContext, before: PlayingGameState, state: PlayingGameState,
  points: readonly TimingPoint[]): TimedState {
  if (!points.some(p => p.eventGroups.some(g => g.events.some(fieldMove)))) return { state, timingPoints: points };
  const timingPoints = points.map((point, pointIndex) => ({ ...point, eventGroups: point.eventGroups.map(group => {
    if (group.events.some(e => e.type === "card_moved" && e.movementCause === "effect_cost" ||
        isMovementPlacement(e))) return group;
    const result = collect(context, state, { moves: group.events, before });
    if (!result.placements.length) return group;
    state = result.state;
    // These placements are committed after the procedure was staged. Carry
    // only their accepted amounts into the affected intermediate boards.
    if (context.replay) for (let i = pointIndex; i < points.length - 1; i++) {
      const observed = points[i]!;
      let scene = context.replay.get(observed);
      if (scene?.status !== "playing") continue;
      for (const event of result.placements) {
        const host = locateFieldSource(scene, event.card);
        if (host) scene = applyCounterStock(scene, host, event.counterType, event.after) ?? scene;
      }
      context.replay.set(observed, scene);
    }
    return { ...group, events: [...group.events, ...result.placements.map((e, i) =>
      ({ ...e, eventId: group.events.length + i }))] };
  }) }));
  return { state, timingPoints };
}
