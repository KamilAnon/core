import type { CardDefinition } from "../domain/card.js";
import type { GameState } from "../domain/state.js";
import { statZoneCards, statZoneDependencies, type StatZoneCard } from "../domain/stat-zone-count.js";
import type { DomainEvent } from "../domain/timeline.js";

type Catalog = ReadonlyMap<number, CardDefinition>;
/** A scene can begin with cards already in any counted zone. */
export function statZoneSnapshot(cards: Catalog, state?: GameState) {
  const used = statZoneDependencies(cards);
  return used.protection || used.activation || used.count || used.field || used.suppression || used.lifePoints ? new Map(state && statZoneCards(state.players, cards)) : undefined;
}

/** During the opening pass only the first change of each instance can tell
 * us where it began. During replay use each change's outgoing location. */
export function trackStatZone(members: Map<string, StatZoneCard> | undefined, event: DomainEvent, opening?: Set<string>) {
  if (!members) return;
  const { type } = event;
  if (!opening && type === "attacking_atk") {
    const member = members.get(event.card.instanceId);
    if (member?.monster) member.monster.attackingAtkThisTurn = event.change === "applied" ? event.delta : undefined;
    return;
  }
  if (!opening && type === "other_effect_immunity") {
    const member = members.get(event.card.instanceId);
    if (member?.monster) members.set(event.card.instanceId, { ...member,
      monster: { ...member.monster, otherEffectImmunity: event.change === "applied" ? true : undefined } });
    return;
  }
  if (!opening && type === "spell_trap_immunity") {
    const member = members.get(event.card.instanceId);
    if (member?.monster?.deckSummonSources) {
      const spellTrapImmunity = event.change === "applied" && "source" in event.cause &&
        event.cause.source === "effect_resolution" ? event.cause.sourceCard : undefined;
      members.set(event.card.instanceId, { ...member, monster: { ...member.monster, spellTrapImmunity } });
    }
    return;
  }
  if (!opening && type === "monster_level_changed") {
    const member = members.get(event.card.instanceId);
    if (member?.monster?.zoneVersion === event.card.zoneVersion)
      members.set(event.card.instanceId, { ...member, monster: { ...member.monster,
        levelGain: (member.monster.levelGain ?? 0) + event.delta } });
    return;
  }
  // A card activation exposes the source immediately. Its influence starts only on completion.
  if (!opening && type === "chain_resolved" && "source" in event.cause && event.cause.source === "effect_resolution") {
    const id = event.cause.sourceCard.instanceId;
    const member = members.get(id);
    if (member?.zone === "field" && !member.monster && !member.established && member.definitionId !== undefined) {
      members.set(id, { ...member, established: true });
      return member.definitionId;
    }
    return;
  }
  if (!opening && type === "battle_destruction_determined") {
    const id = event.object.card.instanceId;
    const member = members.get(id);
    if (member?.monster?.zoneVersion === event.object.card.zoneVersion) members.set(id, { ...member, frozenStats: event.object.current });
    return;
  }
  if (!opening && (type === "monster_normal_summoned" || type === "monster_special_summoned")) {
    const member = members.get(event.card.instanceId);
    if (member?.monster) members.set(event.card.instanceId, { ...member, monster: { ...member.monster, position: event.position,
      ...(type === "monster_special_summoned" && { deckSummonSources: event.deckSummonSources }) } });
    return event.card.definitionId;
  }
  if (!opening && type === "card_moved" && event.fromObject.zone === "xyz_material") {
    const { host } = event.fromObject;
    const source = members.get(host.instanceId);
    if (source?.monster?.zoneVersion === host.zoneVersion)
      members.set(host.instanceId, { ...source, monster: { ...source.monster, materials: source.monster.materials - 1 } });
  }
  if (type === "equip_changed") {
    const source = members.get(event.source.instanceId);
    if (!opening && source) members.set(event.source.instanceId, { ...source, equipped: event.outcome === "equipped" });
    if (opening || !(event.outcome === "equipped" || event.outcome === "source_lost")) return;
    const host = members.get(event.monster.instanceId);
    if (!host?.monster || host.monster.zoneVersion !== event.monster.zoneVersion) return;
    const equips = host.monster.equips + (event.outcome === "equipped" ? 1 : -1);
    // Material-boundary snapshots share members until a change occurs.
    members.set(event.monster.instanceId, { ...host, monster: { ...host.monster, equips } });
    return;
  }
  if (type === "monster_relocated") {
    const { instanceId, ownerId, definitionId, zoneVersion } = event.card;
    if (opening?.has(instanceId)) return;
    opening?.add(instanceId);
    const previous = members.get(instanceId)?.monster;
    members.set(instanceId, { zone: "field", playerId: event.playerId,
      definitionId: event.position === "face_down_defense" ? undefined : definitionId,
      monster: { cycle: 0, equips: 0, materials: 0, ...previous, position: event.position, ownerId, zoneVersion,
        zoneIndex: opening ? event.fromZoneIndex : event.toZoneIndex } });
    return;
  }
  if (type === "monster_control_changed") {
    const { instanceId, ownerId, definitionId, zoneVersion } = event.card;
    if (opening?.has(instanceId)) return;
    opening?.add(instanceId);
    const previous = members.get(instanceId)?.monster;
    members.set(instanceId, { zone: "field",
      playerId: opening ? (event.playerId === 0 ? 1 : 0) : event.playerId,
      definitionId: event.position === "face_down_defense" ? undefined : definitionId,
      monster: { position: event.position, ownerId, zoneVersion, zoneIndex: opening ? event.fromZoneIndex : event.zoneIndex,
        cycle: opening ? 0 : previous?.cycle ?? 0, equips: opening ? 0 : previous?.equips ?? 0,
        materials: previous?.materials ?? 0 } });
    return;
  }
  if (!(type === "card_moved" || type === "battle_position_changed" ||
    type === "xyz_material_attached" || type === "spell_activated" || type === "trap_activated")) return;
  const { instanceId, definitionId } = event.card;
  if (opening?.has(instanceId)) return;
  opening?.add(instanceId);
  if (type === "card_moved" || type === "xyz_material_attached") {
    const location = opening ? event.fromObject : type === "card_moved" ? event.toObject : undefined;
    if (!location || !["graveyard", "banished", "monster_zone", "spell_trap_zone", "field_zone"].includes(location.zone)) {
      members.delete(instanceId);
      return;
    }
    members.set(instanceId, {
      playerId: location.playerId, zone: location.zone === "graveyard" || location.zone === "banished" ? location.zone : "field",
      ...((location.zone === "spell_trap_zone" || location.zone === "field_zone") && {
        spellTrapVersion: location.objectId.zoneVersion,
        // Placement from the deck establishes the Field Spell without activating it.
        established: location.presentation === "face_up" && (!!opening ||
          type === "card_moved" && event.fromObject.zone === "deck" && location.zone === "field_zone"),
      }),
      ...(location.zone === "monster_zone" && { monster: { ...(type === "xyz_material_attached" && { position: event.originalPosition }),
        levelGain: opening ? event.levelGain : undefined, ownerId: event.card.ownerId, zoneIndex: location.zoneIndex, zoneVersion: location.objectId.zoneVersion, cycle: 0, equips: 0, materials: 0 } }),
      definitionId: location.presentation === "face_down" ? undefined : definitionId,
    });
    return;
  }
  const hidden = type === "battle_position_changed"
    ? (opening ? event.from : event.to) === "face_down_defense" : !!opening;
  const previous = members.get(instanceId)?.monster;
  const cycle = opening ? 0 : (previous?.cycle ?? 0) + (hidden ? 1 : 0);
  const equips = opening || hidden ? 0 : previous?.equips ?? 0;
  members.set(instanceId, { playerId: event.playerId, zone: "field", definitionId: hidden ? undefined : definitionId,
    ...(type !== "battle_position_changed" ? { spellTrapVersion: event.card.zoneVersion } : {
      monster: { ...(!hidden && previous), position: opening ? event.from : event.to, ownerId: event.card.ownerId, zoneIndex: event.zoneIndex, zoneVersion: event.card.zoneVersion, cycle, equips, materials: previous?.materials ?? 0 },
    }) });
  if (!opening && type === "battle_position_changed" && event.from === "face_down_defense")
    return definitionId;
}
