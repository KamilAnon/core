import { cardChooser } from "./effects/card-selection.js";
import { matchesSelectionBinding } from "./card-filter.js";
import type { ResolutionAction } from "../domain/card.js";
import { isSameCardObject } from "../domain/card-object.js";
import { comparePrintedStats, readPrintedMonsterStat } from "../domain/monster-stat.js";
import type { DomainEvent, EventCause, GameTimeline } from "../domain/timeline.js";
import { isSuccessFact } from "./effects/success-fact.js";
import { resolutionTargetsAt, sameHistoryIdentity } from "./history-binding.js";
import type { RuleContext } from "./rules/context.js";

type Activation = Extract<EventCause, { source: "effect_resolution" }>["activationEvent"];
type Choice = Extract<DomainEvent, { type: "card_selected" }>;

/** History retains the selected objects and the actual successful move, but not the entire candidate pool. */
export function assertLinkedSelections(context: Pick<RuleContext, "cardsById">, actions: readonly ResolutionAction[],
  activation: Activation, events: readonly DomainEvent[], producers: ReadonlyMap<DomainEvent, ResolutionAction>,
  timeline: GameTimeline) {
  const selections = actions.flatMap(a => a.actionType === "selection" && a.selection.type === "choose_cards"
    ? [a.selection] : []);
  const discards = actions.filter(a => a.actionType === "random_hand_discard");
  const linked = selections.some(s => s.numericBound);
  const selectsPlayers = actions.some(a => a.actionType === "selection" && a.selection.type === "choose_player");
  if (!linked && !discards.length && !selectsPlayers) return;
  const facts = events.filter(e => "source" in e.cause && e.cause.source === "effect_resolution" &&
    sameHistoryIdentity(e.cause.activationEvent, activation));
  if (selectsPlayers) assertPlayerSelections(facts, producers);
  // Material picks use local selection IDs and cannot satisfy ordinary selection dependencies.
  const choices = facts.filter((e): e is Choice => {
    const action = producers.get(e);
    return e.type === "card_selected" && action?.actionType !== "fusion_summon_with_materials" &&
      action?.actionType !== "ritual_summon";
  });
  if (discards.length) {
    const different = new Set<string>();
    const seen = new Set<string>();
    for (const fact of facts) {
      const cause = fact.cause;
      if (!("source" in cause) || cause.source !== "effect_resolution") continue;
      if (fact.type === "card_moved" && (fact.method === "discard" ||
          discards.some(d => d.resultID === fact.successfulResultID))) {
        // When several samples are possible the action path disambiguates them,
        // including when an earlier empty hand produced no success.
        const producer = producers.get(fact) ?? (discards.length === 1 ? discards[0] : undefined);
        if (producer?.actionType !== "random_hand_discard" || !isSuccessFact(producer, fact) ||
            fact.successfulResultID !== producer.resultID || seen.has(producer.resultID) ||
            fact.toObject.playerId !== fact.card.ownerId || fact.fromObject.objectId.instanceId !== fact.card.instanceId ||
            fact.toObject.objectId.instanceId !== fact.card.instanceId ||
            fact.fromObject.objectId.zoneVersion + 1 !== fact.toObject.objectId.zoneVersion)
          throw Error("Invalid random discard result");
        seen.add(producer.resultID);
        if (fact.card.definitionId !== cause.sourceCard.definitionId) different.add(producer.resultID);
      }
    }
    // Selection facts may be published before the common simultaneous batch.
    // The declaration binds each guard to its earlier producer.
    for (const fact of choices) {
      const cause = fact.cause;
      if (!("source" in cause) || cause.source !== "effect_resolution") continue;
      const choice = actions.find(a => a.actionType === "selection" && a.selection.type === "choose_cards" &&
        a.selection.selectionID === fact.selectionId);
      if (choice?.actionType !== "selection" || choice.selection.type !== "choose_cards")
        throw Error("Missing discard sequence selection");
      if (choice.requires?.type === "discarded_different_name" && !different.has(choice.requires.resultID))
        throw Error("Missing different-name discard result");
      const selection = choice.selection;
      if (!actions.some(a => a.actionType === "special_summon" && a.source.type === "selection" &&
          a.source.selectionID === selection.selectionID)) continue;
      const player = cause.activatingPlayerId;
      if (fact.disclosure.type !== selection.disclosure ||
          (fact.disclosure.type === "selecting_player_only" && fact.disclosure.selectingPlayerId !== cardChooser(selection, player)) ||
          (selection.exclude && isSameCardObject(fact.card, cause.sourceCard)) ||
          !matchesSelectionBinding(context, selection.source.filter, player, {
            card: fact.card, ...fact.location,
            banishedPresentation: fact.location.zone === "banished" ? fact.location.presentation : undefined,
            extraDeckPresentation: fact.location.zone === "extra_deck" ? fact.location.presentation : undefined,
          }))
        throw Error("Invalid summon selection binding");
    }
  }
  if (!linked) return;
  let last = -1;
  const counts = new Map<number, number>();
  for (const choice of choices) {
    const index = selections.findIndex(s => s.selectionID === choice.selectionId);
    const selection = selections[index];
    const count = (counts.get(index) ?? 0) + 1;
    if (!selection || index < last || (!selection.maximumBound && count > selection.count) || choice.disclosure.type !== selection.disclosure)
      throw Error("Invalid linked selection identity or order");
    counts.set(index, count);
    last = index;
  }
  for (const selection of selections) {
    const bound = selection.numericBound;
    if (!bound) continue;
    const id = bound.value.resultID;
    const movement = actions.find(a => "resultID" in a && a.resultID === id);
    let first: Choice | Extract<DomainEvent, { type: "target_selected" }> | undefined;
    if (movement?.actionType === "return_to_owner_hand" && movement.source.type === "target") {
      const targetId = movement.source.targetID;
      first = resolutionTargetsAt(timeline, activation)
        .find(e => e.targetId === targetId);
    } else if (movement?.actionType === "send_to_grave" && movement.source.type === "selection") {
      const sourceId = movement.source.selectionID;
      first = choices.find(e => e.selectionId === sourceId);
    } else throw Error("Missing linked movement declaration");
    const follow = choices.find(e => e.selectionId === selection.selectionID);
    const results = facts.filter(e => "successfulResultID" in e && e.successfulResultID === id);
    if (!follow && !results.length) continue;
    const move = results[0];
    if (!first || results.length !== 1 || move?.type !== "card_moved" || !isSuccessFact(movement, move) ||
        !isSameCardObject(first.card, move.fromObject.objectId) || first.card.definitionId !== move.card.definitionId ||
        first.location.zone !== move.fromObject.zone || first.location.playerId !== move.fromObject.playerId ||
        move.toObject.playerId !== first.card.ownerId || move.toObject.objectId.instanceId !== first.card.instanceId ||
        move.toObject.objectId.zoneVersion !== first.card.zoneVersion + 1)
      throw Error(movement.actionType === "send_to_grave" ? "Invalid linked send result" : "Invalid linked return result");
    if (!follow) continue;
    if (movement.actionType === "return_to_owner_hand" && move.toObject.zone !== "hand")
      throw Error("Missing linked hand result");
    const before = context.cardsById.get(move.card.definitionId);
    const after = context.cardsById.get(follow.card.definitionId);
    if (before?.cardType !== "monster" || after?.cardType !== "monster" ||
        !comparePrintedStats(follow.location.zone === "monster_zone"
          ? follow.comparisonAtk === undefined ? { status: "no_stat" } : { status: "value", value: follow.comparisonAtk }
          : readPrintedMonsterStat(after, "atk"), bound.operator, readPrintedMonsterStat(before, "atk")))
      throw Error("Invalid linked selection comparison");
  }
}

