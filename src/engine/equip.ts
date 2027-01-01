import { resolutionContinuation } from "../domain/chain.js";
import { settleDestructionLinks } from "./destruction-link.js";
import { isSameCardObject, type CardObjectId } from "../domain/card-object.js";
import { hostEquipmentLimitReached, equippedMonster, faceUpEquipSource, frozenEquipTarget, hasFaceUpEquipMonster } from "../domain/equip.js";
import { locateMonsterObject, monsterSlots, withMonsterAt } from "../domain/monster-zones.js";
import { monsterEquipmentAction, statEquipmentMember, type StatEquipment } from "../domain/monster-stat.js";
import type { GameState, PlayingGameState } from "../domain/state.js";
import type { DomainEventDraft, EventCause, EventGroupDraft, TimingPoint } from "../domain/timeline.js";
import { routeCardsToOwnersGraveyards, type CardSentToGraveyard } from "./graveyard.js";
import { cardEventReference, createEventGroup } from "./timeline.js";
import { equipTargetFilter, type CardDefinition } from "../domain/card.js";
import { instantiateCardFilter } from "../domain/card-filter.js";
import type { PendingEffectResolution } from "../domain/pending-effect.js";
import { filterCards } from "./card-filter.js";

export function matchesEquipTarget(state: GameState, pending: PendingEffectResolution,
  monster: CardObjectId, cardsById: ReadonlyMap<number, CardDefinition>): boolean {
  const definition = cardsById.get(pending.sourceCard.definitionId);
  if (definition?.cardType !== "spell" || definition.spellType !== "equip") return false;
  const filter = instantiateCardFilter(equipTargetFilter(definition.equipTarget), pending.activatingPlayerId);
  return filterCards({ cardsById }, state, filter).some(candidate => isSameCardObject(candidate.card, monster));
}

function hasEquipEffect(state: GameState, attacker: CardObjectId,
  cardsById: ReadonlyMap<number, CardDefinition>,
  effect: "grantEquippedPiercing" | "prohibitEquippedAttackDeclaration"): boolean {
  return state.equipRelations?.some(({ source, monster }) => {
    if (!isSameCardObject(monster, attacker)) return false;
    const equip = faceUpEquipSource(state.players, source);
    const definition = equip && cardsById.get(equip.definitionId);
    return definition?.cardType === "spell" && definition.spellType === "equip" &&
      definition[effect] === true;
  }) ?? false;
}

export function equipGrantsPiercing(state: GameState, attacker: CardObjectId,
  cardsById: ReadonlyMap<number, CardDefinition>): boolean {
  return hasEquipEffect(state, attacker, cardsById, "grantEquippedPiercing");
}

export function equipProhibitsAttackDeclaration(state: GameState, attacker: CardObjectId,
  cardsById: ReadonlyMap<number, CardDefinition>): boolean {
  return hasEquipEffect(state, attacker, cardsById, "prohibitEquippedAttackDeclaration");
}

/** An unresolved link already targets, but does not yet equip. */
export function currentEquipTarget(state: GameState, source: CardObjectId,
  cardsById: ReadonlyMap<number, CardDefinition>): CardObjectId | undefined {
  const established = equippedMonster(state, source);
  if (established || state.status !== "playing") return established;
  const lifecycle = state.chainLifecycle;
  const link = lifecycle && lifecycle.status !== "idle"
    ? lifecycle.chains.find(link => link.resolutionStatus === "pending" && !link.activationNegation &&
      isSameCardObject(link.continuation.sourceCard, source)) : undefined;
  const pending = link ? resolutionContinuation(link) : state.pendingEffectResolution;
  if (!pending || !isSameCardObject(pending.sourceCard, source)) return undefined;
  if (pending.effectType !== "spell" || pending.completionStrategy !== "resolve_equip_spell") return undefined;
  const current = state.players[pending.activatingPlayerId].spellTrapZone[pending.sourceZoneIndex];
  if (!current || current.presentation === "face_down" || !isSameCardObject(current, source)) return undefined;
  const target = frozenEquipTarget(pending, cardsById);
  return target && matchesEquipTarget(state, pending, target, cardsById) ? target : undefined;
}

function compareEstablishment(a: StatEquipment["established"], b: StatEquipment["established"]) {
  return a.timingPointId - b.timingPointId || a.eventGroupId - b.eventGroupId || a.eventId - b.eventId;
}

