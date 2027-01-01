import type { CardDefinition } from "./card.js";
import { isSameCardObject, type CardObjectId } from "./card-object.js";
import type { BattlePosition, CardInstance, ExtraMonsterSlot, MonsterInstance, PlayerId, Players, PlayerState } from "./state.js";

type Field<T> = {
  readonly reservedMonsterZones?: readonly number[] | undefined;
  readonly monsterZone: readonly (T | null)[];
  readonly extraMonster?: { readonly slot: ExtraMonsterSlot; readonly monster: T; readonly other?: T | undefined } | undefined;
};

export function extraMonsterIndex(slot: ExtraMonsterSlot): 5 | 6 {
  return slot === "A" ? 5 : 6;
}

export function extraMonsterSlot(index: number): ExtraMonsterSlot | undefined {
  return index === 5 ? "A" : index === 6 ? "B" : undefined;
}

export function isMonsterZoneIndex(mainSlots: number, index: number): boolean {
  return Number.isInteger(index) && index >= 0 &&
    (index < mainSlots || mainSlots === 5 && extraMonsterSlot(index) !== undefined);
}

export function extraMonsterSlotsFor(viewer: PlayerId): readonly ExtraMonsterSlot[] {
  return viewer === 0 ? ["A", "B"] : ["B", "A"];
}

export function mainMonsterSlotCount(player: Field<unknown>): number {
  return player.monsterZone.length;
}

/** Addresses for the controller's monsters only. Null is not proof of a legal landing. */
export function monsterSlots<T>(player: Field<T>): readonly (T | null)[] {
  return player.monsterZone.length === 5
    ? [...player.monsterZone, extraAt(player, "A"), extraAt(player, "B")]
    : player.monsterZone;
}

function extraAt<T>(player: Pick<Field<T>, "extraMonster">, slot: ExtraMonsterSlot): T | null {
  const extra = player.extraMonster;
  return extra?.slot === slot ? extra.monster : extra?.other ?? null;
}

export function monsterAt<T>(player: Field<T>, index: number): T | null | undefined {
  const slot = extraMonsterSlot(index);
  if (slot && player.monsterZone.length === 5)
    return extraAt(player, slot);
  return player.monsterZone[index];
}

/** Look up the same field object even if its controller or slot changed. */
export function locateMonsterObject(players: Readonly<Record<PlayerId, MonsterField>>, object: CardObjectId) {
  for (const playerId of [0, 1] as const) {
    for (const [zoneIndex, monster] of monsterSlots(players[playerId]).entries())
      if (monster && isSameCardObject(monster, object)) return { playerId, zoneIndex, monster };
  }
  return undefined;
}

export function extraMonsterOccupant(players: Players, slot: ExtraMonsterSlot) {
  for (const playerId of [0, 1] as const) {
    const monster = extraAt(players[playerId], slot);
    if (monster) return { playerId, monster };
  }
  return undefined;
}

export function emptyMainMonsterIndices(player: Field<CardObjectId>, released: readonly CardObjectId[] = []): number[] {
  return player.monsterZone.flatMap((card, index) => !player.reservedMonsterZones?.includes(index) &&
    (card === null || released.some(object => isSameCardObject(object, card))) ? [index] : []);
}

export type MonsterField = Field<MonsterInstance>;
export type OpposingField = Pick<MonsterField, "extraMonster" | "reservedMonsterZones">;

export function extraZoneReserved(player: OpposingField, opponent: OpposingField, index: number) {
  return player.reservedMonsterZones?.includes(index) || opponent.reservedMonsterZones?.includes(index) || false;
}

function extraSlotsAfterRelease(player: MonsterField, opponent: OpposingField, released: readonly CardObjectId[]) {
  const remains = (field: OpposingField, slot: ExtraMonsterSlot) => {
    const monster = extraAt(field, slot);
    return monster && !released.some(id => isSameCardObject(id, monster));
  };
  const slots = extraMonsterSlotsFor(0);
  if (player.monsterZone.length !== 5 || slots.some(slot => remains(player, slot))) return [];
  return slots.filter(slot => !remains(opponent, slot) &&
    !extraZoneReserved(player, opponent, extraMonsterIndex(slot))).map(extraMonsterIndex);
}

/** Pure preview. Selected versions on either side can vacate shared Extra Monster Zones. */
export function extraDeckSummonIndices(player: MonsterField, opponent: OpposingField,
  presentation: "face_down" | "face_up", released: readonly CardObjectId[] = []): number[] {
  const main = presentation === "face_down" ? emptyMainMonsterIndices(player, released) : [];
  return [...main, ...extraSlotsAfterRelease(player, opponent, released)];
}

