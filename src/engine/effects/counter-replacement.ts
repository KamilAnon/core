import { equippedMonster } from "../../domain/equip.js";
import { monsterAt, monsterSlots } from "../../domain/monster-zones.js";
import { counterCount } from "../../domain/card-counters.js";
import type { CardInState } from "../../domain/card-filter.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import type { DuelState } from "../../domain/duel-state.js";
import type { ReplacementOffer as Offer, PlayerInput, ResolvePendingEffectInput } from "../../domain/input.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { DomainEventDraft, EventCause } from "../../domain/timeline.js";
import { detachMaterial, materialPaymentOptions } from "../card-movement.js";
import { GameRuleError } from "../errors.js";
import { sameHistoryIdentity as same } from "../history-binding.js";
import type { RuleContext } from "../rules/context.js";
import { activeContinuousEffects, protectedFromEffect, protectedSpellTrap } from "../rules/continuous-influence.js";
import { createEventGroup, createOperationResult, type PlayingScene, type PlayingStateCopy } from "../timeline.js";
import { blocksResolution } from "./spell-trap-immunity.js";
import { destroyCardsWithEvents } from "./destroy.js";
import { removeCounters, replaceWithGuard } from "./remove-all-counters.js";

export function* destructionSubstitutes(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  cardToSave: CardInState["card"], reserved: ReadonlySet<string>) {
  for (const { source, effect } of activeContinuousEffects(context, state, playerId)) {
    if (!isSameCardObject(source, cardToSave)) continue;
    const host = cardObjectIdOf(source);
    const cause: EventCause = { source: "rule", rule: "substitute_destruction", playerId, host, effectId: effect.effectId };
    if (effect.influence.type === "destroy_equipped_monster_instead") {
      for (const player of Object.values(state.players)) for (const [zoneIndex, card] of player.spellTrapZone.entries()) {
        if (!card || card.presentation === "face_down" || reserved.has(card.instanceId) ||
            context.cardsById.get(card.definitionId)?.cardType !== "monster") continue;
        const target = equippedMonster(state, card);
        if (!target || !isSameCardObject(target, host)) continue;
        const candidate = { playerId: player.id, card, zoneIndex, zone: "spell_trap_zone" } as const;
        if (!protectedFromEffect(context, state, playerId, candidate, "effect_destruction")) yield { candidate, cause };
      }
      continue;
    }
    if (effect.influence.type !== "destroy_other_instead") continue;
    for (const [zoneIndex, card] of monsterSlots(state.players[playerId]).entries()) {
      if (!card || card.position === "face_down_defense" || reserved.has(card.instanceId) ||
          !context.cardsById.get(card.definitionId)?.cardFields?.includes(effect.influence.fieldId)) continue;
      const candidate = { playerId, card, zoneIndex, zone: "monster_zone" } as const;
      if (protectedFromEffect(context, state, playerId, candidate, "effect_destruction")) continue;
      yield { candidate, cause };
    }
  }
}

export class ReplacementRequired extends Error {
  constructor(readonly playerId: PlayerId, readonly offer: Offer) { super("Awaiting destruction replacement"); }
}

function invalid(): never {
  throw new GameRuleError("INVALID_EFFECT_SELECTION", "Invalid resolution decision");
}