/** Bind to actual assigned event coordinates in the transaction. No numeric snapshot is stored. */
export function bindStatEquipment(cards: ReadonlyMap<number, CardDefinition>, state: GameState,
  points: readonly TimingPoint[]): GameState {
  let players = state.players;
  for (const point of points) for (const group of point.eventGroups) for (const event of group.events) {
    if (event.type !== "equip_changed" || event.outcome !== "equipped") continue;
    const { cause, source } = event;
    if (!("source" in cause) || cause.source !== "effect_resolution") throw new Error("Missing Equip activation");
    const card = faceUpEquipSource(players, source);
    const definition = card && cards.get(card.definitionId);
    const located = locateMonsterObject(players, event.monster);
    if (!located || located.monster.position === "face_down_defense") throw new Error("Missing Equip stat target");
    const { playerId, zoneIndex, monster } = located;
    const member = statEquipmentMember(definition, cards.get(monster.definitionId), event.hostEffectId, event.sourceEffectId);
    if (!definition || !member) continue;
    const ref: StatEquipment = { source, definitionId: definition.id, controllerId: cause.activatingPlayerId,
      ...(event.hostEffectId && { hostEffectId: event.hostEffectId, hostActionPath: event.hostActionPath }),
      ...(event.sourceEffectId && { sourceEffectId: event.sourceEffectId }), member, established: {
        timingPointId: point.timingPointId, eventGroupId: group.eventGroupId, eventId: event.eventId,
      } };
    players = { ...players, [playerId]: withMonsterAt(players[playerId], zoneIndex,
      { ...monster, statEquipment: [...monster.statEquipment ?? [], ref] }) };
  }
  return players === state.players ? state : { ...state, players };
}

/** Every live stat source has exactly one matching established relation, and conversely. */
export function assertStatEquipmentPairs(cards: ReadonlyMap<number, CardDefinition>, state: GameState) {
  const pairs = new Map<CardObjectId["instanceId"], CardObjectId & { hostEffectId?: number | undefined; sourceEffectId?: number | undefined }>();
  for (const { source, monster, hostEffectId, sourceEffectId } of state.equipRelations ?? []) {
    const card = faceUpEquipSource(state.players, source);
    const definition = card && cards.get(card.definitionId);
    const host = locateMonsterObject(state.players, monster)?.monster;
    if (!host || !statEquipmentMember(definition, cards.get(host.definitionId), hostEffectId, sourceEffectId)) {
      if (hostEffectId !== undefined || sourceEffectId !== undefined) throw new Error("Unknown equipment host effect");
      continue;
    }
    if (pairs.has(source.instanceId)) throw new Error("Duplicate Equip stat relation");
    pairs.set(source.instanceId, { ...monster, hostEffectId, sourceEffectId });
  }
  for (const player of Object.values(state.players)) for (const monster of monsterSlots(player)) {
    if (!monster?.statEquipment) continue;
    let previous: StatEquipment["established"] | undefined;
    for (const ref of monster.statEquipment) {
      const target = pairs.get(ref.source.instanceId);
      const definition = cards.get(ref.definitionId);
      if (!target || !isSameCardObject(target, monster) || target.hostEffectId !== ref.hostEffectId || target.sourceEffectId !== ref.sourceEffectId ||
          statEquipmentMember(definition, cards.get(monster.definitionId), ref.hostEffectId, ref.sourceEffectId) !== ref.member ||
          previous && compareEstablishment(previous, ref.established) >= 0 ||
          !state.players[ref.controllerId].spellTrapZone.some(c =>
            c && c.presentation !== "face_down" && c.definitionId === ref.definitionId && isSameCardObject(c, ref.source)))
        throw new Error("Equip stat reference disagrees with its pair or declaration");
      previous = ref.established;
      pairs.delete(ref.source.instanceId);
    }
  }
  if (pairs.size) throw new Error("Missing Equip stat reference");
}

// An in-place Summon can change the host's current trait without moving either endpoint.
function lostTraitOnSummon(state: GameState, cards: ReadonlyMap<number, CardDefinition> | undefined,
  source: CardObjectId, monster: CardObjectId, event: DomainEventDraft, sourceState = state): boolean {
  if (!cards || event.type !== "monster_normal_summoned" || !isSameCardObject(event.card, monster)) return false;
  const equip = faceUpEquipSource(sourceState.players, source);
  const definition = equip && cards.get(equip.definitionId);
  if (definition?.cardType !== "spell" || definition.spellType !== "equip" || !definition.equipTarget?.trait) return false;
  const filter = instantiateCardFilter(equipTargetFilter({ trait: definition.equipTarget.trait }), event.playerId);
  return !filterCards({ cardsById: cards }, state, filter).some(candidate => isSameCardObject(candidate.card, monster));
}

