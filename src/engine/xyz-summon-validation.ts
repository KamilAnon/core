import { procedureResponse } from "./summon-success.js";
import { isSameCardObject } from "../domain/card-object.js";
import type { XyzSummonInput } from "../domain/input.js";
import { currentCards, extraMonsterSlot, isMonsterZoneIndex, monsterAt, withMonsterAt } from "../domain/monster-zones.js";
import type { GameState, Players, PlayingGameState } from "../domain/state.js";
import { gameTimelineSchema, flattenTimeline, type DomainEvent, type GameTimeline, type TimingPoint } from "../domain/timeline.js";
import { locateCardObject } from "./card-movement.js";
import { settleEquipment } from "./equip.js";
import { sameHistoryIdentity as same } from "./history-binding.js";
import { isSummonPlacement } from "./effects/continuous-counter-placement.js";
import { assertMaterialEquipment } from "./material-equipment-validation.js";
import { validateXyzMaterials } from "./materials/xyz.js";
import type { RuleContext } from "./rules/context.js";
import { exactXyzSolution } from "./rules/xyz-summon.js";
import { cardEventReference } from "./timeline.js";

type Catalog = Pick<RuleContext, "cardsById"> & Partial<Pick<RuleContext, "ruleset">>;
type Success = Extract<DomainEvent, { type: "monster_special_summoned" }>;
type Attached = Extract<DomainEvent, { type: "xyz_material_attached" }>;
type Move = Extract<DomainEvent, { readonly type: "card_moved" }>;

function procedureFact(e: DomainEvent) {
  return "inputType" in e.cause && e.cause.inputType === "xyz_summon" || e.type === "xyz_material_attached" ||
    e.type === "card_moved" && e.properSummonState?.reason === "xyz_summon" ||
    e.type === "monster_special_summoned" && e.summonMethod === "xyz_summon";
}

/** An omitted initial scene need not prove slot availability. Any supplied origin must agree. */
function assertMaterialOrigin(context: Catalog, e: Attached, prior: readonly DomainEvent[]) {
  const provenance = e.material.properlySummonedBy;
  const definition = context.cardsById.get(e.card.definitionId);
  if (provenance && (definition?.cardType !== "monster" ||
      !definition.monsterTraits.includes(provenance === "synchro_summon" ? "synchro" :
        provenance === "ritual_summon" ? "ritual" : "fusion")))
    throw new Error("Wrong Xyz material provenance");
  let origin;
  for (let i = prior.length - 1; i >= 0; --i) {
    const event = prior[i]!;
    if ((event.type === "card_moved" || event.type === "xyz_material_attached") &&
        event.card.instanceId === e.card.instanceId) { origin = event; break; }
  }
  if (origin && (origin.type !== "card_moved" || origin.toObject.zone !== "monster_zone" ||
      origin.toObject.playerId !== e.fromObject.playerId || origin.toObject.zoneIndex !== e.fromObject.zoneIndex ||
      !same({ ...origin.card, ...origin.toObject.objectId }, e.card) || origin.properSummonState?.after !== provenance))
    throw new Error("Wrong previous Xyz material occurrence");
}

function bindPair(context: Catalog, timeline: GameTimeline, first: TimingPoint, second: TimingPoint | undefined) {
  const group = first.eventGroups[0]?.events;
  const head = group?.[0];
  const placed = second?.eventGroups[0]?.events[0], success = second?.eventGroups[1]?.events[0];
  const { index, window, deckOut } = procedureResponse(second);
  if (first.eventGroups.length !== 1 || !group || head?.type !== "xyz_material_attached" ||
      second?.closedBy !== "summon_completed" || second.eventGroups.length !== index + 1 ||
      !head.responsePending && second.timingPointId !== first.timingPointId + 1 ||
      second.eventGroups.some((g, i) => i === 1 ? g.events.slice(1).some(e => !isSummonPlacement(e))
        : (i === 0 || i === index) && g.events.length !== 1) ||
      placed?.type !== "card_moved" || success?.type !== "monster_special_summoned" ||
      (window?.type !== "quick_timing_opened" && window?.type !== "trigger_timing_opened" &&
        window?.type !== "game_finished") || (window.type === "game_finished" && !deckOut))
    throw new Error("Incomplete Xyz procedure");
  if (!head.responsePending) gameTimelineSchema.parse({ schemaVersion: 4, timingPoints: [first, second] });
  if (window.type !== "game_finished" && (!same(window.cause, head.cause) ||
      (window.type === "quick_timing_opened" ? window.sourceTimingPointId !== second.timingPointId ||
        window.firstResponderId !== success.playerId : window.currentPlayerId !== success.playerId || window.layer !== "turn_player_mandatory" ||
        !head.responsePending && !window.scopeId.startsWith("trigger-scope:rule-action:xyz:"))))
    throw new Error("Incorrect Xyz response");
  return bindPlacement(context, timeline, group, head, placed, success);
}

