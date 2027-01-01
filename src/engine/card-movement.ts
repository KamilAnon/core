import type { CounterHost } from "../domain/card-counters.js";
import type { XyzSolution } from "./materials/xyz.js";
import { availableExtraMonsterIndices, emptyMainMonsterIndices, extraMonsterOccupant, extraMonsterSlot, extraZoneReserved, monsterAt, monsterLayoutError, monsterSlots, withMonsterAt } from "../domain/monster-zones.js";
import type { ProperSummonState } from "../domain/proper-summon-state.js";
import type { ChainReference } from "../domain/chain.js";
import { cardObjectIdOf, isSameCardObject, nextZoneVersion, type CardObjectId } from "../domain/card-object.js";
import type { BanishedCard, BattlePosition, CardInstance, MonsterInstance, PlayerId, Players } from "../domain/state.js";
import type { CardZone } from "../domain/card-filter.js";
import type { BanishReason } from "../domain/banish.js";
import type { CardMovementCause, CardMovementMethod } from "../domain/card-movement-semantics.js";
import type { NormalSummonProvenance } from "../domain/normal-summon.js";
import type { CardEventDisclosure, DomainEventDraft, EventCause } from "../domain/timeline.js";
export type { CardMovementCause, CardMovementMethod } from "../domain/card-movement-semantics.js";

export interface CardObjectLocation {
  readonly objectId: CardObjectId;
  readonly playerId: PlayerId;
  readonly zone: CardZone;
  readonly zoneIndex: number;
}

export interface LocatedCardObject extends CardObjectLocation {
  readonly card: CardInstance & CounterHost & Pick<MonsterInstance, "targetNegation" | "token">;
  readonly extraDeckPresentation?: "face_up" | "face_down";
  readonly banishedPresentation?: "face_up" | "face_down";
}

export type CardObjectDestination = {
  readonly playerId: PlayerId;
  readonly zone: "extra_deck";
  readonly zoneIndex: number;
  readonly presentation: "face_up" | "face_down";
} | {
  readonly playerId: PlayerId;
  readonly zone: "deck" | "hand" | "graveyard";
  readonly graveIdentityNegated?: true;
  readonly zoneIndex: number;
} | {
  readonly playerId: PlayerId;
  readonly zone: "monster_zone";
  readonly zoneIndex: number;
  readonly position: BattlePosition;
  readonly normalSummonProvenance?: NormalSummonProvenance;
  readonly specialSummoned?: true;
  readonly specialSummonedFrom?: MonsterInstance["specialSummonedFrom"];
  readonly linkSummonedFrom?: "extra_deck";
  readonly properlySummonedBy?: NonNullable<CardInstance["properlySummonedBy"]>;
  readonly attachment?: XyzAttachment;
} | {
  readonly playerId: PlayerId;
  readonly zone: "spell_trap_zone";
  readonly zoneIndex: number;
  readonly pendulumZone?: "resolved";
  /** Legacy callers omit this and place a face-up card. */
  readonly presentation?: "face_up" | "face_down";
  readonly setAtTurnNumber?: number;
} | {
  readonly playerId: PlayerId;
  readonly zone: "field_zone";
  readonly zoneIndex: 0;
  readonly presentation?: "face_up" | "face_down";
  readonly setAtTurnNumber?: number;
} | {
  readonly playerId: PlayerId;
  readonly zone: "banished";
  readonly zoneIndex: number;
  readonly presentation: "face_up" | "face_down";
  readonly banishReason: BanishReason;
  readonly endPhaseReturn?: BanishedCard["endPhaseReturn"];
};

export interface CardMovementFact {
  readonly card: Pick<CardInstance, "instanceId" | "definitionId" | "ownerId">;
  readonly fromObject: LocatedCardObject;
  readonly toObject: LocatedCardObject;
  readonly properSummonState?: ProperSummonState;
}