/** Close one atomic operation, including all simultaneous destinations, before the next choice.
 * The caller owns the draft array; only the group that invalidated an endpoint is extended. */
export function settleEquipment(state: PlayingGameState, groups: EventGroupDraft[],
  context?: Pick<import("./rules/context.js").RuleContext, "cardsById">, before = state): PlayingGameState {
  state = settleDestructionLinks(state, groups, context, before);
  if (!state.equipRelations?.length) return state;
  const lost = state.equipRelations.filter(({ source, monster }) =>
    !hasFaceUpEquipMonster(state.players, monster) ||
    !faceUpEquipSource(state.players, source) ||
    groups.some(g => g.events.some(e => lostTraitOnSummon(state, context?.cardsById, source, monster, e))));
  if (!lost.length) return state;
  const cause: EventCause = { source: "rule", rule: "equip_release",
    playerId: state.activePlayerId, turnNumber: state.turnNumber };
  const entries: CardSentToGraveyard[] = [];
  const facts: DomainEventDraft[] = [];
  for (const { source, monster } of lost) {
    const controller = Object.values(state.players).find(p => p.spellTrapZone.some(c =>
      c && c.presentation !== "face_down" && isSameCardObject(c, source)));
    facts.push({ type: "equip_changed", cause, source, monster,
      outcome: controller ? "target_lost" : "source_lost" });
    if (!controller) continue;
    const zoneIndex = controller.spellTrapZone.findIndex(c => c && isSameCardObject(c, source));
    const card = controller.spellTrapZone[zoneIndex]!;
    entries.push({ card, previousControllerId: controller.id, previousZone: "spell_trap_zone", previousZoneIndex: zoneIndex });
    facts.push({ type: "card_destroyed", cause, reason: "rule", card: cardEventReference(card),
      location: { playerId: controller.id, zone: "spell_trap_zone", zoneIndex, presentation: "face_up" } });
  }
  const moved = routeCardsToOwnersGraveyards(state.players, entries, cause, { method: "destroy", cause: "rule" }, context);
  const index = groups.findIndex(g => g.events.some(e => lost.some(({ source, monster }) =>
    lostTraitOnSummon(state, context?.cardsById, source, monster, e) ||
    e.type === "xyz_material_attached" && isSameCardObject(e.card, monster) ||
    e.type === "card_moved" && (isSameCardObject(e.fromObject.objectId, source) || isSameCardObject(e.fromObject.objectId, monster)) ||
    e.type === "battle_position_changed" && e.to === "face_down_defense" && isSameCardObject(e.card, monster))));
  if (index < 0) throw new Error("Equipment loss requires the responsible movement or position change");
  const responsible = groups[index]!;
  const consequences = [...facts, ...moved.eventGroups.flatMap(g => g.events)];
  groups[index] = {
    ...responsible,
    ...createEventGroup([...responsible.events, ...consequences]),
    ...(responsible.actionPaths && { actionPaths: [...responsible.actionPaths, ...consequences.map(() => null)] }),
  };
  let players = moved.value;
  for (const pair of lost) {
    const located = locateMonsterObject(players, pair.monster);
    if (!located?.monster.statEquipment) continue;
    const { playerId, zoneIndex } = located;
    const { statEquipment, ...retained } = located.monster;
    const remaining = statEquipment.filter(ref => !isSameCardObject(ref.source, pair.source));
    players = { ...players, [playerId]: withMonsterAt(players[playerId], zoneIndex,
      remaining.length ? { ...retained, statEquipment: remaining } : retained) };
  }
  return { ...state, players, equipRelations: state.equipRelations.filter(r => !lost.includes(r)) };
}