function bindPlacement(context: Catalog, timeline: GameTimeline, group: readonly DomainEvent[],
  head: Attached, placed: Move, success: Success) {
  const { target, cause, extraDeckIndex, host, zoneIndex, position } = head;
  if (!("inputType" in cause) || cause.inputType !== "xyz_summon") throw new Error("Wrong Xyz cause");
  const { playerId, turnNumber } = cause;
  const events = flattenTimeline(timeline);
  const prior = events.slice(0, events.indexOf(head));
  if (prior.some(e => e.type === "game_finished" ||
      e.type === "xyz_material_attached" && isSameCardObject(e.target, target)))
    throw new Error("Duplicate or late Xyz procedure");

  const materials: Attached[] = [];
  const seen = new Set([target.instanceId]);
  const slots = context.ruleset?.zones.monster.slots ?? 5;
  let previous = -1;
  for (const e of group) {
    if (e.type !== "xyz_material_attached") break;
    const slot = e.fromObject.zoneIndex;
    if (seen.has(e.card.instanceId) || !isMonsterZoneIndex(slots, slot) || slot <= previous ||
        extraMonsterSlot(previous) || !same(e.target, target) || !same(e.cause, cause) || !same(e.host, host) ||
        e.extraDeckIndex !== extraDeckIndex || e.position !== position || e.zoneIndex !== zoneIndex ||
        e.materialIndex !== materials.length)
      throw new Error("Inconsistent Xyz attachments");
    assertMaterialOrigin(context, e, prior);
    seen.add(e.card.instanceId);
    materials.push(e);
    previous = slot;
  }
  if (!validateXyzMaterials(context, target, materials.map(e =>
    ({ card: e.card, level: e.level, levelGain: e.levelGain, changedRace: e.changedRace, position: e.originalPosition })))) throw new Error("Incorrect Xyz recipe");
  const equipment = group.slice(materials.length);
  for (const e of equipment) if (e.type === "equip_changed" && !prior.some(p =>
    p.type === "equip_changed" && p.outcome === "equipped" && same(p.source, e.source) && same(p.monster, e.monster)))
    throw new Error("Missing Xyz equipment relation");
  assertMaterialEquipment(equipment, materials, { turnNumber, turnPlayerId: playerId }, new Map(), prior);

  if (!same(placed.cause, cause) || placed.disclosure || placed.toObject.presentation ||
      placed.properSummonState?.reason !== "xyz_summon" || placed.fromObject.zoneIndex !== extraDeckIndex ||
      placed.fromObject.playerId !== playerId || !same({ ...placed.card, ...placed.fromObject.objectId }, target) ||
      placed.card.instanceId !== target.instanceId || !same(placed.toObject.objectId, host) ||
      placed.toObject.playerId !== playerId || placed.toObject.zoneIndex !== zoneIndex || !isMonsterZoneIndex(slots, zoneIndex) ||
      !same(success.card, { ...target, ...host }) || !same(success.cause, cause) ||
      success.summonMethod !== "xyz_summon" || success.sourceZone !== "extra_deck" ||
      success.sourcePlayerId !== playerId || success.playerId !== playerId ||
      success.zoneIndex !== zoneIndex || success.position !== position)
    throw new Error("Incorrect Xyz placement, success or response");
  return { success, turnNumber };
}