export interface CardMovementResult {
  readonly players: Players;
  readonly movement: CardMovementFact;
  readonly cleanups: readonly XyzCleanupFact[];
}

type MoveDraft = Extract<DomainEventDraft, { type: "card_moved" }>;
type AttachDraft = Extract<DomainEventDraft, { type: "xyz_material_attached" }>;
type MaterialSource = Extract<MoveDraft["fromObject"], { zone: "xyz_material" }>;

export interface XyzAttachment {
  readonly host: CardObjectId;
  readonly materials: readonly CardInstance[];
}

function nextOccurrence(card: CardInstance) {
  const { instanceId, definitionId, ownerId, zoneVersion, properlySummonedBy } = card;
  return { instanceId, definitionId, ownerId, zoneVersion: nextZoneVersion(zoneVersion),
    ...(properlySummonedBy && { properlySummonedBy }) };
}

/** Stage an exact solution. These occurrences cannot be queried between release and placement. */
export function stageXyzMaterials(players: Players, solution: XyzSolution,
  landing: { zoneIndex: number; position: "attack" | "face_up_defense" },
  cause: Extract<EventCause, { inputType: "xyz_summon" }>) {
  const { target, materials } = solution;
  const { playerId } = target;
  const original = players[playerId];
  const extra = original.extraDeck?.[target.zoneIndex];
  if (monsterLayoutError(players) || !extra || extra.presentation !== "face_down" ||
      !isSameCardObject(extra.card, target.card) || !isSameCardObject(extra.card, cause.target) ||
      extra.card.properlySummonedBy || extra.card.ownerId !== playerId || cause.playerId !== playerId || materials.length < 2 ||
      !solution.landings.some(l => l.zoneIndex === landing.zoneIndex && l.position === landing.position))
    throw new Error("Invalid Xyz source or landing");
  const host = { instanceId: extra.card.instanceId, zoneVersion: nextZoneVersion(extra.card.zoneVersion) };
  let player = original;
  const events = materials.map(({ id, zoneIndex, position, level, changedRace }, materialIndex) => {
    const prior = monsterAt(original, zoneIndex);
    if (!prior || !isSameCardObject(prior, id) || prior.position !== position || prior.xyzMaterials ||
        (materialIndex && zoneIndex <= materials[materialIndex - 1]!.zoneIndex))
      throw new Error("Invalid Xyz material order or occurrence");
    const { ownerId, definitionId } = prior;
    const { properlySummonedBy, ...next } = nextOccurrence(prior);
    if (properlySummonedBy === "xyz_summon" || properlySummonedBy === "link_summon")
      throw new Error("Xyz material requires a Level");
    player = withMonsterAt(player, zoneIndex, null);
    return { type: "xyz_material_attached", cause, card: { ...cardObjectIdOf(prior), ownerId, definitionId },
      ...(prior.targetNegation && { endedNegation: prior.targetNegation }),
      ...(prior.temporaryControl && { controlEnded: "left_field" as const }),
      ...(prior.counters && { clearedCounters: prior.counters }),
      fromObject: { objectId: cardObjectIdOf(prior), playerId, zone: "monster_zone", zoneIndex, presentation: "face_up" },
      material: { ...next, ...(properlySummonedBy && { properlySummonedBy }) }, materialIndex,
      ...(changedRace && { changedRace }),
      ...(prior.levelGain && { levelGain: prior.levelGain }),
      originalPosition: position, level, target: { ...cardObjectIdOf(extra.card), definitionId: extra.card.definitionId, ownerId: extra.card.ownerId },
      extraDeckIndex: target.zoneIndex, host, zoneIndex: landing.zoneIndex, position: landing.position } satisfies AttachDraft;
  });
  const attachment: XyzAttachment = { host, materials: events.map(e => e.material) };
  return { players: { ...players, [playerId]: player }, events, attachment };
}