/** Audit only this transaction. These facts never restore authority state. */
export function assertEquipDelta(before: GameState, points: readonly TimingPoint[], after: GameState,
  cards?: ReadonlyMap<number, CardDefinition>): void {
  if (cards) assertStatEquipmentPairs(cards, after);
  const relations = [...before.equipRelations ?? []];
  for (const point of points) for (const { events } of point.eventGroups) for (const e of events) {
    if (e.type !== "equip_changed") continue;
    const { source, monster, outcome } = e;
    const index = relations.findIndex(r => isSameCardObject(r.source, source));
    if (outcome === "target_lost" || outcome === "source_lost") {
      if (index < 0 || !isSameCardObject(relations[index]!.monster, monster))
        throw new Error("Equipment release must identify an established pair");
      relations.splice(index, 1);
      const lost = outcome === "source_lost" ? source : monster;
      if (!events.some(f => outcome === "target_lost" && lostTraitOnSummon(after, cards, source, monster, f, before) ||
        f.type === "xyz_material_attached" && outcome === "target_lost" && isSameCardObject(f.card, lost) ||
        f.type === "card_moved" && isSameCardObject(f.fromObject.objectId, lost) ||
        f.type === "battle_position_changed" && f.to === "face_down_defense" && isSameCardObject(f.card, lost)))
        throw new Error("Equipment release must accompany the endpoint change");
      if (outcome === "target_lost" && (
        events.filter(f => f.type === "card_destroyed" && f.reason === "rule" && isSameCardObject(f.card, source)).length !== 1 ||
        events.filter(f => f.type === "card_moved" && f.method === "destroy" && f.movementCause === "rule" &&
          f.toObject.zone === "graveyard" && f.toObject.playerId === f.card.ownerId &&
          isSameCardObject(f.fromObject.objectId, source)).length !== 1))
        throw new Error("Lost equipment requires one rule destruction and movement");
    } else if (e.hostEffectId !== undefined || e.sourceEffectId !== undefined) {
      const selfEquip = e.sourceEffectId !== undefined;
      const effectId = e.sourceEffectId ?? e.hostEffectId!;
      if (index >= 0 || outcome !== "equipped" || !("source" in e.cause) || e.cause.source !== "effect_resolution" ||
          (selfEquip && e.hostEffectId !== undefined))
        throw new Error("Invalid monster equipment source");
      const activator = e.cause.sourceCard;
      const action = monsterEquipmentAction(cards?.get(activator.definitionId), effectId, selfEquip, e.hostActionPath);
      if (!selfEquip && !e.hostActionPath) throw new Error("Missing host equipment action");
      if (action?.actionType === "equip_to_self" && hostEquipmentLimitReached(relations, monster, effectId, action.allowMultiple))
        throw new Error("Monster equipment limit reached");
      const lifecycle = before.status === "playing" ? before.chainLifecycle : undefined;
      const link = lifecycle && lifecycle.status !== "idle"
        ? lifecycle.chains.find(link => isSameCardObject(link.continuation.sourceCard, activator) &&
          link.continuation.effectId === effectId) : undefined;
      const pending = link ? resolutionContinuation(link) : before.status === "playing" ? before.pendingEffectResolution : undefined;
      const frozen = pending?.targetsById.find(t => t.targetId === action?.source.targetID)?.targets[0]?.card;
      if (!frozen || pending?.effectId !== effectId || !isSameCardObject(pending.sourceCard, activator) ||
          !isSameCardObject(monster, selfEquip ? frozen : activator) || !events.some(m => m.type === "card_moved" &&
          isSameCardObject(m.fromObject.objectId, selfEquip ? activator : frozen) && isSameCardObject(m.toObject.objectId, source)))
        throw new Error("Monster equipment must match its activation, selection and movement");
      relations.push({ source, monster, hostEffectId: e.hostEffectId, sourceEffectId: e.sourceEffectId });
    } else {
      if (index >= 0 || !("source" in e.cause) || e.cause.source !== "effect_resolution" ||
          !isSameCardObject(e.cause.sourceCard, source))
        throw new Error("Equipment completion must identify its own activation");
      const lifecycle = before.status === "playing" ? before.chainLifecycle : undefined;
      const link = lifecycle && lifecycle.status !== "idle"
        ? lifecycle.chains.find(link => isSameCardObject(link.continuation.sourceCard, source)) : undefined;
      const pending = link ? resolutionContinuation(link) : before.status === "playing" ? before.pendingEffectResolution : undefined;
      const frozen = pending?.targetsById.find(t => t.targetId === 0)?.targets[0]?.card;
      if (pending?.completionStrategy !== "resolve_equip_spell" || !frozen || !isSameCardObject(frozen, monster))
        throw new Error("Equipment completion must retain its selected target");
      if (outcome === "equipped") relations.push({ source, monster });
    }
  }
  if (relations.length !== (after.equipRelations?.length ?? 0) || relations.some(({ source, monster, hostEffectId, sourceEffectId }, i) => {
    const pair = after.equipRelations?.[i];
    return !pair || pair.hostEffectId !== hostEffectId || pair.sourceEffectId !== sourceEffectId || !isSameCardObject(pair.source, source) || !isSameCardObject(pair.monster, monster) ||
      !faceUpEquipSource(after.players, source) || !hasFaceUpEquipMonster(after.players, monster);
  })) throw new Error("Equipment state and transaction facts disagree");
}