export function bindXyzHistory(context: Catalog, timeline: GameTimeline, points: readonly TimingPoint[]) {
  const turns = new Map<Success, number>();
  for (let i = 0; i < points.length; i++) {
    const first = points[i]!;
    if (first.closedBy === "xyz_materials_completed") {
      const head = first.eventGroups[0]?.events[0];
      if (head?.type === "xyz_material_attached" && head.responsePending) continue;
      const { success, turnNumber } = bindPair(context, timeline, first, points[++i]);
      turns.set(success, turnNumber);
    } else if (first.eventGroups.some(g => g.events.some(procedureFact))) {
      const placement = first.eventGroups[0]?.events[0];
      const prior = placement?.type === "card_moved" && timeline.timingPoints.find(p => {
        const e = p.eventGroups[0]?.events[0];
        return p.timingPointId < first.timingPointId && e?.type === "xyz_material_attached" &&
          e.responsePending && same(e.cause, placement.cause);
      });
      if (prior) {
        const { success, turnNumber } = bindPair(context, timeline, prior, first);
        turns.set(success, turnNumber);
        continue;
      }
      if (!first.closedBy.startsWith("effect_resolution_")) throw new Error("Orphan Xyz fact");
      // An effect can overlay its own simultaneous summons without opening an intervening response.
      const groups = first.eventGroups;
      for (let index = 0; index < groups.length; index++) {
        const group = groups[index]!.events;
        if (!group.some(procedureFact)) continue;
        const pair = groups[index - 1]?.events.filter(e => e.type === "monster_special_summoned");
        const head = group[0], placed = groups[index + 1]?.events, summoned = groups[index + 2]?.events;
        if (head?.type !== "xyz_material_attached" || group.length !== 2 || pair?.length !== 2 ||
            group.some(e => e.type !== "xyz_material_attached" || e.responsePending ||
              !pair.some(p => isSameCardObject(p.card, e.card))) ||
            placed?.length !== 1 || placed[0]?.type !== "card_moved" ||
            summoned?.[0]?.type !== "monster_special_summoned" || summoned.slice(1).some(e => !isSummonPlacement(e)))
          throw new Error("Invalid Xyz follow-up");
        const { success, turnNumber } = bindPlacement(context, timeline, group, head, placed[0], summoned[0]);
        turns.set(success, turnNumber);
        index += 2;
      }
    }
  }
  return turns;
}

/** A revived host has no stack, but must still carry its own previous successful procedure. */
export function assertXyzProvenance(events: readonly DomainEvent[], players?: Players) {
  const proper = new Map<string, Move>();
  for (const e of events) {
    if (e.type !== "card_moved") continue;
    const prior = proper.get(e.card.instanceId);
    if (prior ? e.properSummonState?.before !== "xyz_summon" || !same(prior.card, e.card) ||
        !isSameCardObject(prior.toObject.objectId, e.fromObject.objectId) || prior.toObject.zone !== e.fromObject.zone ||
        prior.toObject.playerId !== e.fromObject.playerId ||
        prior.toObject.zone === "monster_zone" && prior.toObject.zoneIndex !== e.fromObject.zoneIndex
      : e.properSummonState?.before === "xyz_summon")
      throw new Error("Unbound Xyz movement provenance");
    if (e.properSummonState?.after === "xyz_summon") proper.set(e.card.instanceId, e);
    else proper.delete(e.card.instanceId);
  }
  if (!players) return;
  for (const c of currentCards(players)) {
    const move = proper.get(c.instanceId);
    const location = move && move.toObject.zone !== "disappeared" && locateCardObject(players, move.toObject);
    if (move && (!location || move.toObject.zone === "monster_zone" && location.zoneIndex !== move.toObject.zoneIndex))
      throw new Error("Wrong live Xyz host location");
    if (move ? c.properlySummonedBy !== "xyz_summon" || !same(cardEventReference(c), { ...move.card, ...move.toObject.objectId })
      : c.properlySummonedBy === "xyz_summon")
      throw new Error("Unbound live Xyz provenance");
    proper.delete(c.instanceId);
  }
  if (proper.size) throw new Error("Missing Xyz host");
}

