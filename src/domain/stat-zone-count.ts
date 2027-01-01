import { columnNegation } from "./column-negation.js";
import { originalNameNegation, sharesOriginalName } from "./original-name.js";
import { suppressedTraps } from "./trap-suppression.js";
import { currentGraveyardName } from "./graveyard-name.js";
import { counterNegations } from "./counter-negation.js";
import { counterCount, type CounterHost } from "./card-counters.js";
import type { CardDefinition, MonsterCardDefinition } from "./card.js";
import { monsterSlots, type MonsterField } from "./monster-zones.js";
import { fieldRaceChange, type MonsterRace } from "./monster-race.js";
import { isSameCardObject, type CardObjectId, type ZoneVersion } from "./card-object.js";
import type { MonsterInstance, BattlePosition, CardInstance, PlayerId, PlayerState } from "./state.js";

export type StatZonePlayer = MonsterField & Pick<PlayerState, "lifePoints" | "hand" | "graveyard" | "banishedCards" |
  "spellTrapZone" | "fieldZone" | "columnNegationsThisTurn" | "originalNameNegationsThisTurn">;
export type StatZonePlayers = Readonly<Record<PlayerId, StatZonePlayer>>;
export type StatZoneCard = CounterHost & {
  playerId: PlayerId;
  zone: "graveyard" | "field" | "banished";
  definitionId: number | undefined;
  graveyardCard?: CardInstance;
  spellTrapVersion?: ZoneVersion;
  established?: boolean;
  columnNegated?: boolean;
  nameNegated?: boolean;
  trapSuppressionOrder?: number | undefined;
  equipped?: boolean;
  frozenStats?: { atk: number; def?: number | undefined };
  monster?: CounterHost & { deckSummonSources?: readonly CardObjectId[] | undefined;
    attackingAtkThisTurn?: MonsterInstance["attackingAtkThisTurn"];
    spellTrapImmunity?: CardObjectId | undefined; otherEffectImmunity?: true | undefined;
    levelGain?: number | undefined; currentNameId?: number | undefined;
    acquiredDefinitionId?: number | undefined; negated?: boolean; geminiSummoned?: boolean | undefined; position?: BattlePosition; ownerId: PlayerId; zoneIndex: number; zoneVersion: ZoneVersion; cycle: number; equips: number; materials: number };
};

/** Hidden cards contribute only to unfiltered zone counts. */
export function* statZoneCards(players: StatZonePlayers, cards: Catalog, monstersOnly = false): Generator<[string, StatZoneCard]> {
  const equipment = new Map<string, CardObjectId>();
  if (!monstersOnly) for (const side of [players[0], players[1]]) for (const host of monsterSlots(side)) {
    if (host && host.position !== "face_down_defense")
      for (const ref of host.statEquipment ?? []) equipment.set(ref.source.instanceId, ref.source);
  }
  for (const playerId of [0, 1] as const) {
    const player = players[playerId];
    if (!monstersOnly) for (const card of player.graveyard)
      yield [card.instanceId, { playerId, zone: "graveyard", definitionId: card.definitionId, graveyardCard: card }];
    if (!monstersOnly) for (const { card, presentation } of player.banishedCards)
      yield [card.instanceId, { playerId, zone: "banished",
        definitionId: presentation === "face_up" ? card.definitionId : undefined }];
    for (const [zoneIndex, card] of monsterSlots(player).entries()) if (card)
      yield [card.instanceId, { playerId, zone: "field",
        ...(originalNameNegation(cards, players, card.definitionId) && { nameNegated: true }),
        monster: { attackingAtkThisTurn: card.attackingAtkThisTurn, deckSummonSources: card.deckSummonSources, spellTrapImmunity: card.spellTrapImmunity,
          otherEffectImmunity: card.otherEffectImmunity, position: card.position, levelGain: card.levelGain, currentNameId: card.currentNameId,
          acquiredDefinitionId: card.acquiredDefinitionId, negated: !!card.targetNegation, geminiSummoned: card.geminiSummoned, ownerId: card.ownerId, zoneIndex, zoneVersion: card.zoneVersion, cycle: card.fieldStatCycle ?? 0, counters: card.counters,
          equips: card.statEquipment?.length ?? 0, materials: card.xyzMaterials?.length ?? 0 },
        definitionId: card.position === "face_down_defense" ? undefined : card.definitionId }];
    if (!monstersOnly) for (const [slot, card] of [...player.spellTrapZone, player.fieldZone].entries()) if (card)
      yield [card.instanceId, { playerId, zone: "field",
        ...(originalNameNegation(cards, players, card.definitionId) && { nameNegated: true }),
        spellTrapVersion: card.zoneVersion, counters: card.counters,
        equipped: equipment.has(card.instanceId) && isSameCardObject(equipment.get(card.instanceId)!, card),
        trapSuppressionOrder: card.trapSuppressionOrder,
        established: card.continuousCardActivation === "resolved",
        ...(columnNegation(players, playerId, slot, card) && { columnNegated: true }),
        definitionId: card.presentation === "face_down" ? undefined : card.definitionId }];
  }
}

