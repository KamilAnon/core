import { declaredLifePointRecipient } from "./life-point-validation.js";
import { freezeStatAmounts, readStatAmount, type StatAmounts } from "../domain/stat-result.js";
import type { ResolutionSegment, ResolutionAction } from "../domain/card.js";
import { isSameCardObject } from "../domain/card-object.js";
import { getOpponentPlayerId } from "../domain/state.js";
import type { DomainEvent, TimingPoint, EventGroup } from "../domain/timeline.js";
import { sameHistoryIdentity as same } from "./history-binding.js";

type Summon = Extract<DomainEvent, { type: "monster_special_summoned" }>;
type Material = Extract<ResolutionAction, { actionType: "ritual_summon" | "fusion_summon_with_materials" }>;
type Fact = { event: DomainEvent; point: TimingPoint; group: EventGroup; path: readonly number[] | null | undefined };

function materialChoiceGroup(group: EventGroup) {
  const first = group.events[0];
  return first?.type === "card_selected" && first.selectionId === 0 &&
    group.events[1]?.type === "card_selected" && group.events[1].selectionId === 1;
}

/** The release and the landing are two timing points of one operation.
 * Match by producer, not by distance to the end of the chain link. */
export function materialSteps(points: readonly TimingPoint[], segments: readonly ResolutionSegment[],
  cause: DomainEvent["cause"], amounts: ReadonlyMap<ResolutionAction, number> = new Map()) {
  if (!("source" in cause) || cause.source !== "effect_resolution") throw Error("Invalid material summon cause");
  const actor = cause.activatingPlayerId;
  const facts: Fact[] = points.flatMap(point => point.eventGroups.flatMap(group => group.events.flatMap((event, i) =>
    same(event.cause, cause) ? [{ event, group, point, path: group.actionPaths?.[i] }] : [])));
  const completion = facts.filter(f => f.event.type === "chain_resolved");
  const end = completion[0];
  const resolved = end?.event;
  const terminal = facts.find(f => f.event.type === "game_finished");
  const deckOut = terminal?.event.type === "game_finished" && terminal.event.reason === "deck_out";
  const skipped = facts.some(f => f.event.type === "effect_not_applied");
  if (!deckOut && (completion.length !== 1 || end?.point.closedBy !== "effect_resolution_completed" ||
      resolved?.type !== "chain_resolved" || resolved.outcome !== (skipped ? "not_applied" : "applied")))
    throw Error("Invalid material summon link completion");
  const actions = segments.flatMap((s, i) => s.actions.map((action, j) => ({ action, path: [i, j] })));
  const byAction = new Map<ResolutionAction, Fact[]>();
  const completedAt = end ? facts.indexOf(end) : facts.length;
  const spent = new Set<string>();
  for (const [index, fact] of facts.entries()) {
    const { event, path } = fact;
    if (event.type === "chain_resolution_started" && resolved?.type === "chain_resolved" &&
        (event.sequenceId !== resolved.sequenceId || event.startingChainNumber !== resolved.chainNumber ||
          fact !== facts[0])) throw Error("Wrong material summon start");
    const relevant = event.type === "card_moved" && event.movementCause === "effect_resolution" ||
      event.type === "card_selected" || event.type === "damage_inflicted" || event.type === "life_points_recovered" ||
      event.type === "card_drawn" || event.type === "monster_special_summoned" || event.type === "effect_not_applied";
    if (!relevant && !path) continue;
    const action = path ? segments[path[0]!]?.actions[path[1]!] : actions.length === 1 ? actions[0]!.action : undefined;
    if (!action || index > completedAt) throw Error("Invalid material summon action attribution");
    const group = byAction.get(action) ?? [];
    group.push(fact);
    byAction.set(action, group);
    if (event.type === "card_moved" && event.movementCause === "effect_resolution") {
      if (event.card.instanceId !== event.fromObject.objectId.instanceId ||
          event.card.instanceId !== event.toObject.objectId.instanceId ||
          event.fromObject.objectId.zoneVersion + 1 !== event.toObject.objectId.zoneVersion)
        throw Error("Invalid material summon object transition");
      const key = JSON.stringify([event.fromObject.objectId.instanceId, event.fromObject.objectId.zoneVersion]);
      if (spent.has(key)) throw Error("Repeated material object");
      spent.add(key);
    }
  }
  const steps = new Map<Summon, { action: Material; release: EventGroup; choices: EventGroup;
    move: Extract<DomainEvent, { readonly type: "card_moved" }>; completion: EventGroup | undefined }>();
  const results = new Map<string, DomainEvent>();
  const frozen = new Map<string, StatAmounts>();
  const choices = new Map<number, Extract<DomainEvent, { type: "card_selected" }>[]>();
  let lastPayment = -1, lethalSegment = -1, lethalIndex = -1;
  for (const { action, path } of actions) {
    const entries = byAction.get(action) ?? [];
    const events = entries.map(f => f.event);
    const guard = action.requires && results.get(action.requires.resultID);
    const stopped = lethalSegment >= 0 && (lethalSegment !== path[0] || path[1]! > lethalIndex);
    if (stopped || action.requires && (!guard || action.requires.type === "discarded_different_name" &&
        (guard.type !== "card_moved" || guard.card.definitionId === cause.sourceCard.definitionId))) {
      if (events.length) throw Error("Invalid material summon dependency");
      continue;
    }
    if (deckOut && !events.length) continue;
    for (const e of events) {
      if ("successfulResultID" in e && e.successfulResultID) {
        if (!("resultID" in action) || e.successfulResultID !== action.resultID ||
            results.has(e.successfulResultID)) throw Error("Wrong material result producer");
        results.set(e.successfulResultID, e);
      }
      if (e.type === "damage_inflicted" && e.newLifePoints === 0) {
        lethalSegment = path[0]!;
        const range = segments[lethalSegment]?.simultaneousActions;
        lethalIndex = range && path[1]! >= range[0] && path[1]! <= range[1] ? range[1] : path[1]!;
      }
    }
    if (action.actionType === "modify_monster_stat" && action.resultID) {
      const readings = freezeStatAmounts(events);
      if (readings) frozen.set(action.resultID, readings);
    }
    if (action.actionType === "damage" || action.actionType === "recover_life_points") {
      const amount = typeof action.amount !== "number" && action.amount.type === "stat_result"
        ? readStatAmount(frozen.get(action.requires!.resultID), action.amount) : amounts.get(action) ?? action.amount;
      if (!events.length && (amount === 0 || typeof amount !== "number")) continue;
      const event = events[0];
      if (events.length !== 1 ||
          !(event?.type === "damage_inflicted" && event.damageType === "effect" && action.actionType === "damage" ||
            event?.type === "life_points_recovered" && action.actionType === "recover_life_points") ||
          declaredLifePointRecipient(event) !== (action.targetPlayer.relativePlayer === "self" ? actor : getOpponentPlayerId(actor)) ||
          (typeof amount === "number" ? event.amount !== amount : !("multiplier" in amount) || event.amount % amount.multiplier))
        throw Error("Invalid material summon LP prefix");
    }
    if (action.actionType === "draw") {
      const receiver = action.source.player.relativePlayer === "self" ? actor : getOpponentPlayerId(actor);
      const moves = events.filter(e => e.type === "card_moved");
      const draws = events.filter(e => e.type === "card_drawn");
      if (moves.length !== action.source.count || draws.length !== moves.length || moves.some((move, n) => {
        const draw = draws[n];
        return move.method !== "move" || move.movementCause !== "effect_resolution" ||
          move.fromObject.zone !== "deck" || move.fromObject.zoneIndex !== 0 || move.fromObject.playerId !== receiver ||
          move.toObject.zone !== "hand" || move.toObject.playerId !== receiver ||
          !draw || draw.playerId !== receiver || draw.deckIndex !== 0 || events.indexOf(draw) <= events.indexOf(move) ||
          !isSameCardObject(draw.card, move.toObject.objectId) || move.card.definitionId !== draw.card.definitionId ||
          move.card.ownerId !== draw.card.ownerId;
      })) throw Error("Invalid material summon draw prefix");
    }
    if (action.actionType === "selection" && action.selection.type === "choose_cards") {
      const selection = action.selection;
      const selected = events.filter(e => e.type === "card_selected");
      if (selected.length && (selection.maximumBound ? selected.length < selection.count : selected.length !== selection.count) ||
          selected.some(e => e.selectionId !== selection.selectionID || e.disclosure.type !== selection.disclosure ||
          e.disclosure.type === "selecting_player_only" && e.disclosure.selectingPlayerId !== actor))
        throw Error("Invalid material summon choice prefix");
      choices.set(selection.selectionID, selected);
    }
    if (action.actionType === "random_hand_discard") {
      const move = events[0];
      const discarder = action.relativePlayer === "opponent" ? getOpponentPlayerId(actor) : actor;
      if (events.length !== 1 || !(move?.type === "effect_not_applied" && move.actionType === action.actionType &&
          move.reason === "no_eligible_cards" || move?.type === "card_moved" && move.method === "discard" &&
          move.randomlySelectedBy === getOpponentPlayerId(discarder) && move.fromObject.zone === "hand" &&
          move.fromObject.playerId === discarder && move.toObject.zone === "graveyard" && move.toObject.playerId === move.card.ownerId &&
          move.successfulResultID === action.resultID)) throw Error("Invalid material summon discard prefix");
    }
    if (action.actionType === "send_to_grave" && action.source.type === "selection") {
      const selected = choices.get(action.source.selectionID) ?? [];
      const moved = events.filter(e => e.type === "card_moved").filter(e => e.movementCause === "effect_resolution");
      if (selected.length && moved.length === selected.length && moved[0]?.successfulResultID !== action.resultID)
        throw Error("Missing selected send result");
      for (const move of moved) if (move.method !== "move" || !selected.some(c =>
          isSameCardObject(c.card, move.fromObject.objectId) && c.location.zone === move.fromObject.zone &&
          c.location.playerId === move.fromObject.playerId && c.card.definitionId === move.card.definitionId &&
          move.toObject.zone === "graveyard" && move.toObject.playerId === move.card.ownerId))
        throw Error("Invalid material summon hand prefix");
    }
    if (action.actionType !== "fusion_summon_with_materials" && action.actionType !== "ritual_summon") continue;
    if (!entries.length && action.actionType === "fusion_summon_with_materials" &&
        (action.optional || action.requireOpponentMonster)) continue;
    const first = entries[0];
    if (events.length === 1 && first?.event.type === "effect_not_applied" &&
        first.event.actionType === action.actionType && first.event.reason === "no_eligible_cards") continue;
    const release = entries.find(f => f.event.type === "card_moved");
    const move = entries.at(-2)?.event;
    const summon = entries.at(-1);
    if (!first || !release || !summon || first.point !== release.point ||
        !first.point.eventGroups[0]?.events.some(e => same(e.cause, cause)) ||
        first.point.closedBy !== "effect_resolution_segment_completed" ||
        first.point.eventGroups.at(-2) !== first.group || first.point.eventGroups.at(-1) !== release.group ||
        !materialChoiceGroup(first.group) || points.indexOf(first.point) <= lastPayment ||
        points.indexOf(summon.point) <= points.indexOf(first.point) ||
        move?.type !== "card_moved" || move.successfulResultID !== action.resultID ||
        summon.event.type !== "monster_special_summoned" || summon.event.playerId !== actor ||
        summon.event.summonMethod !== (action.actionType === "ritual_summon" ? "ritual_summon" : "fusion_summon") ||
        !isSameCardObject(move.toObject.objectId, summon.event.card) ||
        entries.slice(0, -2).some(f => f.group !== first.group && f.group !== release.group))
      throw Error("Invalid Fusion or Ritual Summon material step");
    lastPayment = points.indexOf(first.point);
    steps.set(summon.event, { action, release: release.group, choices: first.group, move, completion: end?.group });
  }
  return steps;
}
