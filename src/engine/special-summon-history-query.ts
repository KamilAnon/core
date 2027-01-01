import { summoningPlayer } from "./summon-success.js";
import { discardedSource } from "./effects/discarded-source.js";
import { materialSteps } from "./material-prefix-validation.js";
import { type ResolutionSegment, materialSummonOf } from "../domain/card.js";
import { assertXyzMaterialFlow } from "./xyz-material-validation.js";
import { assertXyzProvenance, bindXyzHistory } from "./xyz-summon-validation.js";
import { isSameCardObject, type CardObjectId } from "../domain/card-object.js";
import { getOpponentPlayerId } from "../domain/state.js";
import { linkedExtraDeckIndices, extraDeckSummonIndices, extraMonsterSlot, isMonsterZoneIndex, monsterAt } from "../domain/monster-zones.js";
import { bindSynchroHistory } from "./synchro-summon-validation.js";
import { assertHandFusionPair, stepDelta, type FusionDelta } from "./hand-fusion-validation.js";
import type { SpecialSummonHistoryQuery, SpecialSummonHistoryQueryResult } from "../domain/special-summon-history-query.js";
import { assertRitualSummonFacts } from "./ritual-summon-validation.js";
import { flattenTimeline, type DomainEvent, type GameTimeline, type TimingPoint } from "../domain/timeline.js";
import { type ActivationEvent, historyEventAt, bindHistoryActivationDefinition, bindHistoryChainReference, sameHistoryIdentity as same } from "./history-binding.js";
import type { RuleContext } from "./rules/context.js";

type Catalog = Pick<RuleContext, "cardsById"> & Partial<Pick<RuleContext, "ruleset">>;
type SummonEvent = Extract<DomainEvent, { type: "monster_special_summoned" }>;
function bindProcedures(context: Catalog, timeline: GameTimeline, points: readonly TimingPoint[]) {
  const turns = bindSynchroHistory(context, timeline, points);
  for (const [success, turn] of bindXyzHistory(context, timeline, points)) turns.set(success, turn);
  for (const point of points) for (const group of point.eventGroups) for (const event of group.events) {
    if (event.type !== "monster_special_summoned" || !("inputType" in event.cause)) continue;
    if (event.cause.inputType === "pendulum_summon" && event.sourceZone === "extra_deck") {
      if (!event.procedureTurnNumber || event.playerId !== event.cause.playerId || event.sourcePlayerId !== event.playerId ||
          event.summonMethod !== "special_summon") throw Error("Invalid Extra Deck Pendulum procedure");
      turns.set(event, event.procedureTurnNumber);
      continue;
    }
    if (event.cause.inputType !== "contact_summon" && event.cause.inputType !== "link_summon") continue;
    const definition = context.cardsById.get(event.card.definitionId);
    const link = event.cause.inputType === "link_summon";
    if (event.summonMethod !== (link ? "link_summon" : "special_summon") || event.sourceZone !== "extra_deck" ||
        event.playerId !== event.cause.playerId || event.card.instanceId !== event.cause.target.instanceId ||
        definition?.cardType !== "monster" || (link ? !definition.linkMaterials :
          definition.extraDeckSpecialSummonRestriction !== "send_field_fusion_materials"))
      throw Error("Invalid field material procedure");
    turns.set(event, event.cause.turnNumber);
  }
  return turns;
}

type Move = Extract<DomainEvent, { readonly type: "card_moved" }>;

function summonPath(point: TimingPoint, event: DomainEvent) {
  const group = point.eventGroups.find(g => g.events.includes(event));
  return group?.actionPaths?.[group.events.indexOf(event)];
}