export function statZoneCount(cards: ReadonlyMap<number, CardDefinition>, controller: PlayerId, sourceId: number, sourceInstanceId: string,
  rule: NonNullable<MonsterCardDefinition["fieldStatPerMatchingCard"]>["count"], members: Iterable<[string, StatZoneCard]>) {
  let total = 0;
  let commonPosition: BattlePosition | undefined;
  for (const [instanceId, member] of members) {
    if (rule.excludeSource && instanceId === sourceInstanceId) continue;
    if (member.zone !== rule.zone || (rule.scope !== "both" && (controller === member.playerId) !== (rule.scope === "self")))
      continue;
    // A monster used as equipment is no longer a monster on the field.
    if (rule.zone === "field" && rule.cardType === "monster" && !member.monster) continue;
    if (rule.sameName && member.definitionId !== sourceId) continue;
    if (rule.excludeSameName && (member.definitionId === undefined || member.definitionId === sourceId)) continue;
    if (rule.fieldId || rule.cardType || rule.race || rule.attribute) {
      if (member.definitionId === undefined) continue;
      const definition = cards.get(member.definitionId);
      if (!definition || rule.cardType && definition.cardType !== rule.cardType) continue;
      if (rule.fieldId && !definition.cardFields?.includes(rule.fieldId)) continue;
      if (rule.race && (definition.cardType !== "monster" || definition.race !== rule.race)) continue;
      if (rule.attribute && (definition.cardType !== "monster" || definition.attribute !== rule.attribute)) continue;
    }
    if (!total) commonPosition = member.monster?.position;
    else if (commonPosition !== member.monster?.position) commonPosition = undefined;
    total++;
  }
  return { total, commonPosition };
}

/** Count instances, even when several copies share the same name identity. */
export function namedGraveyardCount(cards: Catalog, controller: PlayerId, ids: readonly number[], members: Iterable<StatZoneCard>) {
  let count = 0;
  for (const member of members) {
    if (member.zone === "graveyard" && member.playerId === controller &&
        member.definitionId !== undefined && ids.includes(currentGraveyardName(cards, member.graveyardCard ?? { definitionId: member.definitionId }))) count++;
  }
  return count;
}

type Catalog = ReadonlyMap<number, CardDefinition>;
export function providesFieldStats(card: CardDefinition) {
  return "swapOriginalStats" in card && !!card.swapOriginalStats ||
    "raceAtkDuringCalculation" in card && !!card.raceAtkDuringCalculation ||
    "atkAgainstStrongerTarget" in card && !!card.atkAgainstStrongerTarget ||
    "fieldStatByRace" in card && !!card.fieldStatByRace ||
    "fieldStatPerHandCard" in card && !!card.fieldStatPerHandCard ||
    "fieldStatPerMatchingCard" in card && !!card.fieldStatPerMatchingCard ||
    "fieldStatPerCounter" in card && !!card.fieldStatPerCounter ||
    card.cardType === "monster" && !!(card.halveOtherMonsterStats || card.fieldStatPerEquip || card.fieldStatPerXyzMaterial);
}

const dependencies = new WeakMap<Catalog, { protection: boolean; count: boolean; field: boolean; fieldCount: boolean; counterSuppression: boolean; negationKinds: Set<string>; suppression: boolean; activation: boolean; lifePoints: boolean }>();