/** Recheck the original field and every unselected occurrence, including lost equipment. */
export function assertXyzDelta(context: RuleContext, before: PlayingGameState, input: XyzSummonInput,
  points: readonly TimingPoint[], after: GameState) {
  const solution = exactXyzSolution(context, before, input);
  if (after.status === "playing" && after.pendingSummon?.method === input.type) {
    const attempt = after.pendingSummon;
    if (!solution || points.length !== 1 || !same(attempt.card, solution.target.card) ||
        attempt.zoneIndex !== input.zoneIndex || attempt.position !== input.position ||
        attempt.extraDeckIndex !== solution.target.zoneIndex || attempt.materialPoint !== points[0]?.timingPointId ||
        !same(after.summonedMonsterIdsThisTurn, before.summonedMonsterIdsThisTurn))
      throw Error("Incorrect pending Extra Deck procedure");
    return;
  }
  const group = points[0]?.eventGroups[0]?.events;
  const success = points[1]?.eventGroups[1]?.events[0];
  const { window } = procedureResponse(points[1]);
  if (!solution || points.length !== 2 || !group || points[0]?.closedBy !== "xyz_materials_completed" ||
      success?.type !== "monster_special_summoned" || success.position !== input.position || success.zoneIndex !== input.zoneIndex ||
      after.status !== "playing" || after.hasSummonedThisTurn !== before.hasSummonedThisTurn ||
      after.completedActionCount !== before.completedActionCount + 1 || after.priorityPlayerId !== input.playerId ||
      !same(after.summonedMonsterIdsThisTurn, [...before.summonedMonsterIdsThisTurn, input.target.instanceId]))
    throw new Error("Xyz procedure differs from input");
  const source = { timingPointId: points[1]!.timingPointId, eventGroupId: 1, eventId: 0 };
  if (window?.type === "game_finished" ? window.reason !== "deck_out" :
      window?.type === "quick_timing_opened" ? !same(after.quickTiming?.window.sourceEvents, [source]) || after.triggerTiming :
      window?.type !== "trigger_timing_opened" || !same(after.triggerTiming?.sourceEvent, source) ||
      window.scopeId !== after.triggerTiming?.scopeId || after.quickTiming)
    throw new Error("Wrong Xyz response source");

  const { playerId, target, zoneIndex, position } = input;
  let player = before.players[playerId];
  const attachments = solution.materials.map((m, i) => {
    const e = group[i];
    if (e?.type !== "xyz_material_attached" || !same(e.card, cardEventReference(m.card)) ||
        e.fromObject.zoneIndex !== m.zoneIndex || e.originalPosition !== m.position || e.level !== m.level ||
        e.levelGain !== m.card.levelGain || e.changedRace !== m.changedRace ||
        e.extraDeckIndex !== solution.target.zoneIndex || !same(e.target, solution.target.card) ||
        !same(e.cause, { inputType: input.type, playerId, target, turnNumber: before.turnNumber }) ||
        e.material.properlySummonedBy !== m.card.properlySummonedBy)
      throw new Error("Wrong original Xyz material");
    player = withMonsterAt(player, m.zoneIndex, null);
    return e;
  });
  const groups = [{ events: attachments.map(({ eventId, ...event }) => event) }];
  const settled = settleEquipment({ ...before, players: { ...before.players, [playerId]: player } }, groups);
  const extraDeck = player.extraDeck!.slice();
  extraDeck.splice(solution.target.zoneIndex, 1);
  const placed = monsterAt(after.players[playerId], zoneIndex);
  if (!placed) throw new Error("Missing Xyz host");
  const { xyzMaterials, position: actualPosition, properlySummonedBy, specialSummoned, specialSummonedFrom, ...identity } = placed;
  if (!specialSummoned || specialSummonedFrom !== success.sourceZone || properlySummonedBy !== "xyz_summon" || actualPosition !== position ||
      !same(identity, success.card) || !same(xyzMaterials, attachments.map(e => e.material)))
    throw new Error("Xyz host and attachments disagree with success");
  const expected = withMonsterAt({ ...settled.players[playerId], extraDeck }, zoneIndex, placed);
  if (!same(after.players, { ...settled.players, [playerId]: expected }) ||
      !same(after.equipRelations, settled.equipRelations))
    throw new Error("Xyz placement or unselected card changed");
}