function assertSummonStep(effect: { readonly resolution: readonly ResolutionSegment[] }, activation: ActivationEvent,
  activationPoint: TimingPoint, eventPoint: TimingPoint, events: readonly DomainEvent[], move: Move, event: SummonEvent) {
  const { resolution } = effect;
  const path = summonPath(eventPoint, event);
  // Local histories may omit producer paths when the declaration alone
  // identifies the step. Never infer the producer from the reported position.
  const candidates = path ? [resolution[path[0]]?.actions[path[1]]] :
    resolution.flatMap(segment => segment.actions.filter(a => a.actionType === "special_summon"));
  const action = candidates[0];
  if (candidates.length !== 1 || !same(path, summonPath(eventPoint, move)) || action?.actionType !== "special_summon" ||
      (action.summonMethod ?? "special_summon") !== event.summonMethod ||
      !action.steps[1].options.some(p => p === event.position) || action.resultID !== move.successfulResultID)
    throw Error("Wrong summon step, result, method or position");
  const from = move.fromObject;
  if (move.method !== "move" || from.objectId.instanceId !== event.card.instanceId ||
      !isSameCardObject(move.toObject.objectId, event.card) || from.objectId.zoneVersion + 1 !== event.card.zoneVersion)
    throw Error("Summon movement changed identity");

  const prior = events.slice(events.indexOf(activation) + 1, events.indexOf(move)).filter(e => same(e.cause, event.cause));
  const guard = action.requires;
  if (guard) {
    const result = prior.find(e => "successfulResultID" in e && e.successfulResultID === guard.resultID);
    if (!result || guard.type === "discarded_different_name" &&
        (result.type !== "card_moved" || result.method !== "discard" || result.card.definitionId === activation.card.definitionId))
      throw Error("Missing summon dependency");
  }
  const source = action.source;
  if (source.type === "effect_source" || action.simultaneousFromDeck?.includeSourceFromHand && from.zone === "hand") {
    const discarded = discardedSource(effect, activation.card, activationPoint.eventGroups);
    if (!isSameCardObject(discarded?.card ?? activation.card, from.objectId) || activation.card.definitionId !== move.card.definitionId ||
        activation.card.ownerId !== move.card.ownerId || (discarded?.zone ?? activation.sourceZone) !== from.zone || activation.playerId !== from.playerId)
      throw Error("Wrong self summon source");
    return;
  }
  if (source.type === "triggering_destroyed_monster") {
    const destroyed = activation.type === "monster_effect_activated" && activation.destroyedMonster;
    if (!destroyed || destroyed.position !== event.position || from.zone !== "graveyard" ||
        from.playerId !== activation.playerId || !isSameCardObject(destroyed.card, from.objectId) ||
        destroyed.card.definitionId !== move.card.definitionId || destroyed.card.ownerId !== move.card.ownerId)
      throw Error("Wrong destroyed monster or original position");
    return;
  }
  const choices = source.type === "target"
    ? activationPoint.eventGroups.flatMap(g => g.events).filter(e => e.type === "target_selected" && e.targetId === source.targetID &&
        (!action.simultaneousFromGraveyard || isSameCardObject(e.card, from.objectId)))
    : prior.filter(e => e.type === "card_selected" && e.selectionId === source.selectionID &&
        isSameCardObject(e.card, from.objectId));
  const choice = choices[0];
  if (choices.length !== 1 || !choice || (choice.type !== "target_selected" && choice.type !== "card_selected") ||
      !isSameCardObject(choice.card, from.objectId) || choice.card.definitionId !== move.card.definitionId ||
      choice.card.ownerId !== move.card.ownerId || choice.location.zone !== from.zone || choice.location.playerId !== from.playerId)
    throw Error("Wrong summon target or selection");
}