export function statZoneDependencies(cards: Catalog) {
  let used = dependencies.get(cards);
  if (!used) {
    used = { protection: false, count: false, field: false, fieldCount: false, counterSuppression: false, negationKinds: new Set(), suppression: false, activation: false, lifePoints: false };
    for (const card of cards.values()) {
      used.suppression ||= !!card.effects?.some(e => "influence" in e && (e.influence.type === "negate_monster_stat_effects" || e.influence.type === "negate_deck_summoned_monster_effects"));
      for (const effect of card.effects ?? []) {
        used.count ||= "resolution" in effect && effect.resolution.some(segment =>
          segment.actions.some(action => action.actionType === "banish_declared_name_and_negate"));
        if ("influence" in effect && effect.influence.type === "negate_monster_effects_with_counter")
          used.negationKinds.add(effect.influence.counterType);
      }
      used.protection ||= !!card.effects?.some(e => "influence" in e && e.influence.type === "protect_field_monsters");
      const contributes = providesFieldStats(card);
      used.field ||= contributes;
      if (card.cardType !== "monster") {
        used.fieldCount ||= contributes;
        continue;
      }
      used.count ||= !!card.effects?.some(effect => "resolution" in effect &&
        effect.resolution.some(segment => segment.actions.some(action => action.actionType === "grant_attacking_atk")));
      used.activation ||= !!card.statPerOpponentActivation;
      used.lifePoints ||= !!card.atkByLifePointDifference;
      // Even a host-only count needs its battle destruction boundary during replay.
      used.count ||= !!(card.statsAboveHighestOtherNameAtk || card.statPerMatchingCard || card.originalPerGraveyardCard || card.statPerHandCard ||
        card.atkPerEquip || card.defPerEquip || card.atkPerCounter || card.statPerCounter || card.doubleAtkAgainstAttribute || card.atkWhileAttackingDefense);
      used.fieldCount ||= !!card.fieldStatPerMatchingCard || !!card.fieldStatByRace;
    }
    used.counterSuppression = used.negationKinds.size > 0;
    used.suppression ||= used.counterSuppression;
    dependencies.set(cards, used);
  }
  return used;
}

export function suppressesStatsOf(source: CardDefinition | undefined) {
  if (!source?.effects) return;
  const races = new Set<string>();
  for (const effect of source.effects) {
    if (!("influence" in effect) || effect.influence.type !== "negate_monster_stat_effects") continue;
    if (!effect.influence.race) return (host: CardDefinition | undefined) => host?.cardType === "monster";
    races.add(effect.influence.race);
  }
  if (races.size) return (host: CardDefinition | undefined) => host?.cardType === "monster" && races.has(host.race);
}

function activeSpellTrap(member: StatZoneCard, definition: CardDefinition | undefined) {
  if ((member.columnNegated || member.nameNegated) && definition?.cardType !== "monster" && definition?.negationProtection?.scope !== "card") return false;
  return definition?.cardType === "spell" && definition.spellType === "equip" ? member.equipped : member.established;
}

export function deckSummonStatsNegated(cards: Catalog, members: ReadonlyMap<string, StatZoneCard> | undefined,
  id: string, immunity?: CardObjectId) {
  const host = members?.get(id)?.monster;
  if (!members || !host?.deckSummonSources || host.otherEffectImmunity) return false;
  return host.deckSummonSources.some(ref => {
    if (immunity && !isSameCardObject(immunity, ref)) return false;
    const member = members.get(ref.instanceId);
    if (member?.spellTrapVersion !== ref.zoneVersion || member.definitionId === undefined) return false;
    const definition = cards.get(member.definitionId);
    return activeSpellTrap(member, definition) && definition?.effects?.some(e =>
      "influence" in e && e.influence.type === "negate_deck_summoned_monster_effects") &&
      !suppressedTraps(cards, members)(ref.instanceId, definition) && raceGroupInfluences(cards, members).active(definition);
  });
}

export function suppressedStatSources(cards: Catalog, members: ReadonlyMap<string, StatZoneCard> | undefined,
  stockAt?: (card: CardObjectId) => CounterHost["counters"]) {
  if (!members || !statZoneDependencies(cards).suppression) return;
  const effects: ((host: MonsterCardDefinition) => boolean)[] = [];
  const negation = counterNegations(cards, members, stockAt);
  const suppressedTrap = suppressedTraps(cards, members);
  for (const [instanceId, member] of members) {
    if (member.definitionId === undefined || member.frozenStats) continue;
    const source = cards.get(member.definitionId);
    if (member.monster) {
      if (member.nameNegated) continue;
      const stock = stockAt ? { counters: stockAt({ instanceId, zoneVersion: member.monster.zoneVersion }) } : member.monster;
      if (negation(member.definitionId, stock)) continue;
    } else if (!activeSpellTrap(member, source) || suppressedTrap(instanceId, source)) continue;
    const suppresses = suppressesStatsOf(source);
    if (suppresses) effects.push(suppresses);
  }
  return (source: MonsterCardDefinition, host: CounterHost = {}) => effects.some(matches => matches(source)) ||
    !!negation(source.id, host);
}