/** A material stops being attached before a card is routed. No intermediate occurrence or trigger. */
export function xyzCleanupIntents(movement: CardMovementFact) {
  const { fromObject: from } = movement;
  if (from.zone !== "monster_zone" || !("xyzMaterials" in from.card)) return [];
  const { xyzMaterials } = from.card as MonsterInstance;
  return materialIntents(xyzMaterials, from);
}

function materialIntents(xyzMaterials: MonsterInstance["xyzMaterials"], from: Pick<CardObjectLocation, "playerId" | "zoneIndex" | "objectId">) {
  return (xyzMaterials ?? []).map((card, materialIndex) => ({
    identity: "card" as const, card,
    source: { zone: "xyz_material" as const, objectId: cardObjectIdOf(card), host: cardObjectIdOf(from.objectId),
      playerId: from.playerId, zoneIndex: from.zoneIndex, materialIndex },
    destination: { zone: "graveyard" as const, playerId: card.ownerId },
  }));
}

interface XyzCleanupFact {
  readonly card: CardInstance;
  readonly fromObject: MaterialSource;
  readonly toObject: LocatedCardObject;
}

export function xyzCleanupEvents(facts: readonly XyzCleanupFact[]): MoveDraft[] {
  return materialMoveEvents(facts);
}

function materialMoveEvents(facts: readonly XyzCleanupFact[], cause?: EventCause): MoveDraft[] {
  return facts.map(({ card, fromObject, toObject }) => {
    const { instanceId, definitionId, ownerId, properlySummonedBy } = card;
    return {
      type: "card_moved", card: { instanceId, definitionId, ownerId }, fromObject,
      toObject: movementEventObject(toObject), method: "move", movementCause: !cause ? "rule" :
        "source" in cause && cause.source === "rule" && cause.rule === "substitute_destruction" ? "effect_resolution" : "effect_cost",
      cause: cause ?? { source: "rule", rule: "xyz_material_cleanup", host: fromObject.host, playerId: fromObject.playerId },
      ...(properlySummonedBy && { properSummonState: { before: properlySummonedBy,
        after: properlySummonedBy, reason: "carried_across_zone_change" } as ProperSummonState }),
    };
  });
}

interface MovementRequest {
  readonly source: CardObjectLocation;
  readonly destination: (current: Players) => CardObjectDestination;
  readonly resetProperSummonState?: true | undefined;
}

/** Append all primary moves first. Only then can an owner's cleanup indices be assigned. */
export function moveCardObjects(players: Players, requests: readonly MovementRequest[]) {
  const movements: CardMovementFact[] = [];
  for (const request of requests) {
    const result = movePrimary(players, request.source, request.destination(players), request);
    players = result.players;
    movements.push(result.movement);
  }
  const cleanups: XyzCleanupFact[] = [];
  for (const intent of movements.flatMap(xyzCleanupIntents)) {
    const result = moveMaterial(players, intent);
    players = result.players;
    cleanups.push(result.fact);
  }
  return { players, movements, cleanups };
}

export function materialPaymentOptions(players: Players, playerId: PlayerId, source?: CardObjectId) {
  return monsterSlots(players[playerId]).flatMap((host, zoneIndex) =>
    host?.xyzMaterials && host.position !== "face_down_defense" && (!source || isSameCardObject(host, source))
      ? materialIntents(host.xyzMaterials, { playerId, zoneIndex, objectId: cardObjectIdOf(host) }) : []);
}

export function detachMaterial(players: Players, playerId: PlayerId, instanceId: string, cause: EventCause, source?: CardObjectId) {
  const intent = materialPaymentOptions(players, playerId, source).find(m => m.card.instanceId === instanceId);
  if (!intent) return undefined;
  const { zoneIndex, materialIndex } = intent.source;
  const { xyzMaterials, ...host } = monsterAt(players[playerId], zoneIndex)!;
  const retained = xyzMaterials!.filter((_, index) => index !== materialIndex);
  const player = withMonsterAt(players[playerId], zoneIndex, retained.length ? { ...host, xyzMaterials: retained } : host);
  const result = moveMaterial({ ...players, [playerId]: player }, intent);
  return { players: result.players, events: materialMoveEvents([result.fact], cause) };
}

