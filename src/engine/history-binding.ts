import { isSameCardObject } from "../domain/card-object.js";
import { pendulumEffectById, isPendulumMonster } from "./pendulum-zone.js";
import { monsterEffectAllowsActivationLocation } from "../domain/monster-effect-location.js";
import { spellEffectForActivation, type CardDefinition } from "../domain/card.js";
import type { ChainReference } from "../domain/chain.js";
import type { PendingEffectResolution } from "../domain/pending-effect.js";
import type { TimingEventReference } from "../domain/timing-window.js";
import type { DomainEvent, GameTimeline } from "../domain/timeline.js";
import type { RuleContext } from "./rules/context.js";

/** Serializable facts: object key order is irrelevant; array order and every value matter. */
export function sameHistoryIdentity(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) &&
    a.length === b.length && a.every((value, index) => sameHistoryIdentity(value, b[index]));
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const left = Object.entries(a).filter(([, value]) => value !== undefined);
  const right = Object.entries(b).filter(([, value]) => value !== undefined);
  const rightValues = new Map(right);
  return left.length === right.length && left.every(([key, value]) =>
    rightValues.has(key) && sameHistoryIdentity(value, rightValues.get(key)));
}
export type ActivationEvent = Extract<DomainEvent, { type: "monster_effect_activated" | "spell_activated" |
  "spell_effect_activated" | "trap_activated" | "trap_effect_activated" }>;
export function historyEventAt(timeline: GameTimeline, reference: TimingEventReference): DomainEvent {
  const event = timeline.timingPoints.find(p => p.timingPointId === reference.timingPointId)
    ?.eventGroups.find(g => g.eventGroupId === reference.eventGroupId)?.events.find(e => e.eventId === reference.eventId);
  if (!event) throw new Error("Missing exact history event reference");
  return event;
}
export function isOathActivation(event: DomainEvent | undefined): event is Extract<DomainEvent,
  { type: "monster_effect_activated" | "spell_effect_activated" | "spell_activated" | "trap_activated" }> {
  return event?.type === "spell_effect_activated" || event?.type === "monster_effect_activated" || event?.type === "spell_activated" || event?.type === "trap_activated";
}
export function isActivationEvent(event: DomainEvent): event is ActivationEvent {
  return ["monster_effect_activated", "spell_activated", "spell_effect_activated", "trap_activated", "trap_effect_activated"].includes(event.type);
}
export function bindHistoryChainReference(timeline: GameTimeline, reference: ChainReference) {
  const event = historyEventAt(timeline, reference.activationEvent);
  const point = timeline.timingPoints.find(p => p.timingPointId === reference.activationEvent.timingPointId)!;
  const group = point.eventGroups.find(g => g.eventGroupId === reference.activationEvent.eventGroupId)!;
  const members = group.events.filter((e): e is Extract<DomainEvent, { type: "chain_added" }> => e.type === "chain_added" && e.sequenceId === reference.sequenceId && e.chainNumber === reference.chainNumber);
  if (!isActivationEvent(event) || point.closedBy !== "effect_activated" || members.length !== 1 ||
      group.events.filter(isActivationEvent).length !== 1 || members[0]!.playerId !== event.playerId)
    throw new Error("Chain reference must identify its exact activation and member");
  return { event, member: members[0]! };
}
type ActivationIdentity = Pick<ActivationEvent, "type" | "card" | "effectId"> & { readonly sourceZone: string; readonly acquiredDefinitionId?: number | undefined };
export function activationSourceZone(event: ActivationIdentity) {
  return event.sourceZone;
}
type DeclaredEffect = NonNullable<CardDefinition["effects"]>[number];
interface HistoryBinding {
  definition: CardDefinition;
  effect: DeclaredEffect | undefined;
  procedure: Extract<DeclaredEffect, { cost: unknown }> | ReturnType<typeof spellEffectForActivation> | undefined;
}

