import { declaredLifePointRecipient } from "./life-point-validation.js";
import { isCounterReplacement } from "../domain/card-counters.js";
import { isSuccessFact } from "./effects/success-fact.js";
import { isSameCardObject } from "../domain/card-object.js";
import type { ResolutionAction, ResolutionSegment } from "../domain/card.js";
import { getOpponentPlayerId } from "../domain/state.js";
import type { DomainEvent, EventGroup, GameTimeline } from "../domain/timeline.js";
import { bindHistoryActivationDefinition, historyEventAt, isActivationEvent, resolutionTargetsAt, sameHistoryIdentity as same } from "./history-binding.js";
import type { RuleContext } from "./rules/context.js";

// Unambiguous facts can also expose a deleted group attribution. Movement
// facts can have many producers and are checked by the corresponding operation.
function operationOf(event: DomainEvent) {
  switch (event.type) {
    case "damage_inflicted": return event.damageType === "effect" ? "damage" : undefined;
    case "life_points_recovered": return "recover_life_points";
    case "counters_removed": return !isCounterReplacement(event) ? "remove_all_counters" : "destroy";
    case "counters_placed": return "place_counter";
    case "card_drawn": return "draw";
    case "card_destroyed": return "destroy";
    case "chain_effect_negated": return "negate_effect";
    case "attack_eligibility_lost": return event.reason === "attack_negated" ? "negate_attack" : undefined;
    case "chain_activation_negated": return "negate_activation";
    case "player_influence_applied": return "apply_player_influence";
  }
}

/** Recover each producer's original batches without guessing from event adjacency. */
export function actionRuns(group: EventGroup, segments: readonly ResolutionSegment[]):
    { events: EventGroup["events"]; actionIndex: number | undefined }[] {
  const shared = group.simultaneous;
  if (!shared) return [{ events: group.events, actionIndex: undefined }];
  const segment = segments[shared.segmentIndex];
  const range = segment?.simultaneousActions;
  // A rule consequence can share the group without becoming a resolution
  // action. Batches count the producer's facts, not every event in the group.
  const facts = group.events.flatMap((event, i) => {
    const path = group.actionPaths?.[i];
    if (path) return [{ event, path }];
    if ("source" in event.cause && event.cause.source === "rule") return [];
    throw Error("Missing simultaneous producer");
  });
  const cause = facts[0]?.event.cause;
  if (!segment || !range || !cause || !("source" in cause) || cause.source !== "effect_resolution")
    throw Error("Missing simultaneous action declaration");
  let cursor = 0, previous = range[0];
  const batches = shared.runs.map(({ actionIndex, count }) => {
    const action = segment.actions[actionIndex];
    if (actionIndex < previous || actionIndex > range[1] || !action || action.actionType === "selection")
      throw Error("Invalid simultaneous action order or range");
    const lp = action.actionType === "damage" || action.actionType === "recover_life_points";
    if (lp && cursor && actionIndex === previous) throw Error("Duplicate simultaneous LP action");
    previous = actionIndex;
    if (lp && count !== 1) throw Error("Duplicate simultaneous LP action");
    const events = facts.slice(cursor, cursor + count).map(({ event, path }) => {
      if (path[0] !== shared.segmentIndex || path[1] !== actionIndex)
        throw Error("Wrong simultaneous producer");
      if (!same(event.cause, cause)) throw Error("Mixed simultaneous effect sources");
      assertActionResult(event, action, shared.segmentIndex, actionIndex);
      return event;
    });
    cursor += count;
    return { events, actionIndex };
  });
  if (cursor !== facts.length) throw Error("Invalid simultaneous group coverage");
  return batches;
}

function assertActionResult(event: DomainEvent, action: ResolutionAction, segmentIndex: number, actionIndex: number) {
  const cause = event.cause;
  if (!("source" in cause) || cause.source !== "effect_resolution")
    throw Error("Missing simultaneous resolution");
  const operation = operationOf(event);
  if (operation && action.actionType !== operation &&
      !(event.type === "counters_removed" && action.actionType === "remove_source_counters")) throw Error("Wrong simultaneous action responsibility");
  if (action.actionType === "damage" || action.actionType === "recover_life_points") {
    const player = action.targetPlayer.relativePlayer === "self" ? cause.activatingPlayerId :
      getOpponentPlayerId(cause.activatingPlayerId);
    if (!(action.actionType === "damage" && event.type === "damage_inflicted" && event.damageType === "effect" ||
          action.actionType === "recover_life_points" && event.type === "life_points_recovered" &&
            event.successfulResultID === action.resultID) ||
        declaredLifePointRecipient(event) !== player || typeof action.amount === "number" && event.amount !== action.amount ||
        event.newLifePoints !== (event.type === "damage_inflicted" ? Math.max(0, event.previousLifePoints - event.amount) :
          event.previousLifePoints + event.amount))
      throw Error("Invalid simultaneous LP action");
  } else if (event.type === "player_influence_applied" && (event.influence.provenance.type !== "effect_resolution" ||
      !same(event.influence.provenance.actionPath, [segmentIndex, actionIndex])))
    throw Error("Wrong simultaneous action responsibility");
}

