import { procedureResponse } from "./summon-success.js";
import { monsterAt, withMonsterAt } from "../domain/monster-zones.js";
import { cardObjectIdOf, isSameCardObject } from "../domain/card-object.js";
import type { SynchroSummonInput } from "../domain/input.js";
import type { GameState, PlayingGameState } from "../domain/state.js";
import { flattenTimeline, type DomainEvent, type GameTimeline, type TimingPoint } from "../domain/timeline.js";
import { sameHistoryIdentity as same } from "./history-binding.js";
import { redirectsFaceUpSelfToDeckTop } from "./graveyard.js";
import { isSummonPlacement } from "./effects/continuous-counter-placement.js";
import { assertMaterialEquipment } from "./material-equipment-validation.js";
import { validateSynchroMaterials } from "./materials/synchro.js";
import type { RuleContext } from "./rules/context.js";
import { exactSynchroSolution } from "./rules/synchro-summon.js";

type Move = Extract<DomainEvent, { readonly type: "card_moved" }>;
type Used = Extract<DomainEvent, { type: "synchro_materials_used" }>;
type Success = Extract<DomainEvent, { type: "monster_special_summoned" }>;
type Catalog = Pick<RuleContext, "cardsById">;

function procedureFact(e: DomainEvent) {
  return ("inputType" in e.cause && e.cause.inputType === "synchro_summon") ||
    e.type === "synchro_materials_used" ||
    (e.type === "card_moved" && e.properSummonState?.reason === "synchro_summon") ||
    (e.type === "monster_special_summoned" && e.summonMethod === "synchro_summon");
}

function assertMove(e: DomainEvent | undefined, card: Used["target"], cause: Used["cause"]): asserts e is Move {
  if (e?.type !== "card_moved" || !same(e.cause, cause) || e.method !== "move" ||
      e.movementCause !== "summon_procedure" ||
      (e.toObject.zone === "deck" ? e.disclosure?.type !== "public" : e.disclosure) ||
      e.toObject.presentation !== (e.toObject.zone === "banished" ? "face_up" : undefined) ||
      !same({ ...e.card, zoneVersion: e.fromObject.objectId.zoneVersion }, card) ||
      !isSameCardObject(e.fromObject.objectId, card) || e.toObject.objectId.instanceId !== card.instanceId ||
      e.toObject.objectId.zoneVersion !== card.zoneVersion + 1) throw new Error("Incorrect Synchro movement");
}

