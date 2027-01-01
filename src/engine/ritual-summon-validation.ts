import { monsterAt } from "../domain/monster-zones.js";
import { validateRecordedRitual } from "./effects/ritual-summon.js";
import { redirectsFaceUpSelfToDeckTop } from "./graveyard.js";
import { materialSteps } from "./material-prefix-validation.js";
import { previewChoicePrefix } from "./effects/choice-prefix.js";
import type { PlayingGameState } from "../domain/state.js";
import { spellTrapCardActivationEffect, type ResolutionAction, resolutionActionsOf } from "../domain/card.js";
import { isSameCardObject } from "../domain/card-object.js";
import type { DomainEvent, GameTimeline, TimingPoint } from "../domain/timeline.js";
import { bindHistoryActivationDefinition, isActivationEvent, resolutionTargetsAt, historyEventAt, sameHistoryIdentity as same } from "./history-binding.js";
import type { RuleContext } from "./rules/context.js";

type Move = Extract<DomainEvent, { readonly type: "card_moved" }>;
const isRelease = (e: DomainEvent): e is Move =>
  e.type === "card_moved" && e.method === "tribute" && e.movementCause === "effect_resolution";
const isEstablishment = (e: DomainEvent): e is Move =>
  e.type === "card_moved" && e.properSummonState?.reason === "ritual_summon";
const isSuccess = (e: DomainEvent): e is Extract<DomainEvent, { readonly type: "monster_special_summoned" }> =>
  e.type === "monster_special_summoned" && e.summonMethod === "ritual_summon";

function validReleaseDestination(context: Pick<RuleContext, "cardsById">,
  { card, fromObject: from, toObject: to }: Move, before?: PlayingGameState) {
  if (to.playerId !== card.ownerId) return false;
  if (from.zone === "hand" || from.zone === "deck") return to.zone === "graveyard";
  if (before) {
    const prior = monsterAt(before.players[from.playerId], from.zoneIndex);
    // An earlier Ritual in this resolution may have filled the same slot.
    const marked = prior && isSameCardObject(prior, from.objectId) && prior.banishOnLeave;
    if ((to.zone === "banished") !== !!marked) return false;
  }
  if (to.zone === "banished") return to.presentation === "face_up" && from.presentation !== "face_down";
  if (from.presentation !== "face_down" && redirectsFaceUpSelfToDeckTop(context.cardsById.get(card.definitionId)))
    return to.zone === "deck" && to.zoneIndex === 0;
  return to.zone === "graveyard";
}