/** Bind declarations from the configured pool, independent of the current card locations. */
export function bindHistoryActivationDefinition(context: Pick<RuleContext, "cardsById">, event: ActivationIdentity): HistoryBinding {
  if (event.acquiredDefinitionId !== undefined && (event.type !== "monster_effect_activated" ||
      event.sourceZone !== "monster_zone" || context.cardsById.get(event.card.definitionId)?.cardType !== "monster"))
    throw new Error("Acquired effects require a field monster");
  const definition = context.cardsById.get(event.acquiredDefinitionId ?? event.card.definitionId);
  if (definition && event.type === "spell_activated" && isPendulumMonster(definition) &&
      event.effectId === undefined && event.sourceZone === "spell_trap_zone")
    return { definition, effect: undefined, procedure: undefined };
  if (definition && event.type === "spell_effect_activated" && event.sourceZone === "spell_trap_zone") {
    const effect = pendulumEffectById(definition, event.effectId);
    if (effect) return { definition, effect, procedure: effect };
  }
  const type = event.type.startsWith("monster") ? "monster" : event.type.startsWith("spell") ? "spell" : "trap";
  if (!definition || definition.cardType !== type) throw new Error("Unknown or mismatched history card definition");
  const effects = definition.effects ?? [];
  const cardActivation = event.type === "spell_activated" || event.type === "trap_activated";
  const effect = effects.find(e => "effectId" in e && e.effectId === event.effectId);
  if (cardActivation && event.effectId === undefined) {
    const emptyAllowed = definition.cardType === "spell" ? definition.spellType === "continuous" || definition.spellType === "field" || definition.spellType === "equip"
      : definition.cardType === "trap" && definition.trapType === "continuous";
    if (!emptyAllowed || effects.some(e => "activationKind" in e && e.activationKind === "card_activation"))
      throw new Error("Missing actual card activation effect identity");
  } else if (!effect || ("effectType" in effect && effect.effectType === "continuous") ||
      (definition.cardType !== "monster" && (!("activationKind" in effect) ||
        (effect.activationKind !== (cardActivation ? "card_activation" : "effect_activation") &&
          !(cardActivation && definition.cardType === "trap" && definition.trapType === "continuous" &&
            "mayActivateWithCard" in effect && effect.mayActivateWithCard === true))))) {
    throw new Error("History activation must identify an actual activated effect");
  }
  const zone = activationSourceZone(event);
  if (cardActivation) {
    const expected = definition.cardType === "spell" && definition.spellType === "field" ? "field_zone" : "spell_trap_zone";
    if (zone !== expected) throw new Error("Card activation history has an invalid source zone");
  } else {
    const expected = effect && "activationLocation" in effect ? effect.activationLocation : definition.cardType === "monster" ? "monster_zone" : "spell_trap_zone";
    if (definition.cardType === "monster" && effect && "activationType" in effect
      ? !monsterEffectAllowsActivationLocation(effect, zone) : zone !== expected)
      throw new Error("Effect activation history has an invalid source zone");
  }
  // Equip activation contributes an implicit target before its declared groups.
  const procedure = cardActivation && definition.cardType === "spell" && definition.spellType === "equip"
    ? spellEffectForActivation(definition) : effect && "cost" in effect ? effect : undefined;
  return { definition: definition as CardDefinition, effect, procedure };
}
export function assertContinuationHistoryIdentity(pending: PendingEffectResolution, timeline: GameTimeline): ActivationEvent {
  const event = historyEventAt(timeline, pending.activationEvent);
  const expectedType = pending.effectType === "monster" ? "monster_effect_activated" :
    `${pending.effectType}${pending.activationKind === "effect_activation" ? "_effect" : ""}_activated`;
  if (!isActivationEvent(event) || event.type !== expectedType || !sameHistoryIdentity(event.card, pending.sourceCard) ||
      (event.type === "monster_effect_activated" ? event.acquiredDefinitionId : undefined) !==
        (pending.effectType === "monster" ? pending.acquiredDefinitionId : undefined) ||
      event.playerId !== pending.activatingPlayerId || event.effectId !== pending.effectId ||
      event.activationContext.damageTiming !== pending.damageResume?.timing ||
      event.zoneIndex !== pending.sourceZoneIndex || activationSourceZone(event) !== pending.sourceZone ||
      !sameHistoryIdentity(event.type === "monster_effect_activated" || event.type === "trap_activated" ||
        event.type === "spell_effect_activated" || event.type === "spell_activated" ? event.triggerEvent : undefined, pending.triggerEvent))
    throw new Error("Continuation must match the full frozen activation identity");
  return event;
}

export function bindHistoryContinuationDefinition(context: Pick<RuleContext, "cardsById">, pending: PendingEffectResolution): HistoryBinding {
  const acquiredDefinitionId = pending.effectType === "monster" ? pending.acquiredDefinitionId : undefined;
  if (pending.effectDefinitionId !== (acquiredDefinitionId ?? pending.sourceCard.definitionId)) throw new Error("Continuation definition must match its source");
  const type: ActivationEvent["type"] = pending.effectType === "monster" ? "monster_effect_activated" : pending.effectType === "spell"
    ? pending.activationKind === "effect_activation" ? "spell_effect_activated" : "spell_activated"
    : pending.activationKind === "effect_activation" ? "trap_effect_activated" : "trap_activated";
  return bindHistoryActivationDefinition(context, { type, acquiredDefinitionId, card: pending.sourceCard, effectId: pending.effectId, sourceZone: pending.sourceZone });
}

/** Original selection survives a redirect even though the resolving effect uses its replacement. */
export function originalMonsterTarget(timeline: GameTimeline, activation: TimingEventReference,
  object: import("../domain/card-object.js").CardObjectId) {
  const point = timeline.timingPoints.find(p => p.timingPointId === activation.timingPointId);
  const selected = point?.eventGroups.flatMap(g => g.events).find(e =>
    e.type === "target_selected" && e.location.zone === "monster_zone" && isSameCardObject(e.card, object));
  return selected?.type === "target_selected" ? selected : undefined;
}

/** Only for checking resolution results. The activation groups and their payment evidence stay untouched. */
export function resolutionTargetsAt(timeline: GameTimeline, activation: TimingEventReference) {
  const index = timeline.timingPoints.findIndex(p => p.timingPointId === activation.timingPointId);
  const targets = timeline.timingPoints[index]?.eventGroups.flatMap(g => g.events)
    .filter(e => e.type === "target_selected") ?? [];
  if (targets.length !== 1 || targets[0]!.location.zone !== "monster_zone") return targets;
  for (let i = index + 1; i < timeline.timingPoints.length; i++) {
    const point = timeline.timingPoints[i]!;
    for (const group of point.eventGroups) for (const event of group.events) {
      if (event.type === "chain_ended") return targets;
      if (event.type !== "chain_resolved" || !event.targetRedirection ||
          !sameHistoryIdentity(event.targetRedirection.target.activationEvent, activation)) continue;
      const { card, zone, zoneIndex, playerId } = event.targetRedirection.replacement;
      return [{ ...targets[0]!, card, location: { zone, zoneIndex, playerId } }];
    }
  }
  return targets;
}