/** Exact, adjacent points. A partial history may omit unrelated actions but neither half of this one. */
function bindPair(context: Catalog, timeline: GameTimeline, first: TimingPoint, second: TimingPoint | undefined) {
  const used = first.eventGroups[0]?.events[0];
  const moved = first.eventGroups[1]?.events;
  const placed = second?.eventGroups[0]?.events[0], success = second?.eventGroups[1]?.events[0];
  const { index, window, deckOut } = procedureResponse(second);
  const afterEffect = used?.type === "synchro_materials_used" ? used.afterEffect : undefined;
  const turnPlayer = afterEffect?.turnPlayerId;
  if (first.eventGroups.length !== 2 || first.eventGroups[0]?.events.length !== 1 ||
      used?.type !== "synchro_materials_used" || !moved || !("inputType" in used.cause) ||
      used.cause.inputType !== "synchro_summon" || !isSameCardObject(used.cause.target, used.target) ||
      second?.closedBy !== "summon_completed" || second.eventGroups.length !== (afterEffect?.chainContinues && !deckOut ? index : index + 1) ||
      second.eventGroups.some((g, i) => i === 1 ? g.events.slice(1).some(e => !isSummonPlacement(e))
        : (i === 0 || i === index) && g.events.length !== 1) || success?.type !== "monster_special_summoned" ||
      (!deckOut && !afterEffect?.chainContinues && ((window?.type !== "quick_timing_opened" && window?.type !== "trigger_timing_opened") ||
        !same(window.cause, used.cause)))) throw new Error("Incomplete Synchro procedure");
  const { target, materials, cause } = used;
  const { playerId, turnNumber } = cause;
  if (target.ownerId !== playerId || !validateSynchroMaterials(context, target, materials))
    throw new Error("Invalid Synchro recipe");
  const nextGrave = new Map<number, number>(), nextBanished = new Map<number, number>();
  const seen = new Set([target.instanceId]);
  const transfers = materials.map(({ card, zoneIndex, banishOnLeave }, i) => {
    const definition = context.cardsById.get(card.definitionId);
    const token = definition?.cardType === "monster" && definition.token;
    const destination = token ? "disappeared" : banishOnLeave ? "banished" :
      redirectsFaceUpSelfToDeckTop(definition) ? "deck" : "graveyard";
    const indices = destination === "graveyard" ? nextGrave : destination === "banished" ? nextBanished : undefined;
    const event = moved[i];
    assertMove(event, card, cause);
    const { fromObject: from, toObject: to } = event;
    if (seen.has(card.instanceId) || zoneIndex <= (materials[i - 1]?.zoneIndex ?? -1) ||
        from.zone !== "monster_zone" || from.playerId !== playerId || from.zoneIndex !== zoneIndex ||
        from.presentation !== "face_up" || to.zone !== destination || to.playerId !== card.ownerId ||
        (token && (banishOnLeave || event.properSummonState || to.zoneIndex !== zoneIndex)) ||
        (destination === "deck" && to.zoneIndex !== 0) ||
        (indices?.has(card.ownerId) && indices.get(card.ownerId) !== to.zoneIndex) ||
        (event.properSummonState && event.properSummonState.reason !==
          (destination === "deck" ? "returned_to_deck" : "carried_across_zone_change")))
      throw new Error("Invalid Synchro material facts");
    seen.add(card.instanceId);
    indices?.set(card.ownerId, to.zoneIndex + 1);
    return event;
  });
  const events = flattenTimeline(timeline);
  const prior = events.slice(0, events.indexOf(used));
  if (prior.some(e => e.type === "game_finished" ||
      (e.type === "synchro_materials_used" && isSameCardObject(e.target, target))))
    throw new Error("Duplicate or late Synchro procedure");
  const equipment = moved.slice(materials.length);
  for (const e of equipment) if (e.type === "equip_changed" && !prior.some(p =>
    p.type === "equip_changed" && p.outcome === "equipped" && same(p.source, e.source) && same(p.monster, e.monster)))
    throw new Error("Missing Synchro equipment relation");
  assertMaterialEquipment(equipment, transfers, { turnNumber, turnPlayerId: turnPlayer ?? playerId }, nextGrave, prior);
  assertMove(placed, target, cause);
  if (placed.fromObject.zone !== "extra_deck" || placed.fromObject.presentation !== "face_down" ||
      placed.fromObject.playerId !== playerId || placed.fromObject.zoneIndex !== used.extraDeckIndex ||
      placed.toObject.zone !== "monster_zone" || placed.toObject.playerId !== playerId ||
      placed.toObject.zoneIndex !== success.zoneIndex || placed.properSummonState?.reason !== "synchro_summon" ||
      placed.properSummonState.before !== null || placed.properSummonState.after !== "synchro_summon" ||
      used.position !== success.position || used.zoneIndex !== success.zoneIndex ||
      success.summonMethod !== "synchro_summon" || success.sourceZone !== "extra_deck" ||
      success.playerId !== playerId || success.sourcePlayerId !== playerId || !same(cause, success.cause) ||
      !same(success.card, { ...target, zoneVersion: target.zoneVersion + 1 }) ||
      (window?.type === "quick_timing_opened" && (window.sourceTimingPointId !== second.timingPointId ||
        window.firstResponderId !== (turnPlayer ?? playerId))) ||
      (window?.type === "trigger_timing_opened" && window.currentPlayerId !== (turnPlayer ?? playerId)))
    throw new Error("Incorrect Synchro landing or success");
  return { success, turnNumber };
}

export function bindSynchroHistory(context: Catalog, timeline: GameTimeline, points: readonly TimingPoint[]) {
  const turns = new Map<Success, number>();
  for (let i = 0; i < points.length; i++) {
    const first = points[i]!;
    if (first.closedBy === "synchro_materials_completed") {
      const head = first.eventGroups[0]?.events[0];
      if (head?.type === "synchro_materials_used" && head.responsePending) continue;
      const { success, turnNumber } = bindPair(context, timeline, first, points[++i]);
      turns.set(success, turnNumber);
    } else if (first.eventGroups.some(g => g.events.some(procedureFact))) {
      const placement = first.eventGroups[0]?.events[0];
      const prior = placement?.type === "card_moved" && timeline.timingPoints.find(p => {
        const e = p.eventGroups[0]?.events[0];
        return p.timingPointId < first.timingPointId && e?.type === "synchro_materials_used" &&
          e.responsePending && same(e.cause, placement.cause);
      });
      if (prior) {
        const { success, turnNumber } = bindPair(context, timeline, prior, first);
        turns.set(success, turnNumber);
        continue;
      }
      throw new Error("Orphan Synchro fact");
    }
  }
  return turns;
}