// Use the occurrences at this stat boundary, including when replaying a battle
// after the race-changing card has left the field.
function raceGroupInfluences(cards: Catalog, members: ReadonlyMap<string, StatZoneCard>,
  stockAt?: (card: CardObjectId) => CounterHost["counters"]) {
  const suppressedTrap = suppressedTraps(cards, members);
  let suppressSpells = false;
  let suppressMonsters = false;
  const changes: { definition: CardDefinition; race: MonsterRace }[] = [];
  for (const [instanceId, member] of members) {
    if (member.zone !== "field" || member.definitionId === undefined || member.frozenStats) continue;
    const definition = cards.get(member.definitionId);
    if (!definition?.effects?.length) continue;
    if (definition.cardType === "monster") {
      if (!member.monster || member.nameNegated) continue;
      const stock = stockAt ? { counters: stockAt({ instanceId, zoneVersion: member.monster.zoneVersion }) } : member.monster;
      if (stock.counters && counterNegations(cards, members, stockAt)(definition.id, stock)) continue;
    } else if (!activeSpellTrap(member, definition) || suppressedTrap(instanceId, definition)) continue;
    for (const effect of definition.effects) {
      if (!("influence" in effect)) continue;
      if (effect.influence.type === "negate_continuous_spell_influences") suppressSpells = true;
      if (effect.influence.type === "negate_field_monster_influences") suppressMonsters = true;
    }
    const race = fieldRaceChange(definition);
    if (race) changes.push({ definition, race });
  }
  const active = (source: CardDefinition) => !(suppressMonsters && source.cardType === "monster" ||
    suppressSpells && source.cardType === "spell" && source.spellType === "continuous");
  return { active, race: changes.find(change => active(change.definition))?.race };
}

/** Read the same field scope for damage calculation, resolving effects and continuous stats. */
export function fieldProtection(cards: Catalog, members: ReadonlyMap<string, StatZoneCard> | undefined,
  hostId: string, against: "battle_destruction" | "spell_trap_effects",
  stockAt?: (card: CardObjectId) => CounterHost["counters"]) {
  if (!members || !statZoneDependencies(cards).protection) return false;
  const host = members.get(hostId);
  const target = host?.monster;
  const definition = host?.definitionId && cards.get(host.definitionId);
  if (!target || !definition || definition.cardType !== "monster") return false;
  const influences = raceGroupInfluences(cards, members, stockAt);
  const negated = counterNegations(cards, members, stockAt);
  const active = (id: string, card: NonNullable<StatZoneCard["monster"]>, def: CardDefinition) =>
    !card.negated && !members.get(id)?.nameNegated && influences.active(def) && !negated(def.id, stockAt ?
      { counters: stockAt({ instanceId: id, zoneVersion: card.zoneVersion }) } : card);
  const applies = active(hostId, target, definition);
  const race = influences.race ?? (applies && target.geminiSummoned && definition.raceAfterGeminiSummon || definition.race);
  let name = target.currentNameId ?? definition.id;
  if (applies) for (const e of definition.effects ?? [])
    if ("influence" in e && e.influence.type === "change_self_name" &&
        (!e.influence.afterGeminiSummon || target.geminiSummoned)) name = e.influence.cardId;
  const current = cards.get(target.acquiredDefinitionId ?? name) ?? definition;
  for (const [id, { monster, definitionId, frozenStats }] of members) {
    if (!monster || !definitionId || frozenStats) continue;
    const source = cards.get(definitionId);
    if (!source || !active(id, monster, source)) continue;
    for (const sourceId of [definitionId, monster.acquiredDefinitionId]) {
      if (!sourceId) continue;
      for (const effect of cards.get(sourceId)?.effects ?? []) {
        if (!("influence" in effect) || effect.influence.type !== "protect_field_monsters") continue;
        const rule = effect.influence;
        if (!rule.against.includes(against) || rule.race && rule.race !== race) continue;
        if (rule.maximumLevel !== undefined && (definition.level === undefined ||
            definition.monsterTraits.includes("link") || definition.monsterTraits.includes("xyz") ||
            definition.level + (target.levelGain ?? 0) > rule.maximumLevel)) continue;
        const excluded = rule.excludeName && cards.get(rule.excludeName);
        if (!excluded || !sharesOriginalName(current, excluded)) return true;
      }
    }
  }
  return false;
}