export function releasePendingMaterials(players: Players, attachment: XyzAttachment, playerId: PlayerId, zoneIndex: number) {
  const facts = materialIntents(attachment.materials, { playerId, zoneIndex, objectId: attachment.host }).map(intent => {
    const result = moveMaterial(players, intent);
    players = result.players;
    return result.fact;
  });
  return { players, events: materialMoveEvents(facts) };
}

function moveMaterial(players: Players, { source, card, destination }: ReturnType<typeof materialIntents>[number]) {
  const { playerId, zone } = destination;
  const next = nextOccurrence(card);
  const zoneIndex = players[playerId].graveyard.length;
  players = replaceZone(players, playerId, zone, insertIntoZone(players[playerId], { ...destination, zoneIndex }, next));
  return { players, fact: { card, fromObject: source, toObject: {
    ...destination, zoneIndex, objectId: cardObjectIdOf(next), card: next,
  } } };
}

export function cardMovedEvent({
  movement,
  cause,
  method,
  movementCause,
  disclosure,
  fromPresentation,
  toPresentation,
  negatedCardActivation,
}: {
  readonly movement: CardMovementFact;
  readonly cause: EventCause;
  readonly method: CardMovementMethod;
  readonly movementCause: CardMovementCause;
  readonly negatedCardActivation?: ChainReference;
  readonly disclosure?: CardEventDisclosure;
  readonly fromPresentation?: "face_up" | "face_down";
  readonly toPresentation?: "face_up" | "face_down";
}): Extract<DomainEventDraft, { type: "card_moved" }> {
  const recordedFromPresentation = fromPresentation ?? movementPresentation(movement.fromObject);
  const recordedToPresentation = toPresentation ?? movementPresentation(movement.toObject);
  return {
    type: "card_moved",
    cause,
    card: movement.card,
    ...(movement.fromObject.zone === "spell_trap_zone" && "pendulumZone" in movement.fromObject.card &&
      movement.fromObject.card.pendulumZone !== undefined && { fromPendulumZone: true as const }),
    ...(movement.fromObject.card.targetNegation
      ? { endedNegation: movement.fromObject.card.targetNegation } : {}),
    ...("temporaryControl" in movement.fromObject.card && movement.fromObject.card.temporaryControl
      ? { controlEnded: "left_field" as const } : {}),
    ...("levelGain" in movement.fromObject.card && typeof movement.fromObject.card.levelGain === "number" &&
      { levelGain: movement.fromObject.card.levelGain }),
    ...(movement.fromObject.card.counters && { clearedCounters: movement.fromObject.card.counters }),
    fromObject: {
      ...movementEventObject(movement.fromObject),
      ...(recordedFromPresentation === undefined ? {} : { presentation: recordedFromPresentation }),
    },
    toObject: movement.fromObject.card.token && movement.toObject.zone !== "monster_zone"
      ? { ...movementEventObject(movement.toObject), zone: "disappeared", zoneIndex: movement.fromObject.zoneIndex }
      : {
          ...movementEventObject(movement.toObject),
          ...(recordedToPresentation === undefined ? {} : { presentation: recordedToPresentation }),
        },
    method,
    movementCause,
    ...(movement.properSummonState === undefined ? {} : { properSummonState: movement.properSummonState }),
    ...(negatedCardActivation === undefined ? {} : { negatedCardActivation }),
    ...(disclosure === undefined ? {} : { disclosure }),
  };
}

function movementPresentation(
  location: LocatedCardObject,
): "face_up" | "face_down" | undefined {
  if (location.zone === "monster_zone" && "position" in location.card && location.card.position === "face_down_defense")
    return "face_down";
  if (location.zone === "spell_trap_zone" || location.zone === "field_zone") {
    const card = location.card as CardInstance & { readonly presentation?: "face_up" | "face_down" };
    return card.presentation ?? "face_up";
  }
  if (location.zone === "extra_deck") return location.extraDeckPresentation;
  if (location.zone === "banished") return location.banishedPresentation;
  return undefined;
}