/** Only the transaction has the original field, actual turn, permission and requested slot. */
export function assertSynchroDelta(context: RuleContext, before: PlayingGameState, input: SynchroSummonInput,
  points: readonly TimingPoint[], after: GameState) {
  const used = points[0]?.eventGroups[0]?.events[0], success = points[1]?.eventGroups[1]?.events[0];
  const player = before.players[input.playerId];
  const solution = exactSynchroSolution(context, before, input);
  if (after.status === "playing" && after.pendingSummon?.method === input.type) {
    const attempt = after.pendingSummon;
    if (!solution || points.length !== 1 || !same(attempt.card, solution.target.card) ||
        attempt.zoneIndex !== input.zoneIndex || attempt.position !== input.position ||
        attempt.extraDeckIndex !== solution.target.zoneIndex || attempt.materialPoint !== points[0]?.timingPointId ||
        !same(after.summonedMonsterIdsThisTurn, before.summonedMonsterIdsThisTurn))
      throw Error("Incorrect pending Extra Deck procedure");
    return;
  }
  if (points.length !== 2 || !solution ||
      used?.type !== "synchro_materials_used" ||
      !same(used.cause, { inputType: input.type, playerId: input.playerId, turnNumber: before.turnNumber, target: input.target }) ||
      used.extraDeckIndex !== solution.target.zoneIndex || !same(used.target, solution.target.card) ||
      used.materials.some((m, i) => m.levelGain !== solution.materials[i]?.card.levelGain ||
        !!m.banishOnLeave !== !!solution.materials[i]?.card.banishOnLeave ||
        !same(m.materialAttributes, solution.materials[i]?.currentAttributes) ||
        m.materialAtk !== (solution.readsAtk.current ? solution.materials[i]?.currentAtk : undefined) ||
        m.materialOriginalAtk !== (solution.readsAtk.original ? solution.materials[i]?.originalAtk : undefined)) ||
      !same(used.materials.map(m => cardObjectIdOf(m.card)), solution.materials.map(m => m.id)) ||
      success?.type !== "monster_special_summoned" || success.zoneIndex !== input.zoneIndex || success.position !== input.position ||
      after.status !== "playing" || after.hasSummonedThisTurn !== before.hasSummonedThisTurn ||
      after.completedActionCount !== before.completedActionCount + 1 ||
      !same(after.summonedMonsterIdsThisTurn, [...before.summonedMonsterIdsThisTurn, input.target.instanceId]))
    throw new Error("Synchro procedure differs from input");
  let field = player;
  const extra = player.extraDeck!.slice();
  extra.splice(used.extraDeckIndex, 1);
  for (const { card, zoneIndex, position } of used.materials) {
    const original = monsterAt(field, zoneIndex);
    if (!original || original.position !== position || original.ownerId !== card.ownerId || original.definitionId !== card.definitionId)
      throw new Error("Wrong Synchro material");
    field = withMonsterAt(field, zoneIndex, null);
  }
  const placed = monsterAt(after.players[input.playerId], input.zoneIndex);
  if (monsterAt(field, input.zoneIndex) !== null || !placed || placed.position !== success.position ||
      placed.properlySummonedBy !== "synchro_summon" || !isSameCardObject(placed, success.card) ||
      placed.definitionId !== success.card.definitionId || placed.ownerId !== success.card.ownerId)
    throw new Error("Invalid Synchro placement");
  field = withMonsterAt(field, input.zoneIndex, placed);
  for (const id of [0, 1] as const) {
    const old = before.players[id], result = after.players[id];
    const deck = old.deck.slice();
    const grave = old.graveyard.slice(), banished = old.banishedCards.slice(), spells = old.spellTrapZone.slice();
    for (const e of points[0]!.eventGroups[1]!.events) {
      if (e.type !== "card_moved") continue;
      if (e.fromObject.playerId === id && e.fromObject.zone === "spell_trap_zone") {
        const source = spells[e.fromObject.zoneIndex];
        if (!source || !isSameCardObject(source, e.fromObject.objectId) || source.definitionId !== e.card.definitionId ||
            source.ownerId !== e.card.ownerId) throw new Error("Wrong Synchro equipment source");
        spells[e.fromObject.zoneIndex] = null;
      }
      if (e.toObject.playerId !== id) continue;
      if (e.toObject.zone === "deck") {
        if (e.toObject.zoneIndex !== 0 || e.fromObject.zone !== "monster_zone")
          throw new Error("Wrong Synchro deck return");
        deck.unshift({ ...e.card, zoneVersion: e.toObject.objectId.zoneVersion });
        continue;
      }
      if (e.toObject.zone === "disappeared") {
        if (e.fromObject.zone !== "monster_zone" || !monsterAt(player, e.fromObject.zoneIndex)?.token)
          throw new Error("Only a token may disappear as Synchro material");
        continue;
      }
      if (e.toObject.zone === "banished") {
        const entry = result.banishedCards[banished.length];
        if (e.toObject.zoneIndex !== banished.length || !entry || entry.presentation !== "face_up" ||
            entry.banishReason !== "summon_procedure" || !isSameCardObject(entry.card, e.toObject.objectId) ||
            entry.card.definitionId !== e.card.definitionId || entry.card.ownerId !== id)
          throw new Error("Wrong banished Synchro material");
        banished.push(entry);
        continue;
      }
      const sent = result.graveyard[grave.length];
      if (e.toObject.zoneIndex !== grave.length || !sent || !isSameCardObject(sent, e.toObject.objectId) ||
          sent.definitionId !== e.card.definitionId || sent.ownerId !== id) throw new Error("Wrong Synchro graveyard");
      grave.push(sent);
    }
    const expected = id === input.playerId ? { ...field, extraDeck: extra } : old;
    if (!same({ ...expected, deck, graveyard: grave, banishedCards: banished, spellTrapZone: spells }, result))
      throw new Error("Unselected Synchro card changed");
  }
}