type LinkZone = { playerId: PlayerId; zoneIndex: number } | { slot: ExtraMonsterSlot };
export interface LinkEndpoint {
  source: MonsterInstance;
  zone: LinkZone;
  target: MonsterInstance | null;
}

const arrowSteps = {
  up_left: [-1, 1], up: [0, 1], up_right: [1, 1],
  left: [-1, 0], right: [1, 0],
  down_left: [-1, -1], down: [0, -1], down_right: [1, -1],
} as const;

/** From the controller's seat the rows are own (0), shared (1), opposing (2).
 * Markers belong to the monster itself, independently of effect negation. */
export function linkEndpoints(players: Players, cards: ReadonlyMap<number, CardDefinition>): LinkEndpoint[] {
  const endpoints: LinkEndpoint[] = [];
  for (const playerId of [0, 1] as const) {
    const player = players[playerId];
    const shared = extraMonsterSlotsFor(playerId);
    for (const [index, source] of monsterSlots(player).entries()) {
      if (!source || source.position === "face_down_defense") continue;
      const card = cards.get(source.definitionId);
      if (card?.cardType !== "monster" || !card.linkArrows) continue;
      const slot = extraMonsterSlot(index);
      const column = slot ? 1 + 2 * shared.indexOf(slot) : index;
      for (const arrow of card.linkArrows) {
        const [dx, dy] = arrowSteps[arrow];
        const x = column + dx, row = (slot ? 1 : 0) + dy;
        if (row === 1) {
          if (player.monsterZone.length !== 5 || (x !== 1 && x !== 3)) continue;
          const destination = shared[x === 1 ? 0 : 1]!;
          endpoints.push({ source, zone: { slot: destination },
            target: extraMonsterOccupant(players, destination)?.monster ?? null });
        } else if (row === 0 || row === 2) {
          const receiver = row === 0 ? playerId : playerId === 0 ? 1 : 0;
          const zoneIndex = row === 0 ? x : 4 - x;
          const target = players[receiver].monsterZone[zoneIndex];
          if (target !== undefined) endpoints.push({ source, zone: { playerId: receiver, zoneIndex }, target });
        }
      }
    }
  }
  return endpoints;
}

export function monsterLinks(endpoints: readonly LinkEndpoint[], monster: CardObjectId) {
  const incoming = endpoints.filter(e => e.target && isSameCardObject(e.target, monster)).map(e => e.source);
  const outgoing = endpoints.flatMap(e => e.target && isSameCardObject(e.source, monster) ? [e.target] : []);
  const mutual = incoming.filter(source => outgoing.some(target => isSameCardObject(source, target)));
  return { linked: incoming.length > 0 || outgoing.length > 0, incoming, outgoing, mutual };
}

/** The entire mutual-link component counts, including branches on either field. */
export function extraLinkMembers(players: Players, cards: ReadonlyMap<number, CardDefinition>): MonsterInstance[] {
  const left = extraMonsterOccupant(players, "A"), right = extraMonsterOccupant(players, "B");
  if (!left || !right) return [];
  const endpoints = linkEndpoints(players, cards);
  const members = new Set([left.monster]);
  for (const monster of members) {
    for (const neighbor of monsterLinks(endpoints, monster).mutual) members.add(neighbor);
  }
  return members.has(right.monster) ? [...members] : [];
}

export function linkedExtraDeckIndices(players: Players, playerId: PlayerId, cards: ReadonlyMap<number, CardDefinition>,
  link?: { card: CardInstance; released?: readonly CardObjectId[] }) {
  let player = players[playerId];
  if (link?.released?.length) {
    for (const [index, monster] of monsterSlots(player).entries()) {
      if (monster && link.released.some(id => isSameCardObject(id, monster))) player = withMonsterAt(player, index, null);
    }
    players = { ...players, [playerId]: player };
  }
  const linked = new Set<number>();
  for (const { zone } of linkEndpoints(players, cards))
    if ("playerId" in zone && zone.playerId === playerId) linked.add(zone.zoneIndex);
  const extra = availableExtraMonsterIndices(players, playerId);
  // Only a Link Summon can open a second slot, based on the post-payment field.
  if (link && player.extraMonster) {
    const slot = player.extraMonster.slot === "A" ? "B" : "A";
    if (!extraMonsterOccupant(players, slot) && !extraZoneReserved(players[0], players[1], extraMonsterIndex(slot))) {
      const index = extraMonsterIndex(slot);
      const placed = withMonsterAt(player, index, { ...link.card, position: "attack" });
      if (extraLinkMembers({ ...players, [playerId]: placed }, cards).length) extra.push(index);
    }
  }
  return [...emptyMainMonsterIndices(player).filter(index => linked.has(index)), ...extra];
}