export function movementEventObject(location: LocatedCardObject) {
  return {
    objectId: location.objectId,
    playerId: location.playerId,
    zone: location.zone,
    zoneIndex: location.zoneIndex,
  };
}

export function locateCardObject(
  players: Players,
  reference: CardObjectLocation,
): LocatedCardObject | undefined {
  const entries = cardsInZone(players, reference.playerId, reference.zone);
  const atExpectedIndex = entries.find((entry) => entry.zoneIndex === reference.zoneIndex);
  const located = atExpectedIndex !== undefined && isSameCardObject(atExpectedIndex.card, reference.objectId)
    ? atExpectedIndex
    : entries.find((entry) => isSameCardObject(entry.card, reference.objectId));
  return located === undefined ? undefined : { ...reference, ...located };
}

export function moveCardObject(
  players: Players,
  source: CardObjectLocation,
  destination: CardObjectDestination,
  options: { readonly resetProperSummonState?: true } = {},
): CardMovementResult {
  const batch = moveCardObjects(players, [{ source, destination: () => destination, ...options }]);
  return { players: batch.players, movement: batch.movements[0]!, cleanups: batch.cleanups };
}

// Leaving clears the lock but keeps the return address for the later trigger.
function releaseReservedZones(players: Players, located: LocatedCardObject): Players {
  if (located.zone !== "spell_trap_zone" && located.zone !== "banished") return players;
  if (!players[0].reservedMonsterZones && !players[1].reservedMonsterZones) return players;

  const entries = Object.values(players).flatMap(owner => owner.banishedCards);
  for (const entry of entries) {
    const due = entry.endPhaseReturn;
    if (!due?.reservation) continue;
    const { zoneIndex } = due.reservation;
    if (located.zone === "banished") {
      if (!isSameCardObject(entry.card, located.card)) continue;
      // A later source can lock the same zone while this return is pending.
      const relocked = entries.some(other => {
        const next = other.endPhaseReturn;
        if (other === entry || next?.playerId !== due.playerId || next.reservation?.zoneIndex !== zoneIndex) return false;
        if ("standbyPlayerId" in next.reservation) return true;
        const id = next.reservation.source;
        return Object.values(players).some(p => p.spellTrapZone.some(card => card && isSameCardObject(card, id)));
      });
      if (relocked) continue;
    } else if (!("source" in due.reservation) || !isSameCardObject(due.reservation.source, located.card)) continue;
    const { reservedMonsterZones = [], ...player } = players[due.playerId];
    const remaining = reservedMonsterZones.filter(index => index !== zoneIndex);
    players = { ...players, [due.playerId]: remaining.length ? { ...player, reservedMonsterZones: remaining } : player };
  }
  return players;
}