// One ordered answer stream spans explicit destruction and end-of-link depletion.
export function counterReplacementResolver(context: RuleContext, paymentEffectId?: Offer["effectId"]) {
  let index = 0;
  function choose(playerId: PlayerId, offer: Offer) {
    const answer = context.counterReplacementAnswers?.[offer.index];
    if (!answer) throw new ReplacementRequired(playerId, offer);
    if (!same(answer, { ...offer, replace: answer.replace })) invalid();
    return answer.replace;
  }
  function detach(state: PlayingGameState, current: PlayingGameState, match: CardInState) {
    if (match.zone !== "monster_zone") return;
    const { playerId } = match;
    for (const { source, effect } of activeContinuousEffects(context, state, playerId)) {
      if (effect.influence.type !== "detach_material_instead_of_effect_destruction") continue;
      const self = isSameCardObject(source, match.card);
      if (!self && effect.influence.scope !== "controlled_monster") continue;
      const host = cardObjectIdOf(source);
      for (const { card } of materialPaymentOptions(current.players, playerId, host)) {
        if (!choose(playerId, { card: host, effectId: effect.effectId, material: cardObjectIdOf(card),
          ...(!self && { protectedCard: cardObjectIdOf(match.card) }), index: index++ })) continue;
        const cause: EventCause = { source: "rule", rule: "substitute_destruction", playerId, host, effectId: effect.effectId };
        return detachMaterial(current.players, playerId, card.instanceId, cause, host) ?? invalid();
      }
    }
  }
  function substitute(state: PlayingGameState, match: CardInState, reserved: Set<string>) {
    if (match.zone !== "monster_zone") return;
    for (const { candidate, cause } of destructionSubstitutes(context, state, match.playerId, match.card, reserved)) {
      if (choose(match.playerId, { card: cause.host, effectId: cause.effectId,
        substitute: cardObjectIdOf(candidate.card), index: index++ })) return { candidate, cause };
    }
  }
  const replace = (state: PlayingGameState, current: PlayingGameState, match: Pick<CardInState, "playerId" | "card">, cause: EventCause) => {
    for (const { source, effect } of activeContinuousEffects(context, state, match.playerId)) {
      if (effect.influence.type !== "replace_self_effect_destruction" || !isSameCardObject(source, match.card)) continue;
      const { counterType } = effect.influence;
      const before = counterCount(source, counterType);
      if (!before) continue;
      const offer = { card: cardObjectIdOf(source), effectId: effect.effectId, counterType, before, index: index++ };
      if (paymentEffectId !== undefined) {
        if (effect.effectId !== paymentEffectId) continue;
      } else if (!choose(match.playerId, offer)) continue;
      return removeCounters(current, cause, {
        actionType: "remove_source_counters", counterType, quantity: { exact: 1 },
      }, offer);
    }
  };
  function banishInstead(card: CardInState["card"], trap: CardInState["card"], playerId: PlayerId, effectId: Offer["effectId"]) {
    return choose(playerId, { card: cardObjectIdOf(card), banish: cardObjectIdOf(trap), effectId, index: index++ });
  }
  return Object.assign(replace, { substitute, detach, banishInstead });
}

// Decide against the pre-destruction group. Only the remaining cards enter destruction and movement.
export function destructionResolver(context: RuleContext, preview: boolean, activatingPlayerId: PlayerId,
  replace = counterReplacementResolver(context)) {
  return (state: PlayingGameState, matches: readonly CardInState[], cause: EventCause, targetId?: number,
    destination?: "graveyard" | "banished") => {
    let current = state;
    const removals: DomainEventDraft[] = [];
    const affected = matches.filter(({ zone, playerId, zoneIndex }) => {
      if (zone !== "monster_zone") return true;
      const monster = monsterAt(state.players[playerId], zoneIndex);
      return !monster || !blocksResolution(context, monster, cause);
    });
    const reserved = new Set(affected.map(match => match.card.instanceId));
    const substitutions = new Map<string, EventCause>();
    const victims: CardInState[] = [];
    for (const match of affected) {
      if (protectedSpellTrap(context, state, match) ||
          protectedFromEffect(context, state, activatingPlayerId, match, "effect_destruction")) continue;
      const removed = replaceWithGuard(current, match.card, cause) ??
        (!preview && match.card.counters && replace(state, current, match, cause));
      if (removed) {
        current = removed.value;
        removals.push(...removed.eventGroups.flatMap(g => g.events));
        continue;
      }
      const detached = !preview && replace.detach(state, current, match);
      if (detached) {
        current = { ...current, players: detached.players };
        removals.push(...detached.events);
        continue;
      }
      const other = !preview && replace.substitute(state, match, reserved);
      if (!other) {
        victims.push(match);
        continue;
      }
      // A substitute may itself have mandatory protection, but cannot opt into a second replacement.
      const { candidate } = other;
      reserved.add(candidate.card.instanceId);
      const guard = replaceWithGuard(current, candidate.card, other.cause);
      if (guard) {
        current = guard.value;
        removals.push(...guard.eventGroups.flatMap(g => g.events));
      } else {
        victims.push(candidate);
        substitutions.set(candidate.card.instanceId, other.cause);
      }
    }
    if (matches.length && !victims.length && !removals.length)
      return createOperationResult(state.players, [createEventGroup([{
        type: "effect_not_applied", cause, actionType: "destroy", reason: "no_eligible_cards",
        ...(targetId !== undefined && { targetId }),
      }])]);
    const result = destroyCardsWithEvents(current.players, victims, cause, context, destination, substitutions);
    if (!removals.length) return result;
    const [destroyed, ...moves] = result.eventGroups;
    return createOperationResult(result.value, [createEventGroup([...removals, ...(destroyed?.events ?? [])]), ...moves]);
  };
}