/** Effect summons still require an exact activation and Chain member. */
function bindEffectSummon(context: Catalog, timeline: GameTimeline, event: SummonEvent, delta?: FusionDelta) {
  if (!("source" in event.cause) || event.cause.source !== "effect_resolution")
    throw new Error("Unsupported effect summon history cause");
  const cause = event.cause;
  const point = timeline.timingPoints.find(p => p.timingPointId === cause.activationEvent.timingPointId);
  if (!point) throw new Error("Missing summon activation point");
  const group = point.eventGroups.find(g => g.eventGroupId === cause.activationEvent.eventGroupId);
  const members = group?.events.filter(e => e.type === "chain_added") ?? [];
  if (members.length !== 1 || members[0]!.type !== "chain_added")
    throw new Error("Effect summon requires its exact activation member");
  const member = members[0]!;
  const activation = { sequenceId: member.sequenceId, chainNumber: member.chainNumber, activationEvent: cause.activationEvent };
  const original = bindHistoryChainReference(timeline, activation).event;
  const { effect } = bindHistoryActivationDefinition(context, original);
  const material = effect && "resolution" in effect ? materialSummonOf(effect) : undefined;
  const fusion = material?.actionType === "fusion_summon_with_materials" ? material : undefined;
  const events = flattenTimeline(timeline);
  const index = events.indexOf(event);
  if (index < 0 || events.indexOf(original) >= index || original.playerId !== cause.activatingPlayerId ||
      !same(original.card, cause.sourceCard) ||
      !effect || !("resolution" in effect))
    throw new Error("Invalid effect summon history responsibility");
  const eventPoint = timeline.timingPoints.find(p => p.eventGroups.some(g => g.events.includes(event)))!;
  const moves = eventPoint.eventGroups.flatMap(g => g.events).filter((e): e is Move =>
    e.type === "card_moved" &&
    events.indexOf(e) < index && same(e.cause, cause) && e.card.instanceId === event.card.instanceId &&
    e.card.definitionId === event.card.definitionId && e.card.ownerId === event.card.ownerId &&
    e.fromObject.zone === event.sourceZone && e.fromObject.playerId === event.sourcePlayerId &&
    e.toObject.zone === "monster_zone" && e.toObject.playerId === event.playerId &&
    e.toObject.zoneIndex === event.zoneIndex && e.toObject.objectId.zoneVersion === event.card.zoneVersion &&
    e.movementCause === "effect_resolution");
  if (moves.length !== (event.sourceZone === "token" ? 0 : 1) || events.slice(0, index).some(e => e.type === "game_finished" ||
      (e.type === "chain_activation_negated" || e.type === "chain_effect_negated") && same(e.target, activation)))
    throw new Error("Effect summon success requires its actual source movement and unnegated execution");
  const path = summonPath(eventPoint, event);
  const action = path && effect.resolution[path[0]]?.actions[path[1]];
  if (action?.actionType === "summon_namesakes") {
    const side = action.groups.find(g => (g.relativePlayer === "self") === (event.playerId === original.playerId));
    const move = moves[0];
    if (!side || !move || move.method !== "move" || !same(path, summonPath(eventPoint, move)) ||
        !isSameCardObject(move.toObject.objectId, event.card) || move.fromObject.objectId.zoneVersion + 1 !== event.card.zoneVersion ||
        event.summonMethod !== "special_summon" || event.sourcePlayerId !== event.playerId ||
        !["hand", "deck", "graveyard"].includes(event.sourceZone) ||
        (side.position !== "face_up" && event.position !== side.position))
      throw Error("Invalid namesake summon origin, player or position");
    return original.activationContext;
  }
  const opposite = action?.actionType === "summon_token" && action.relativePlayer === "opponent";
  if ((event.playerId !== original.playerId) !== opposite) throw Error("Wrong recipient for effect summon");
  if (event.sourceZone === "token") {
    const group = eventPoint.eventGroups.find(g => g.events.includes(event))!;
    const definition = context.cardsById.get(event.card.definitionId);
    if ((action?.actionType !== "summon_token_pair" && action?.actionType !== "summon_token") ||
        definition?.cardType !== "monster" || !definition.token || action.definitionId !== event.card.definitionId ||
        event.card.zoneVersion !== 0 || event.card.ownerId !== event.playerId || event.sourcePlayerId !== event.playerId ||
        event.summonMethod !== "special_summon") throw Error("Invalid token generation");
    if (action.actionType === "summon_token") {
      if (!event.statModifiers) throw Error("Missing token stats");
      return original.activationContext;
    }
    if (action.position !== event.position || group.events.length !== 2 ||
        !group.events.some(other => other.type === "monster_special_summoned" && other.sourceZone === "token" &&
          same(other.cause, cause) && same(summonPath(eventPoint, other), path) &&
          other.zoneIndex !== event.zoneIndex && other.card.instanceId !== event.card.instanceId))
      throw Error("Invalid simultaneous token generation");
    return original.activationContext;
  }
  if (action?.actionType === "fusion_summon_revealed_name" || !path &&
      effect.resolution.some(segment => segment.actions.some(a => a.actionType === "fusion_summon_revealed_name"))) {
    const reveal = events.slice(0, events.indexOf(original)).reverse().find(e => e.type === "cards_revealed" &&
      e.zone === "extra_deck" && "source" in e.cause && e.cause.source === "effect_resolution" &&
      same(e.cause.sourceCard, cause.sourceCard));
    const move = moves[0]!;
    if (reveal?.type !== "cards_revealed" || reveal.cards[0]?.definitionId !== event.card.definitionId ||
        event.summonMethod !== "fusion_summon" || event.sourceZone !== "extra_deck" ||
        event.sourcePlayerId !== event.playerId || event.card.ownerId !== event.playerId ||
        move.fromObject.zone !== "extra_deck" || move.fromObject.presentation !== "face_down" ||
        move.properSummonState?.reason !== "fusion_summon" || !same(path, summonPath(eventPoint, move)))
      throw Error("Invalid revealed-name Fusion Summon");
  } else if (fusion && (!path || action?.actionType === "fusion_summon_with_materials"))
    assertHandFusionPair(context, timeline, activation, event, original.activationContext, effect.resolution, delta);
  else if (event.summonMethod === "ritual_summon")
    assertRitualSummonFacts(context, timeline.timingPoints, undefined, timeline);
  else assertSummonStep(effect, original, point, eventPoint, events, moves[0]!, event);
  return original.activationContext;
}
export function assertSpecialSummonHistoryFacts(context: Catalog, timeline: GameTimeline): void {
  assertRitualSummonFacts(context, timeline.timingPoints, undefined, timeline);
  // Match the two facts even across batches. Deleting a success must not
  // turn its tagged movement into an unrelated resolution action.
  const pending = new Set<Move>();
  for (const point of timeline.timingPoints) for (const group of point.eventGroups) for (const [i, event] of group.events.entries()) {
    if (event.type === "card_moved") {
      const definition = context.cardsById.get(event.card.definitionId);
      const token = definition?.cardType === "monster" && definition.token === true;
      if (token !== (event.toObject.zone === "disappeared") || token && event.fromObject.zone !== "monster_zone")
        throw Error("Invalid token disappearance");
    }
    if (event.type === "card_moved" && event.movementCause === "effect_resolution" &&
        event.toObject.zone === "monster_zone" && group.actionPaths?.[i]) pending.add(event);
    if (event.type !== "monster_special_summoned") continue;
    if (event.sourceZone !== "token" && group.actionPaths?.[i]) {
      const move = [...pending].find(m => isSameCardObject(m.toObject.objectId, event.card) && same(m.cause, event.cause));
      if (!move) throw Error("Missing or reused summon movement");
      pending.delete(move);
    }
    if (event.sourceZone !== "extra_deck" &&
        event.summonMethod !== "ritual_summon" && "source" in event.cause && event.cause.source === "effect_resolution")
      bindEffectSummon(context, timeline, event);
  }
  if (pending.size) throw Error("Missing success for summon movement");
  assertExtraDeckSummonFacts(context, timeline, timeline.timingPoints);
}