function movePrimary(players: Players, source: CardObjectLocation, destination: CardObjectDestination,
  options: Pick<MovementRequest, "resetProperSummonState">): Omit<CardMovementResult, "cleanups"> {
  const beforeError = monsterLayoutError(players);
  if (beforeError) throw new Error(beforeError);
  const located = locateCardObject(players, source);
  if (located === undefined || (source.zone === "monster_zone" && located.zoneIndex !== source.zoneIndex)) {
    throw new Error(
      `Card object is not in its expected zone: ${source.objectId.instanceId}@${source.objectId.zoneVersion}`,
    );
  }
  players = releaseReservedZones(players, located);
  assertDestinationAvailable(players, destination);
  if (options.resetProperSummonState && destination.zone !== "deck" && destination.zone !== "extra_deck")
    throw new Error("Proper summon reset requires an actual deck return");
  const reset = ((located.card.properlySummonedBy === "link_summon" || located.card.properlySummonedBy === "contact_summon" || located.card.properlySummonedBy === "synchro_summon" ||
      located.card.properlySummonedBy === "xyz_summon") && destination.zone === "extra_deck") ||
    (options.resetProperSummonState && located.card.properlySummonedBy !== undefined) ||
    (located.card.properlySummonedBy === "ritual_summon" && (destination.zone === "hand" || destination.zone === "deck"));
  const destinationCard: CardInstance = {
    instanceId: located.card.instanceId,
    ...(destination.zone === "graveyard" && destination.graveIdentityNegated && { graveIdentityNegated: true as const }),
    zoneVersion: nextZoneVersion(located.card.zoneVersion),
    definitionId: located.card.definitionId,
    ownerId: located.card.ownerId,
    ...(reset ? {} : destination.zone === "monster_zone" && destination.properlySummonedBy !== undefined
      ? { properlySummonedBy: destination.properlySummonedBy }
      : located.card.properlySummonedBy === undefined ? {}
      : { properlySummonedBy: located.card.properlySummonedBy }),
  };
  if (destination.zone === "monster_zone" && (destination.attachment || destination.properlySummonedBy === "xyz_summon")) {
    if (destination.properlySummonedBy !== "xyz_summon" || !destination.attachment ||
        located.zone !== "extra_deck" || located.extraDeckPresentation !== "face_down" ||
        !isSameCardObject(destination.attachment.host, destinationCard) || destination.attachment.materials.length < 2)
      throw new Error("Invalid Xyz placement");
  }
  const sourcePlayer = players[located.playerId];
  let withoutSource = located.zone === "monster_zone"
    ? { ...players, [located.playerId]: withMonsterAt(sourcePlayer, located.zoneIndex, null) }
    : replaceZone(players, located.playerId, located.zone, removeFromZone(sourcePlayer, located.zone, located.zoneIndex));

  // Keep the attempted destination for the operation, but never insert a token
  // into an off-field zone, even between members of a simultaneous batch.
  if (located.card.token && destination.zone !== "monster_zone") {
    return { players: withoutSource, movement: {
      card: { instanceId: located.card.instanceId, definitionId: located.card.definitionId, ownerId: located.card.ownerId },
      fromObject: located,
      toObject: { ...destination, card: destinationCard, objectId: cardObjectIdOf(destinationCard) },
    } };
  }
  if (destination.zone === "banished" && destination.endPhaseReturn?.reservation) {
    const { playerId, reservation } = destination.endPhaseReturn;
    const controller = withoutSource[playerId];
    withoutSource = { ...withoutSource, [playerId]: { ...controller,
      reservedMonsterZones: [...controller.reservedMonsterZones ?? [], reservation.zoneIndex],
    } };
  }
  const receiver = withoutSource[destination.playerId];
  const withDestination = destination.zone === "monster_zone"
    ? { ...withoutSource, [destination.playerId]: withMonsterAt(receiver, destination.zoneIndex, {
        ...destinationCard,
        position: destination.position,
        ...(destination.attachment && { xyzMaterials: destination.attachment.materials }),
        ...(destination.specialSummoned && { specialSummoned: destination.specialSummoned }),
        ...(destination.specialSummonedFrom && { specialSummonedFrom: destination.specialSummonedFrom }),
        ...(destination.linkSummonedFrom && { linkSummonedFrom: destination.linkSummonedFrom }),
        ...(destination.normalSummonProvenance === undefined
          ? {}
          : { normalSummonProvenance: destination.normalSummonProvenance }),
      }) }
    : replaceZone(withoutSource, destination.playerId, destination.zone, insertIntoZone(receiver, destination, destinationCard));
  const afterError = monsterLayoutError(withDestination);
  if (afterError) throw new Error(afterError);
  const placed = locateCardObject(withDestination, {
    objectId: cardObjectIdOf(destinationCard),
    playerId: destination.playerId,
    zone: destination.zone,
    zoneIndex: destination.zoneIndex,
  });
  if (placed === undefined) throw new Error("Moved card object was not placed at its destination");
  return {
    players: withDestination,
    movement: {
      card: {
        instanceId: located.card.instanceId,
        definitionId: located.card.definitionId,
        ownerId: located.card.ownerId,
      },
      fromObject: located,
      toObject: placed,
      ...(reset ? { properSummonState: destination.zone === "hand"
        ? { before: "ritual_summon" as const, after: null, reason: "returned_to_hand" as const }
        : { before: located.card.properlySummonedBy!, after: null, reason: "returned_to_deck" as const } } : destinationCard.properlySummonedBy === undefined ? {} : {
        properSummonState: {
          before: located.card.properlySummonedBy ?? null,
          after: destinationCard.properlySummonedBy,
          reason: destination.zone === "monster_zone" && destination.properlySummonedBy !== undefined
            ? destination.properlySummonedBy : "carried_across_zone_change" as const,
        } as ProperSummonState,
      }),
    },
  };
}