export function assertUnmarkedAction(event: DomainEvent, resolution: readonly ResolutionSegment[]) {
  if ("successfulResultID" in event && event.successfulResultID &&
      resolution.some(s => s.actions.some(a => (a.actionType === "return_to_owner_hand" || a.actionType === "return_to_owner_deck") && a.resultID !== undefined)) &&
      !resolution.some(s => s.actions.some(a => "resultID" in a && a.resultID === event.successfulResultID &&
        a.actionType !== "return_to_owner_hand" && a.actionType !== "return_to_owner_deck" && isSuccessFact(a, event))))
    throw Error("Missing return result attribution");
  if (operationOf(event) && resolution.some(s => s.simultaneousActions))
    throw Error("Missing simultaneous action attribution");
}

export function assertSimultaneousHistory(context: Pick<RuleContext, "cardsById">, timeline: GameTimeline): Map<DomainEvent, ResolutionAction> {
  const seen = new Set<string>();
  const lpResults = new Set<string>();
  const movementResults = new Set<string>();
  const marked = new Map<DomainEvent, ResolutionAction>();
  for (const point of timeline.timingPoints) for (const group of point.eventGroups) {
    if (!group.simultaneous && !group.actionPaths) continue;
    if (group.actionPaths?.length !== group.events.length) throw Error("Missing simultaneous producer paths");
    let checked = false;
    for (const [i, event] of group.events.entries()) {
      const path = group.actionPaths[i];
      if (!path) {
        if (!("source" in event.cause) || event.cause.source !== "rule") throw Error("Missing simultaneous action path");
        continue;
      }
      const cause = event.cause;
      if (!("source" in cause) || cause.source !== "effect_resolution") throw Error("Missing simultaneous resolution");
      const source = historyEventAt(timeline, cause.activationEvent);
      if (!isActivationEvent(source)) throw Error("Invalid simultaneous source");
      const { effect } = bindHistoryActivationDefinition(context, source);
      if (!effect || !("resolution" in effect)) throw Error("Missing simultaneous effect");
      const [s, a] = path;
      const segment = effect.resolution[s], action = segment?.actions[a];
      if (!action) throw Error("Missing simultaneous action");
      const range = segment?.simultaneousActions;
      const shared = !!range && range[0] <= a && a <= range[1];
      // Private choices, material payments and unsuccessful outcomes are not simultaneous result facts.
      const preparation = event.type === "card_selected" || event.type === "player_selected" || event.type === "effect_not_applied" ||
        (action.actionType === "ritual_summon" || action.actionType === "fusion_summon_with_materials") &&
        event.type === "card_moved" && event.toObject.zone === "graveyard";
      if (shared !== !!group.simultaneous && !(shared && preparation)) throw Error("Wrong simultaneous group attribution");
      const { timingPointId, eventGroupId, eventId } = cause.activationEvent;
      const key = [timingPointId, eventGroupId, eventId, s].join(":");
      if (group.simultaneous && !checked) {
        checked = true;
        if (seen.has(key)) throw Error("Split simultaneous group");
        seen.add(key);
        actionRuns(group, effect.resolution);
      }
      if (!shared) assertActionResult(event, action, s, a);
      const returning = action.actionType === "return_to_owner_hand" || action.actionType === "return_to_owner_deck";
      if ((returning || action.actionType === "destroy" && action.resultID !== undefined) &&
          event.type === "card_moved" && event.movementCause === "effect_resolution") {
        // A redirected return may precede the first actual return in a batch.
        const producer = key + ":" + a;
        const success = isSuccessFact(action, event);
        const redirected = returning && event.method === "move" &&
          (event.fromObject.zone === "monster_zone" && event.toObject.zone === "banished" && event.toObject.presentation === "face_up" ||
           action.actionType === "return_to_owner_deck" && event.toObject.zone === "extra_deck");
        const expected = !success || movementResults.has(producer) ? undefined : action.resultID;
        if ((!success && !redirected) || event.successfulResultID !== expected ||
            event.toObject.playerId !== event.card.ownerId)
          throw Error(action.actionType === "destroy" ? "Invalid destruction result binding" : "Invalid return result binding");
        if (success) movementResults.add(producer);
        if (returning && action.source.type === "target") {
          const targetId = action.source.targetID;
          if (!resolutionTargetsAt(timeline, cause.activationEvent).some(e =>
              e.targetId === targetId && isSameCardObject(e.card, event.fromObject.objectId)))
            throw Error("Return movement does not match its bound target");
        }
      }
      if (action.actionType === "damage" || action.actionType === "recover_life_points") {
        const producer = key + ":" + a;
        if (lpResults.has(producer)) throw Error("Duplicate simultaneous LP action");
        lpResults.add(producer);
      }
      marked.set(event, action);
    }
    if (group.simultaneous && !checked) throw Error("Empty simultaneous declaration");
  }
  return marked;
}
