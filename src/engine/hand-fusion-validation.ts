import { type ResolutionAction, resolutionActionsOf, type ResolutionSegment } from "../domain/card.js";
import { fusionMaterialZones, isInitialExtraDeckMonster } from "../domain/card.js";
import { previewChoicePrefix } from "./effects/choice-prefix.js";
import { redirectsFaceUpSelfToDeckTop } from "./graveyard.js";
import { materialSteps } from "./material-prefix-validation.js";
import { cleanupMatches } from "./xyz-material-validation.js";
import { extraDeckSummonIndices, monsterAt, monsterSlots } from "../domain/monster-zones.js";
import { assertMaterialEquipment } from "./material-equipment-validation.js";
import type { ChainReference } from "../domain/chain.js";
import { isSameCardObject } from "../domain/card-object.js";
import { getOpponentPlayerId, type Players } from "../domain/state.js";
import { flattenTimeline, type ActivationContext, type DomainEvent, type GameTimeline } from "../domain/timeline.js";
import { sameHistoryIdentity as same } from "./history-binding.js";
import { eligibleFusionRecipe } from "./materials/compile.js";
import { fusionMoveOrder, validateFusionMaterials, type FusionSlot } from "./materials/fusion.js";
import type { RuleContext } from "./rules/context.js";

type Summon = Extract<DomainEvent, { type: "monster_special_summoned" }>;
type Move = Extract<DomainEvent, { readonly type: "card_moved" }>;
export type FusionDelta = { before: Players; after: Players; scenes?: import("./effects/resolve-effect.js").SummonScenes };

export function stepDelta(delta: FusionDelta, summon: Summon): FusionDelta {
  const scene = delta.scenes?.get(JSON.stringify([summon.card.instanceId, summon.card.zoneVersion]));
  return scene ?? delta;
}