function cardsInZone(
  players: Players,
  playerId: PlayerId,
  zone: CardZone,
): readonly { readonly card: CardInstance; readonly zoneIndex: number;
  readonly extraDeckPresentation?: "face_up" | "face_down";
  readonly banishedPresentation?: "face_up" | "face_down" }[] {
  const player = players[playerId];
  if (zone === "banished") {
    return player.banishedCards.map((entry, zoneIndex) => ({
      card: entry.card, zoneIndex, banishedPresentation: entry.presentation,
    }));
  }
  if (zone === "extra_deck") {
    return (player.extraDeck ?? []).map((entry, zoneIndex) => ({
      card: entry.card, zoneIndex, extraDeckPresentation: entry.presentation,
    }));
  }
  if (zone === "field_zone") {
    return player.fieldZone === undefined || player.fieldZone === null
      ? [] : [{ card: player.fieldZone, zoneIndex: 0 }];
  }
  const cards = zone === "monster_zone" ? monsterSlots(player) : player[zoneProperty(zone)];
  return cards.flatMap((card, zoneIndex) =>
    card === null ? [] : [{ card, zoneIndex }]
  );
}

function zoneProperty(zone: Exclude<CardZone, "monster_zone" | "banished" | "extra_deck" | "field_zone">) {
  if (zone === "spell_trap_zone") return "spellTrapZone" as const;
  return zone;
}

/** A reserved card is unavailable at its origin and has not entered the field.
 * Complete its single move from the reserved origin only after the response. */
export function reserveSummonCard(players: Players, id: PlayerId, index: number, zone: "hand" | "extra_deck" = "hand") {
  return replaceZone(players, id, zone, removeFromZone(players[id], zone, index));
}

export function withSummonOrigin(players: Players, id: PlayerId, card: CardInstance, index: number,
  zone: "hand" | "extra_deck" = "hand") {
  const zoneIndex = Math.min(index, zone === "hand" ? players[id].hand.length : players[id].extraDeck?.length ?? 0);
  const origin = insertIntoZone(players[id], zone === "hand" ? { playerId: id, zone, zoneIndex }
    : { playerId: id, zone, zoneIndex, presentation: "face_up" }, card);
  return { players: replaceZone(players, id, zone, origin), zoneIndex };
}

function removeFromZone(player: Players[PlayerId], zone: Exclude<CardZone, "monster_zone">, zoneIndex: number) {
  if (zone === "field_zone") {
    if (zoneIndex !== 0) throw new Error("Field Zone index must be zero");
    return null;
  }
  if (zone === "spell_trap_zone") {
    const property = zoneProperty(zone);
    const slots = [...player[property]];
    slots[zoneIndex] = null;
    return slots;
  }
  if (zone === "banished") return player.banishedCards.filter((_, index) => index !== zoneIndex);
  if (zone === "extra_deck") return (player.extraDeck ?? []).filter((_, index) => index !== zoneIndex);
  const property = zoneProperty(zone);
  return player[property].filter((_, index) => index !== zoneIndex);
}