export function availableExtraMonsterIndices(players: Players, playerId: PlayerId): number[] {
  return extraSlotsAfterRelease(players[playerId], players[playerId === 0 ? 1 : 0], []);
}

/** Write primitive for movement and within-slot position changes. */
export function withMonsterAt(player: PlayerState, index: number, monster: MonsterInstance | null): PlayerState {
  const slot = extraMonsterSlot(index);
  if (slot && player.monsterZone.length === 5) {
    const opposite = slot === "A" ? "B" : "A";
    const other = extraAt(player, opposite);
    const { extraMonster: _, ...rest } = player;
    if (!monster) return other ? { ...rest, extraMonster: { slot: opposite, monster: other } } : rest;
    if (!other) return { ...rest, extraMonster: { slot, monster } };
    return { ...rest, extraMonster: slot === "A" ? { slot, monster, other } : { slot: "A", monster: other, other: monster } };
  }
  if (!Number.isInteger(index) || index < 0 || index >= player.monsterZone.length)
    throw new Error("Invalid monster zone index");
  const monsterZone = player.monsterZone.slice();
  monsterZone[index] = monster;
  return { ...player, monsterZone };
}

export function withMonsterPosition(player: PlayerState, index: number, object: CardObjectId, position: BattlePosition,
  fieldStatSource = false): PlayerState {
  let card = monsterAt(player, index);
  if (!card || !isSameCardObject(card, object)) throw new Error("Missing monster at expected address");
  if (position === "face_down_defense" && card.geminiSummoned) {
    const { geminiSummoned, ...reset } = card;
    card = reset;
  }
  // Turning face down ends the applied prohibitions, not the scheduled return.
  if (position === "face_down_defense" && card.temporaryControl?.restrictions) {
    const { restrictions, ...term } = card.temporaryControl;
    card = { ...card, temporaryControl: term };
  }
  if (position === "face_down_defense") {
    const {
      turnAttribute: _attribute, levelGain: _gain, counterLevelChanges: _levels, turnLevelGain: _temporary, acquiredDefinitionId: _acquired, banishOnLeave: _redirect,
      summonProtection: _guard, deckSummonSources: _sources, cannotAttack: _ban, attackingAtkThisTurn: _atk, directAttackThisTurn: _direct,
      otherEffectImmunity: _other, spellTrapImmunity: _immunity, attackLimitThisTurn: _limit, doubleAttackThisTurn: _double,
      destructionProtectionThisTurn: _protection, battleProtectionUsedThisTurn: _used,
      endPhaseDestruction: _due, endPhaseBatch: _batch, endPhaseTargetDestructions: _original, endPhaseDamagePlayer: _damage,
      targetNegation: _negation, statModifiers: _ended, statEquipment: _equipment, counters: _cleared, counterGuards: _guards,
      ...retained
    } = card;
    return withMonsterAt(player, index, { ...retained, position,
      ...(fieldStatSource && { fieldStatCycle: (card.fieldStatCycle ?? 0) + 1 }) });
  }
  return withMonsterAt(player, index, { ...card, position });
}

export function currentCards(players: Players): readonly CardInstance[] {
  return ([0, 1] as const).flatMap(id => {
    const p = players[id];
    return [...p.deck, ...p.hand, ...p.graveyard, ...monsterSlots(p).flatMap(c => c ? [c, ...(c.xyzMaterials ?? [])] : []),
      ...p.spellTrapZone.filter(c => c !== null), ...(p.fieldZone ? [p.fieldZone] : []),
      ...p.banishedCards.map(c => c.card), ...(p.extraDeck ?? []).map(c => c.card)];
  });
}

export function monsterLayoutError(players: Players): string | undefined {
  if (extraMonsterSlotsFor(0).some(slot => extraAt(players[0], slot) && extraAt(players[1], slot)))
    return "Shared monster slot occupied twice";
  for (const id of [0, 1] as const) {
    const p = players[id];
    if (p.id !== id || p.monsterZone.length > 5 ||
        (p.extraMonster && (p.monsterZone.length !== 5 || !["A", "B"].includes(p.extraMonster.slot))))
      return "Invalid monster field layout";
    for (const host of monsterSlots(p)) {
      if (host?.xyzMaterials && (host.properlySummonedBy !== "xyz_summon" || !host.xyzMaterials.length ||
          host.xyzMaterials.some(m => "xyzMaterials" in m || "position" in m)))
        return "Invalid Xyz material layout";
    }
  }
  const ids = new Set<string>();
  for (const card of currentCards(players)) {
    if (ids.has(card.instanceId)) return "Duplicate card instance";
    ids.add(card.instanceId);
  }
  return undefined;
}