/** Bind a single successful material Fusion to its simultaneous materials and actual Link. */
export function assertHandFusionPair(context: Pick<RuleContext, "cardsById">, timeline: GameTimeline,
  activation: ChainReference, summon: Summon, turn: ActivationContext,
  resolution: readonly ResolutionSegment[], delta?: FusionDelta) {
  const amounts = new Map<ResolutionAction, number>();
  if (delta) previewChoicePrefix(context, { players: delta.before }, summon.playerId,
    resolutionActionsOf({ resolution }), undefined, amounts,
    "sourceCard" in summon.cause ? summon.cause.sourceCard : undefined);
  const step = materialSteps(timeline.timingPoints, resolution, summon.cause, amounts).get(summon);
  if (!step || step.action.actionType !== "fusion_summon_with_materials") throw Error("Invalid Fusion step");
  if (delta) delta = stepDelta(delta, summon);
  const { move, completion } = step;
  const source = step.action.materialSource;
  const zones: readonly FusionSlot["zone"][] = fusionMaterialZones[source];
  const banish = step.action.materialDestination === "banished";
  const returning = step.action.materialDestination === "deck";
  const choices = step.choices.events, group = step.release.events;
  const materials = group.slice(0, choices.length - 1);
  if (!materials.every((event): event is Move => event.type === "card_moved"))
    throw new Error("Fusion material group must start with the selected moves");
  const { card, cause, playerId } = summon;
  if (completion) {
    const resolved = completion.events[0];
    const spell = "source" in cause && cause.source === "effect_resolution"
      ? context.cardsById.get(cause.sourceCard.definitionId) : undefined;
    const limited = spell?.cardType === "spell" && spell.cardActivationLimit !== undefined;
    const consumed = completion.events[1];
    if (resolved?.type !== "chain_resolved" || resolved.sequenceId !== activation.sequenceId ||
        resolved.chainNumber !== activation.chainNumber || completion.events.length !== (limited ? 2 : 1) || limited &&
        (consumed?.type !== "card_name_card_activation_consumed" || !same(consumed.activation, activation) ||
         !same(consumed.cause, cause)))
      throw new Error("Invalid Fusion activation completion");
  }
  const monster = context.cardsById.get(card.definitionId);
  const requirements = monster?.cardType === "monster" && eligibleFusionRecipe(monster, step.action);
  if (!requirements ||
      choices.length !== materials.length + 1 ||
      summon.sourcePlayerId !== playerId || card.ownerId !== playerId || summon.summonMethod !== "fusion_summon" ||
      move.fromObject.zone !== "extra_deck" || move.fromObject.presentation !== "face_down" ||
      move.toObject.zone !== "monster_zone" || move.toObject.zoneIndex !== summon.zoneIndex ||
      move.toObject.playerId !== playerId || !isSameCardObject(move.toObject.objectId, card) ||
      move.card.definitionId !== card.definitionId || move.card.ownerId !== card.ownerId ||
      move.properSummonState?.reason !== "fusion_summon" || move.properSummonState.before !== null ||
      move.properSummonState.after !== "fusion_summon")
    throw new Error("Invalid Fusion summon or resolution timing");

  const ids = new Set<string>();
  let previous: FusionSlot | undefined;
  const nextGrave = new Map<number, number>();
  const nextBanished = new Map<number, number>();
  const nextDeck = new Map<number, number>();
  const nextExtra = new Map<number, number>();
  if (delta) for (const id of [0, 1] as const) {
    nextDeck.set(id, delta.before[id].deck.length);
    nextExtra.set(id, delta.before[id].extraDeck?.length ?? 0);
    nextGrave.set(id, delta.before[id].graveyard.length);
    nextBanished.set(id, delta.before[id].banishedCards.length);
  }
  const selected = [];
  for (const [i, event] of [move, ...materials].entries()) {
    const choice = choices[i];
    if (choice?.type !== "card_selected" || event.type !== "card_moved" ||
        event.method !== "move" || event.movementCause !== "effect_resolution" ||
        !same(choice.cause, cause) || !same(event.cause, cause) ||
        choice.disclosure.type !== "selecting_player_only" || choice.disclosure.selectingPlayerId !== playerId ||
        i === 0 && (choice.materialNameId !== undefined || choice.materialAttributes !== undefined) ||
        choice.selectionId !== (i === 0 ? 0 : 1) || ids.has(choice.card.instanceId))
      throw new Error("Invalid Fusion selection group");
    const { fromObject: from, toObject: to } = event;
    const { instanceId, definitionId, ownerId, zoneVersion } = choice.card;
    if (from.playerId !== playerId && !(i > 0 && source === "both_fields" &&
        from.zone === "monster_zone" && from.presentation === "face_up") ||
        choice.location.playerId !== from.playerId ||
        choice.location.zone !== from.zone || choice.location.zoneIndex !== from.zoneIndex ||
        !isSameCardObject(from.objectId, choice.card) || event.card.definitionId !== definitionId ||
        event.card.ownerId !== ownerId || event.card.instanceId !== instanceId ||
        to.objectId.instanceId !== instanceId || to.objectId.zoneVersion !== zoneVersion + 1)
      throw new Error("Fusion movement differs from the selected object");
    ids.add(instanceId);
    if (i > 0) {
      if (!(from.zone === "monster_zone" && zones.includes(from.zone) && from.presentation !== undefined ||
            from.zone === "graveyard" && source === "field_or_graveyard" && from.presentation === undefined && ownerId === playerId ||
            from.zone === "banished" && source === "banished" && from.presentation === "face_up" && ownerId === playerId ||
            (from.zone === "hand" || from.zone === "deck") && zones.includes(from.zone) && from.presentation === undefined))
        throw new Error("Invalid Fusion material source or order");
      const slot: FusionSlot = { playerId: from.playerId, zone: from.zone, zoneIndex: from.zoneIndex };
      if (previous && fusionMoveOrder(previous, slot) >= 0) throw new Error("Invalid Fusion material source or order");
      previous = slot;
      const toBanishment = to.zone === "banished";
      const definition = context.cardsById.get(definitionId);
      const extra = returning && definition?.cardType === "monster" && isInitialExtraDeckMonster(definition);
      const toTop = !toBanishment && !returning && !banish && from.zone === "monster_zone" &&
        from.presentation === "face_up" && redirectsFaceUpSelfToDeckTop(definition);
      const next = toBanishment ? nextBanished : returning ? (extra ? nextExtra : nextDeck) : nextGrave;
      const wrongReturn = extra ? to.zone !== "extra_deck" || to.presentation !== "face_down"
        : to.zone !== "deck" || to.presentation !== undefined;
      if (choice.location.presentation !== from.presentation || event.disclosure?.type !== "public" ||
          (toBanishment ? to.presentation !== "face_up" || !banish && (from.zone !== "monster_zone" || from.presentation !== "face_up")
            : returning || toTop ? wrongReturn : banish || to.zone !== "graveyard") || to.playerId !== ownerId ||
          (toTop ? to.zoneIndex !== 0 : next.has(ownerId) && next.get(ownerId) !== to.zoneIndex))
        throw new Error("Invalid Fusion material order or destination");
      if (!toTop) next.set(ownerId, to.zoneIndex + 1);
      if (from.zone === "graveyard" && nextGrave.has(playerId))
        nextGrave.set(playerId, nextGrave.get(playerId)! - 1);
      selected.push({ card: choice.card, zone: from.zone, faceUp: from.presentation === "face_up",
        materialAttributes: choice.materialAttributes, materialNameId: choice.materialNameId,
        materialAtk: choice.materialAtk, materialOriginalAtk: choice.materialOriginalAtk });
    }
  }
  const events = flattenTimeline(timeline);
  const prior = events.slice(0, events.indexOf(choices[0]!));
  let offset = materials.length;
  for (const move of materials) {
    const attachments = prior.filter(e => e.type === "xyz_material_attached" && isSameCardObject(e.host, move.fromObject.objectId));
    for (const [index, attachment] of attachments.entries()) {
      const event = group[offset++];
      if (attachment.type !== "xyz_material_attached" || event?.type !== "card_moved" ||
          !cleanupMatches(event, move, attachment.material, index) ||
          nextGrave.has(event.card.ownerId) && nextGrave.get(event.card.ownerId) !== event.toObject.zoneIndex)
        throw new Error("Invalid Xyz cleanup during Fusion");
      nextGrave.set(event.card.ownerId, event.toObject.zoneIndex + 1);
    }
  }
  assertMaterialEquipment(group.slice(offset), materials, turn, nextGrave, prior);
  if (delta) assertDelta(delta, summon, move, materials, banish, returning);
  if (!validateFusionMaterials(context, requirements, selected))
    throw new Error("Fusion materials do not satisfy the selected recipe");
}