function assertDestinationAvailable(
  players: Players,
  destination: CardObjectDestination,
): void {
  const player = players[destination.playerId];
  if (destination.zone === "monster_zone") {
    // The Link procedure has checked connectivity. Movement still enforces physical vacancy.
    const slot = extraMonsterSlot(destination.zoneIndex);
    if (slot && player.extraMonster && destination.properlySummonedBy === "link_summon" &&
        !extraMonsterOccupant(players, slot) && !extraZoneReserved(players[0], players[1], destination.zoneIndex)) return;
    if (!emptyMainMonsterIndices(player).includes(destination.zoneIndex) &&
        !availableExtraMonsterIndices(players, destination.playerId).includes(destination.zoneIndex))
      throw new Error("Card movement destination slot is unavailable");
    return;
  }
  if (destination.zone === "field_zone") {
    if (destination.zoneIndex !== 0 ||
        (player.fieldZone !== undefined && player.fieldZone !== null)) {
      throw new Error("Card movement destination slot is unavailable");
    }
    return;
  }
  if (destination.zone === "spell_trap_zone") {
    const slots = player[zoneProperty(destination.zone)];
    if (destination.zoneIndex < 0 || destination.zoneIndex >= slots.length ||
        slots[destination.zoneIndex] !== null) {
      throw new Error("Card movement destination slot is unavailable");
    }
    return;
  }
  const length = destination.zone === "extra_deck" ? (player.extraDeck ?? []).length
    : destination.zone === "banished" ? player.banishedCards.length : player[zoneProperty(destination.zone)].length;
  if (destination.zoneIndex < 0 || destination.zoneIndex > length) {
    throw new Error("Card movement destination index is invalid");
  }
}

function insertIntoZone(
  player: Players[PlayerId],
  destination: Exclude<CardObjectDestination, { zone: "monster_zone" }>,
  card: CardInstance,
) {
  if (destination.zone === "spell_trap_zone") {
    const slots = [...player.spellTrapZone];
    slots[destination.zoneIndex] = {
      ...card,
      presentation: destination.presentation ?? "face_up",
      ...(destination.pendulumZone && { pendulumZone: destination.pendulumZone }),
      ...(destination.setAtTurnNumber === undefined
        ? {}
        : { setAtTurnNumber: destination.setAtTurnNumber }),
    };
    return slots;
  }
  if (destination.zone === "field_zone") {
    return {
      ...card,
      presentation: destination.presentation ?? "face_up",
      ...(destination.setAtTurnNumber === undefined
        ? {}
        : { setAtTurnNumber: destination.setAtTurnNumber }),
    };
  }
  if (destination.zone === "extra_deck") {
    const entries = [...(player.extraDeck ?? [])];
    entries.splice(destination.zoneIndex, 0, { card, presentation: destination.presentation });
    return entries;
  }
  if (destination.zone === "banished") {
    const entries = [...player.banishedCards];
    entries.splice(destination.zoneIndex, 0, {
      card,
      presentation: destination.presentation,
      banishReason: destination.banishReason,
      ...(destination.endPhaseReturn && { endPhaseReturn: destination.endPhaseReturn }),
    });
    return entries;
  }
  const property = zoneProperty(destination.zone);
  const cards = [...player[property]];
  cards.splice(destination.zoneIndex, 0, card);
  return cards;
}

function replaceZone(
  players: Players,
  playerId: PlayerId,
  zone: Exclude<CardZone, "monster_zone">,
  value: unknown,
): Players {
  const player = players[playerId];
  const property = zone === "banished" ? "banishedCards"
    : zone === "extra_deck" ? "extraDeck"
    : zone === "field_zone" ? "fieldZone" : zoneProperty(zone);
  return {
    ...players,
    [playerId]: { ...player, [property]: value },
  };
}