/** The two successive timing points belong to one resolution, also in a local history. */
export function assertRitualSummonFacts(context: Pick<RuleContext, "cardsById">, points: readonly TimingPoint[], before?: PlayingGameState, timeline?: GameTimeline) {
  const events = points.flatMap(p => p.eventGroups.flatMap(g => g.events));
  const unmatched = new Set(events.filter(e => isRelease(e) || isEstablishment(e)));
  for (const summon of events.filter(isSuccess)) {
    const move = events.find(e => isEstablishment(e) && isSameCardObject(e.toObject.objectId, summon.card));
    if (!move || !isEstablishment(move) || !unmatched.delete(move) || !same(move.cause, summon.cause))
      throw new Error("Invalid Ritual Summon movement");
    const { cause, playerId, card } = summon;
    const definition = context.cardsById.get(card.definitionId);
    const source = "source" in cause && cause.source === "effect_resolution"
      ? context.cardsById.get(cause.sourceCard.definitionId) : undefined;
    if (source?.cardType !== "spell" || source.spellType !== "ritual" ||
        !("activatingPlayerId" in cause) || cause.activatingPlayerId !== playerId ||
        definition?.cardType !== "monster" || !definition.monsterTraits.includes("ritual") ||
        summon.sourceZone !== move.fromObject.zone || summon.sourcePlayerId !== playerId ||
        move.card.definitionId !== card.definitionId || move.card.ownerId !== card.ownerId ||
        move.toObject.zoneIndex !== summon.zoneIndex || move.toObject.playerId !== playerId ||
        move.movementCause !== "effect_resolution" || !isSameCardObject(move.toObject.objectId, card))
      throw new Error("Invalid Ritual Summon source or destination");
    const effect = spellTrapCardActivationEffect(source.effects);
    if (!effect || !("activationEvent" in cause)) throw Error("Missing Ritual Summon activation");
    if (timeline) {
      const original = historyEventAt(timeline, cause.activationEvent);
      if (original.type !== "spell_activated" || original.effectId !== effect.effectId ||
          original.playerId !== playerId || !same(original.card, cause.sourceCard))
        throw Error("Invalid Ritual Summon activation identity");
    }
    const amounts = new Map<ResolutionAction, number>();
    if (before) previewChoicePrefix(context, before, playerId, resolutionActionsOf(effect), undefined, amounts, cause.sourceCard);
    const step = materialSteps(points, effect.resolution, cause, amounts).get(summon);
    if (!step || step.action.actionType !== "ritual_summon" || step.move !== move)
      throw new Error("Missing Ritual Summon action");
    const action = step.action;
    const fromDeck = action.ritualMaterialSource === "deck";
    const moves = step.release.events.filter((e): e is Move => fromDeck
      ? e.type === "card_moved" && e.movementCause === "effect_resolution" && e.method === "move"
      : isRelease(e));
    const selections = step.choices.events.filter(e => e.type === "card_selected");
    if (!moves.length || selections.length !== moves.length + 1 || (!fromDeck && moves.some(m => !unmatched.delete(m))))
      throw new Error("Invalid Ritual Summon material count");
    const fromHand = summon.sourceZone === "hand";
    if (fromHand ? move.properSummonState?.before !== null
      : summon.sourceZone !== "graveyard" || action.ritualMonsterSource !== "hand_or_graveyard")
      throw new Error("Invalid Ritual Summon source or prior history");
    const allowHand = action.ritualMaterialSource === "hand_or_field";
    const originalIndex = selections[0]!.location.zoneIndex;
    let targetIndex = originalIndex;
    let lastField = -1, lastHand = Infinity, lastDeck = Infinity;
    for (const { fromObject: from } of moves) {
      if (fromDeck) {
        if (from.zone !== "deck" || from.zoneIndex >= lastDeck) throw Error("Invalid Ritual deck material source or order");
        lastDeck = from.zoneIndex;
      } else if (from.zone === "monster_zone" && lastHand === Infinity && from.zoneIndex > lastField) {
        lastField = from.zoneIndex;
      } else if (allowHand && from.zone === "hand" && from.zoneIndex < lastHand &&
          (!fromHand || from.zoneIndex !== originalIndex)) {
        lastHand = from.zoneIndex;
        if (fromHand && lastHand < originalIndex) targetIndex--;
      } else {
        throw new Error("Invalid Ritual material source or order");
      }
    }
    const ids = new Set<string>();
    for (const [i, event] of [move, ...moves].entries()) {
      const choice = selections[i]!;
      const from = event.fromObject;
      if (ids.has(event.card.instanceId) || !same(event.cause, cause) || !same(choice.cause, cause) ||
          choice.disclosure.type !== "selecting_player_only" || choice.disclosure.selectingPlayerId !== playerId ||
          choice.selectionId !== (i === 0 ? 0 : 1) || !isSameCardObject(choice.card, from.objectId) ||
          choice.card.definitionId !== event.card.definitionId || choice.card.ownerId !== event.card.ownerId ||
          event.card.instanceId !== choice.card.instanceId || event.toObject.objectId.instanceId !== event.card.instanceId ||
          event.toObject.objectId.zoneVersion !== choice.card.zoneVersion + 1 ||
          from.playerId !== playerId ||
          choice.location.playerId !== playerId || choice.location.zone !== from.zone ||
          (i === 0 ? targetIndex : choice.location.zoneIndex) !== from.zoneIndex ||
          i > 0 && !validReleaseDestination(context, event, before))
        throw new Error("Ritual selection must match the ordered movements");
      ids.add(event.card.instanceId);
    }
    if (!validateRecordedRitual(context, action, card, selections.slice(1).map(e => e.card)))
      throw Error("Invalid Ritual Summon monster or materials");
  }
  // An effect tribute can resolve without a Ritual Summon.
  for (const move of unmatched) {
    if (!isRelease(move) || move.fromObject.zone !== "monster_zone" ||
        !("source" in move.cause) || move.cause.source !== "effect_resolution") continue;
    if (!timeline) continue;
    const activation = historyEventAt(timeline, move.cause.activationEvent);
    if (!isActivationEvent(activation) || !same(activation.card, move.cause.sourceCard)) continue;
    const { procedure } = bindHistoryActivationDefinition(context, activation);
    if (procedure && move.fromObject.presentation !== "face_down" && resolutionActionsOf(procedure).some(a =>
        a.actionType === "send_to_grave" && a.source.type === "all_face_up_monsters")) {
      unmatched.delete(move);
      continue;
    }
    const target = resolutionTargetsAt(timeline, move.cause.activationEvent)
      .find(t => t.location.zone === "monster_zone" && isSameCardObject(t.card, move.fromObject.objectId));
    if (target && procedure && resolutionActionsOf(procedure).some(a =>
      a.actionType === "send_to_grave" && "method" in a && a.method === "tribute" &&
      a.source.type === "target" && a.source.targetID === target.targetId))
      unmatched.delete(move);
  }
  if (unmatched.size) throw new Error("Missing Ritual Summon for tribute or movement");
}