// Check the selected side against the original declaration and its consumers.
// The deck at the end of resolution cannot establish eligibility at choice time.
function assertPlayerSelections(facts: readonly DomainEvent[], producers: ReadonlyMap<DomainEvent, ResolutionAction>) {
  const selected = new Map<number, number>();
  const sent = new Map<ResolutionAction, number>();
  for (const fact of facts) {
    const action = producers.get(fact);
    if (fact.type === "player_selected") {
      const cause = fact.cause;
      const choice = action?.actionType === "selection" ? action.selection : undefined;
      if (choice?.type !== "choose_player" || choice.selectionID !== fact.selectionId ||
          selected.has(fact.selectionId) || !("source" in cause) || cause.source !== "effect_resolution" ||
          fact.selectingPlayerId !== cause.activatingPlayerId ||
          !choice.relativePlayers.includes(fact.selectedPlayerId === fact.selectingPlayerId ? "self" : "opponent"))
        throw Error("Invalid player selection");
      selected.set(fact.selectionId, fact.selectedPlayerId);
    }
    if (fact.type !== "card_moved") continue;
    if ((!action || action.actionType === "selection") && fact.fromObject.zone === "deck" && fact.toObject.zone === "graveyard")
      throw Error("Missing selected player movement attribution");
    if (action?.actionType !== "send_to_grave" || action.source.type !== "deck_top" ||
        action.source.player.type !== "player_selection") continue;
    const count = (sent.get(action) ?? 0) + 1;
    if (fact.fromObject.zone !== "deck" || fact.fromObject.zoneIndex !== 0 ||
        fact.fromObject.playerId !== selected.get(action.source.player.selectionID) ||
        fact.toObject.zone !== "graveyard" || fact.toObject.playerId !== fact.card.ownerId ||
        fact.movementCause !== "effect_resolution" || fact.method !== "move" || count > action.source.count)
      throw Error("Invalid selected player deck movement");
    sent.set(action, count);
  }
}