export function originalResolution(duel: DuelState): PlayingScene<PlayingStateCopy> & {
  input: ResolvePendingEffectInput;
} {
  const { state } = duel;
  const stage = duel.counterReplacement ?? duel.flipChoice ?? duel.afterReplacement;
  if ([duel.counterReplacement, duel.flipChoice, duel.afterReplacement].filter(Boolean).length > 1) return invalid();
  if (!stage || duel.paidActivation || state.status !== "playing" || !state.pendingEffectResolution) return invalid();
  const { activatingPlayerId, continuationId } = state.pendingEffectResolution;
  const input: ResolvePendingEffectInput = { type: "resolve_pending_effect", playerId: activatingPlayerId,
    continuationId, resolution: stage.resolution };
  return { state: { ...state, priorityPlayerId: activatingPlayerId }, timeline: duel.timeline, input };
}

export function resumeResolutionDecision(context: RuleContext, duel: DuelState, input: PlayerInput): {
  context: RuleContext;
  duel: DuelState;
  input: PlayerInput;
} {
  const stage = duel.counterReplacement ?? duel.flipChoice ?? duel.afterReplacement;
  const choiceCount = input.type === "resolve_pending_effect"
    ? [input.handLimitLast, input.uniqueNameKeep, input.presenceKeep].filter(Boolean).length : 0;
  if (!stage) {
    if (input.type === "resolve_pending_effect" && (input.counterReplacement !== undefined || choiceCount)) invalid();
    return { context, duel, input };
  }
  const original = originalResolution(duel);
  if (duel.state.status !== "playing" || input.type !== "resolve_pending_effect" ||
      input.playerId !== duel.state.priorityPlayerId || input.continuationId !== original.input.continuationId ||
      (!duel.afterReplacement && input.resolution.length)) return invalid();
  if (duel.afterReplacement) {
    if (input.counterReplacement || choiceCount || !input.resolution.length) return invalid();
    return { context: { ...context, counterReplacementAnswers: stage.answers, flipChoices: stage.orders ?? [] },
      duel: { state: original.state, timeline: original.timeline },
      input: { ...original.input, resolution: [...stage.resolution, ...input.resolution] } };
  }
  const orders = stage.orders ?? [];
  if (duel.flipChoice) {
    const chosen = input[duel.flipChoice.kind];
    if (input.counterReplacement || !chosen || choiceCount !== 1 ||
        !duel.flipChoice.offer.some(source => same(source, chosen))) return invalid();
    return { context: { ...context, counterReplacementAnswers: stage.answers, flipChoices: [...orders, chosen] },
      duel: { state: original.state, timeline: original.timeline }, input: original.input };
  }
  if (!duel.counterReplacement || choiceCount || typeof input.counterReplacement?.replace !== "boolean" ||
      !same(input.counterReplacement, { ...duel.counterReplacement.offer, replace: input.counterReplacement.replace })) return invalid();
  return { context: { ...context, flipChoices: orders, counterReplacementAnswers: [...stage.answers, input.counterReplacement] },
    duel: { state: original.state, timeline: original.timeline }, input: original.input };
}