/** Match each face-up source independently, including sources with zero counts. */
export function fieldStatSources(cards: Catalog, host: MonsterCardDefinition, hostId: string, sizes: readonly [number, number],
  members: ReadonlyMap<string, StatZoneCard>, stockAt?: (card: CardObjectId) => CounterHost["counters"],
  suppressed?: ((source: MonsterCardDefinition, host: CounterHost) => boolean) | undefined, duringCalculation = false,
  spellTrapImmunity?: CardObjectId, trapImmune?: (source: CardDefinition) => boolean) {
  const matches = (rule: NonNullable<MonsterCardDefinition["fieldStatPerHandCard"]>) =>
    (!rule.race || rule.race === host.race) && (!rule.attribute || rule.attribute === host.attribute);
  const sources = [];
  const suppressedTrap = suppressedTraps(cards, members);
  let swap = false;
  let finalHalves = 0;
  let calculationAtk = 0n;
  let strongerTargetAtk = 0n;
  let influences: ReturnType<typeof raceGroupInfluences> | undefined;
  for (const [instanceId, member] of members) {
    const zoneVersion = member.monster?.zoneVersion ?? member.spellTrapVersion;
    if (zoneVersion === undefined || member.definitionId === undefined) continue;
    const definition = cards.get(member.definitionId);
    if (!definition || !providesFieldStats(definition)) continue;
    const source = { card: { instanceId, zoneVersion }, cycle: member.monster?.cycle ?? 0 };
    const stock = stockAt ? { counters: stockAt(source.card) } : member.monster ?? member;
    if (definition.cardType === "monster") {
      if (!member.monster || member.nameNegated || member.frozenStats || suppressed?.(definition, stock) ||
          deckSummonStatsNegated(cards, members, instanceId, member.monster.spellTrapImmunity)) continue;
      if (definition.halveOtherMonsterStats && instanceId !== hostId) finalHalves++;
    } else if (!activeSpellTrap(member, definition) || suppressedTrap(instanceId, definition) || trapImmune?.(definition) ||
        spellTrapImmunity && !isSameCardObject(spellTrapImmunity, source.card)) continue;
    swap ||= "swapOriginalStats" in definition && !!definition.swapOriginalStats;
    if (duringCalculation && "raceAtkDuringCalculation" in definition && definition.raceAtkDuringCalculation?.race === host.race)
      calculationAtk += BigInt(definition.raceAtkDuringCalculation.amount);
    if (duringCalculation && "atkAgainstStrongerTarget" in definition && definition.atkAgainstStrongerTarget &&
        host.cardFields?.includes(definition.atkAgainstStrongerTarget.fieldId))
      strongerTargetAtk += BigInt(definition.atkAgainstStrongerTarget.amount);
    const group = "fieldStatByRace" in definition && definition.fieldStatByRace;
    if (group) {
      influences ??= raceGroupInfluences(cards, members, stockAt);
      if (influences.active(definition)) sources.push({ source,
        rule: group.races.includes(influences.race ?? host.race) ? group.matching : group.other, count: 1 });
    }
    const hand = "fieldStatPerHandCard" in definition && definition.fieldStatPerHandCard;
    if (hand && matches(hand)) sources.push({ source, rule: hand, count: sizes[member.playerId] });
    const zone = "fieldStatPerMatchingCard" in definition && definition.fieldStatPerMatchingCard;
    if (zone && matches(zone)) sources.push({ source, rule: zone,
      count: statZoneCount(cards, member.playerId, definition.id, instanceId, zone.count, members).total });
    const material = definition.cardType === "monster" && definition.fieldStatPerXyzMaterial;
    if (material && member.monster && member.playerId === members.get(hostId)?.playerId && matches(material))
      sources.push({ source, rule: material, count: member.monster.materials });
    const equip = definition.cardType === "monster" && definition.fieldStatPerEquip;
    if (equip && member.monster && matches(equip)) sources.push({ source, rule: equip, count: member.monster.equips });
    const counter = "fieldStatPerCounter" in definition && definition.fieldStatPerCounter;
    if (counter && matches(counter)) {
      sources.push({ source, rule: counter, count: counterCount(stock, counter.counterType) });
    }
  }
  // A replay's map iteration order can differ from the physical slot order.
  sources.sort((a, b) => a.source === b.source ? 0 : a.source.card.instanceId < b.source.card.instanceId ? -1 : 1);
  return { sources, swap, finalHalves, calculationAtk, strongerTargetAtk };
}