/** Reconcile the original slots and untouched cards only while both scenes are available. */
function assertDelta({ before, after }: FusionDelta, summon: Summon, target: Move, materials: readonly Move[], banish: boolean, returning: boolean) {
  const player = before[summon.playerId], result = after[summon.playerId];
  const fields = [monsterSlots(before[0]).slice(), monsterSlots(before[1]).slice()] as const;
  const field = fields[summon.playerId], hand = player.hand.slice(), extra = player.extraDeck?.slice() ?? [];
  const grave = player.graveyard.slice(), deck = player.deck.slice();
  const removed = player.banishedCards.slice();
  const original = extra[target.fromObject.zoneIndex];
  if (original?.presentation !== "face_down" || !same(original.card, { ...target.card, ...target.fromObject.objectId }))
    throw new Error("Wrong Fusion target in the Extra Deck");
  for (const [i, { card, fromObject: from, toObject: to }] of materials.entries()) {
    const sourceField = fields[from.playerId];
    const entry = from.zone === "banished" ? removed.splice(from.zoneIndex, 1)[0] : undefined;
    if (from.zone === "banished" && entry?.presentation !== "face_up")
      throw new Error("Wrong Fusion material presentation");
    const prior = from.zone === "banished" ? entry?.card : from.zone === "hand" ? hand.splice(from.zoneIndex, 1)[0] :
      from.zone === "deck" ? deck.splice(from.zoneIndex, 1)[0] :
      from.zone === "graveyard" ? grave.splice(from.zoneIndex, 1)[0] : sourceField[from.zoneIndex];
    const toBanishment = banish || from.zone === "monster_zone" && !!sourceField[from.zoneIndex]?.banishOnLeave;
    const owner = after[to.playerId];
    const banished = owner.banishedCards[to.zoneIndex];
    if (toBanishment !== (to.zone === "banished") || toBanishment &&
        (banished?.presentation !== "face_up" || banished.banishReason !== "effect_resolution"))
      throw new Error("Wrong Fusion material destination");
    // Extra Deck moves append before the selected Fusion monster leaves.
    const returned = to.zone === "extra_deck"
      ? owner.extraDeck?.[to.zoneIndex - Number(to.playerId === player.id)] : undefined;
    if (returned && to.playerId === player.id) extra.push(returned);
    // Each later insertion at the same owner's deck top shifts this material down one slot.
    const index = to.zone === "deck" && !returning
      ? materials.slice(i + 1).filter(m => m.toObject.zone === "deck" && m.toObject.playerId === to.playerId).length
      : to.zoneIndex;
    const sent = toBanishment ? banished?.card : to.zone === "deck" ? owner.deck[index]
      : to.zone === "extra_deck" ? returned?.card : owner.graveyard[to.zoneIndex];
    if (returning && (sent?.properlySummonedBy || returned && returned.presentation !== "face_down"))
      throw new Error("Wrong Fusion material return");
    if (!prior || !isSameCardObject(prior, from.objectId) || prior.definitionId !== card.definitionId ||
        prior.ownerId !== card.ownerId || !sent || !isSameCardObject(sent, to.objectId) ||
        sent.definitionId !== card.definitionId || sent.ownerId !== card.ownerId)
      throw new Error("Wrong Fusion material or destination slot");
    if (from.zone === "monster_zone") {
      if ((from.presentation === "face_down") !== (sourceField[from.zoneIndex]?.position === "face_down_defense"))
        throw new Error("Wrong Fusion material presentation");
      sourceField[from.zoneIndex] = null;
    }
  }
  extra.splice(target.fromObject.zoneIndex, 1);
  if (materials.some(m => m.fromObject.zone === "banished") && !same(removed, result.banishedCards))
    throw new Error("Unselected banished Fusion candidate changed");
  const placed = monsterAt(result, summon.zoneIndex);
  const released = materials.filter(m => m.fromObject.zone === "monster_zone").map(m => m.fromObject.objectId);
  if (!extraDeckSummonIndices(player, before[getOpponentPlayerId(player.id)], "face_down", released).includes(summon.zoneIndex) ||
      field[summon.zoneIndex] !== null || !placed || !isSameCardObject(placed, summon.card) ||
      placed.definitionId !== summon.card.definitionId || placed.ownerId !== summon.card.ownerId ||
      placed.position !== summon.position || placed.properlySummonedBy !== "fusion_summon")
    throw new Error("Invalid Fusion landing");
  field[summon.zoneIndex] = placed;
  if ((banish || returning) && !same(grave, result.graveyard.slice(0, grave.length)))
    throw new Error("Unselected Fusion graveyard candidate changed");
  const opponent = getOpponentPlayerId(player.id);
  if (materials.some(m => m.fromObject.playerId === opponent) && !same(fields[opponent], monsterSlots(after[opponent])))
    throw new Error("Unselected opposing Fusion candidate changed");
  if (!same(hand, result.hand) || !same(field, monsterSlots(result)) || !same(extra, result.extraDeck ?? []))
    throw new Error("Unselected Fusion candidate changed");
}