/** Also check from the selection/movement side, even when the success was removed. */
export function assertExtraDeckSummonFacts(context: Catalog, timeline: GameTimeline,
  points: readonly TimingPoint[], delta?: FusionDelta) {
  const procedures = bindProcedures(context, timeline, points);
  const events = points.flatMap(point => point.eventGroups.flatMap(group => group.events));
  const successes = events.filter(event => event.type === "monster_special_summoned" && event.sourceZone === "extra_deck");
  for (const event of successes) {
    if (event.type === "monster_special_summoned" && !procedures.has(event)) bindEffectSummon(context, timeline, event, delta);
  }
  // Also validate links with no successful summons, including missing result facts.
  for (const event of events) {
    const cause = event.cause;
    if (event.type !== "chain_resolved" || event.outcome === "effect_negated" ||
        !("source" in cause) || cause.source !== "effect_resolution") continue;
    const definition = context.cardsById.get(cause.sourceCard.definitionId);
    if (!definition?.effects?.some(e => "resolution" in e && materialSummonOf(e))) continue;
    const original = historyEventAt(timeline, cause.activationEvent);
    if ((original.type !== "spell_activated" && original.type !== "spell_effect_activated" &&
        original.type !== "monster_effect_activated") ||
        !same(original.card, cause.sourceCard) || original.playerId !== cause.activatingPlayerId)
      throw Error("Invalid Fusion source identity");
    const { effect } = bindHistoryActivationDefinition(context, original);
    if (!effect || !("resolution" in effect) || !materialSummonOf(effect)) continue;
    materialSteps(timeline.timingPoints, effect.resolution, cause);
  }
  assertExtraDeckPlacements(context, points, delta);
}
/** Read-only and scoped: no scene lookup and no success inferred from activation IR. */
export function evaluateSpecialSummonHistoryQuery(context: Catalog,
  timeline: GameTimeline, query: SpecialSummonHistoryQuery): SpecialSummonHistoryQueryResult {
  const procedures = bindProcedures(context, timeline, timeline.timingPoints);
  if (timeline.timingPoints.some(point => point.closedBy === "xyz_materials_completed" ||
      point.eventGroups.some(group => group.events.some(e => e.type === "card_moved" &&
        (e.fromObject.zone === "xyz_material" || e.properSummonState?.before === "xyz_summon"))))) {
    assertXyzMaterialFlow(timeline.timingPoints);
    assertXyzProvenance(flattenTimeline(timeline));
  }
  let exists = false;
  for (const point of timeline.timingPoints) {
    const events = point.eventGroups.flatMap(g => g.events);
    const matches = events.filter((event): event is SummonEvent =>
      event.type === "monster_special_summoned" && summoningPlayer(event) === query.performingPlayerId &&
      (query.fromZones === "all" || query.fromZones.some(zone => zone === event.sourceZone)));
    if (!matches.length) continue;
    assertExtraDeckPlacements(context, [point]);
    for (const event of matches) {
      if ("inputType" in event.cause && (event.cause.inputType === "special_summon_monster" ||
          event.cause.inputType === "pendulum_summon" && event.sourceZone !== "extra_deck")) {
        if (event.sourceZone !== "hand" || event.sourcePlayerId !== event.playerId || event.cause.playerId !== event.playerId ||
            !event.procedureTurnNumber || !events.slice(0, events.indexOf(event)).some(move =>
              move.type === "card_moved" && move.movementCause === "summon_procedure" && same(move.cause, event.cause) &&
              move.fromObject.zone === "hand" && move.toObject.zone === "monster_zone" &&
              move.toObject.zoneIndex === event.zoneIndex && isSameCardObject(move.toObject.objectId, event.card)))
          throw Error("Hand procedure requires its turn and movement");
        if (event.procedureTurnNumber === query.turnNumber) exists = true;
        continue;
      }
      if ((procedures.get(event) ?? bindEffectSummon(context, timeline, event).turnNumber) === query.turnNumber) exists = true;
    }
  }
  return { aggregate: query.aggregate, value: query.aggregate === "exists" ? exists : !exists };
}

// Pendulum Summons emit all movements, then all successes in the same member order.
function pendulumPartners(point: TimingPoint) {
  const partners = new Map<DomainEvent, DomainEvent>();
  for (const [index, group] of point.eventGroups.entries()) {
    const moves = group.events;
    if (!moves.some(e => e.type === "card_moved" && e.fromObject.zone === "extra_deck" &&
        e.toObject.zone === "monster_zone" && "inputType" in e.cause && e.cause.inputType === "pendulum_summon")) continue;
    const successes = point.eventGroups[index + 1]?.events;
    if (successes?.length !== moves.length) throw Error("Incomplete Pendulum Summon group");
    for (const [i, move] of moves.entries()) {
      const success = successes[i]!;
      if (move.type !== "card_moved" || success.type !== "monster_special_summoned" ||
          !same(move.cause, success.cause) || move.fromObject.zone !== success.sourceZone ||
          !isSameCardObject(move.toObject.objectId, success.card))
        throw Error("Mismatched Pendulum Summon group");
      partners.set(move, success);
      partners.set(success, move);
    }
  }
  return partners;
}

/** Audit in both directions. A local history need not establish the opening board. */
function assertExtraDeckPlacements(context: Catalog, points: readonly TimingPoint[], delta?: FusionDelta) {
  const slots = context.ruleset?.zones.monster.slots ?? 5;
  const released: CardObjectId[] = [];
  const valid = (index: number) => isMonsterZoneIndex(slots, index);
  for (const point of points) {
    const events = point.eventGroups.flatMap(g => g.events);
    const partners = pendulumPartners(point);
    let pendulumDepartures = 0;
    for (const [index, event] of events.entries()) {
      if (event.type === "monster_special_summoned") {
        const previous = partners.get(event) ?? events[index - 1];
        if (!valid(event.zoneIndex) || (event.sourceZone !== "extra_deck" && extraMonsterSlot(event.zoneIndex)) ||
            (event.sourceZone === "extra_deck" && (previous?.type !== "card_moved" ||
              previous.fromObject.zone !== "extra_deck" || previous.toObject.zone !== "monster_zone")))
          throw new Error("Invalid monster zone or orphan Extra Deck success");
      }
      if (event.type === "xyz_material_attached" && delta)
        released.push(event.fromObject.objectId);
      if (event.type !== "card_moved") continue;
      const { fromObject: from, toObject: to, card } = event;
      if (from.zone === "monster_zone" && !valid(from.zoneIndex) ||
          to.zone === "monster_zone" && (!valid(to.zoneIndex) || extraMonsterSlot(to.zoneIndex) && from.zone !== "extra_deck"))
        throw new Error("Invalid monster zone movement");
      if (from.zone === "monster_zone" && delta) released.push(from.objectId);
      if (from.zone !== "extra_deck" || to.zone !== "monster_zone") continue;
      const success = partners.get(event) ?? events[index + 1], definition = context.cardsById.get(card.definitionId);
      if (definition?.cardType !== "monster" || definition.monsterTraits.includes("link") !==
          ("inputType" in event.cause && event.cause.inputType === "link_summon") || !from.presentation ||
          from.presentation === "face_up" && (!definition.monsterTraits.includes("pendulum") || (!extraMonsterSlot(to.zoneIndex) && !partners.has(event))) ||
          "inputType" in event.cause && event.cause.inputType === "pendulum_summon" &&
            (from.presentation !== "face_up" || event.movementCause !== "summon_procedure") ||
          event.method !== "move" || from.objectId.instanceId !== card.instanceId || to.objectId.instanceId !== card.instanceId ||
          to.objectId.zoneVersion !== from.objectId.zoneVersion + 1 || success?.type !== "monster_special_summoned" ||
          point.eventGroups.some(group => {
            const offset = group.events.indexOf(event);
            if (offset < 0 || !group.events.includes(success)) return false;
            // Movement and success need distinct batches of the same action even when grouped.
            const runs = group.simultaneous?.runs ?? [];
            let end = 0;
            for (const [i, run] of runs.entries()) {
              end += run.count;
              if (end === offset + 1) return runs[i + 1]?.actionIndex !== run.actionIndex;
            }
            return true;
          }) ||
          success.sourceZone !== from.zone || success.sourcePlayerId !== from.playerId || success.playerId !== to.playerId ||
          success.zoneIndex !== to.zoneIndex || !same(success.cause, event.cause) ||
          !same(success.card, { ...card, ...to.objectId }) ||
          ("inputType" in success.cause && success.cause.inputType === "contact_summon"
            ? event.properSummonState?.reason !== "contact_summon"
            : success.summonMethod === "special_summon" ? event.properSummonState !== undefined :
            event.properSummonState?.reason !== success.summonMethod))
        throw new Error("Extra Deck movement and summon disagree");
      if (delta) {
        const scene = stepDelta(delta, success);
        const landings = partners.has(event) || success.summonMethod === "link_summon"
          ? linkedExtraDeckIndices(scene.before, to.playerId, context.cardsById,
              success.summonMethod === "link_summon" ? { card: success.card, released } : undefined)
          : extraDeckSummonIndices(scene.before[to.playerId], scene.before[getOpponentPlayerId(to.playerId)], from.presentation, released);
        if (!landings.includes(to.zoneIndex)) throw new Error("Unavailable Extra Deck landing");
        // Pendulum members leave in source order. Each movement records the index after earlier departures.
        const originalIndex = from.zoneIndex + (partners.has(event) ? pendulumDepartures++ : 0);
        const entry = scene.before[from.playerId].extraDeck?.[originalIndex];
        const monster = monsterAt(scene.after[to.playerId], to.zoneIndex);
        if (!entry || !isSameCardObject(entry.card, from.objectId) || entry.presentation !== from.presentation ||
            entry.card.definitionId !== card.definitionId || entry.card.ownerId !== card.ownerId ||
            !monster || !isSameCardObject(monster, to.objectId) || monster.position !== success.position ||
            monster.definitionId !== card.definitionId || monster.ownerId !== card.ownerId)
          throw new Error("Extra Deck placement differs from transaction");
      }
    }
  }
}
