import { banishCards } from "../effects/banish.js";
import type { counterReplacementResolver } from "../effects/counter-replacement.js";
import { cardNameEffectUsageCount, consumeCardNameEffectTurnUsage } from "./card-name-effect-turn-usage.js";
import { normalSummonProtected } from "./continuous-influence.js";
import { blocksOtherEffect } from "../effects/spell-trap-immunity.js";
import type { SummonNegation } from "../../domain/card.js";
import { matchesSummonLevel } from "./summon-eligibility.js";
import { pendulumOrigins } from "./pendulum-summon.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import { availableMonsterEffectActivations } from "../available-actions/monster-effect-actions.js";
import { locateMonsterObject, monsterAt, monsterSlots, withMonsterPosition } from "../../domain/monster-zones.js";
import { getOpponentPlayerId, type CardInstance, type PendingSummon, type PlayingGameState } from "../../domain/state.js";
import type { EventCause, GameTimeline } from "../../domain/timeline.js";
import { availableTrapActivations, availableTrapEffectActivations } from "../available-actions/trap-actions.js";
import { combineOperationResults, cardEventReference, createEventGroup, type GroupedState } from "../timeline.js";
import { cardMovedEvent, moveCardObject, releasePendingMaterials, reserveSummonCard, withSummonOrigin } from "../card-movement.js";
import { routeCardsToOwnersGraveyards } from "../graveyard.js";
import { replaceWithGuard } from "../effects/remove-all-counters.js";
import { destroyCardsWithEvents } from "../effects/destroy.js";
import { collectAfterMoves } from "../effects/continuous-counter-placement.js";
import { settleEquipment } from "../equip.js";
import { faceUpMonsterRace } from "./continuous-influence.js";
import type { RuleContext } from "./context.js";

function protectedByRace(context: RuleContext, state: PlayingGameState, attempt: PendingSummon) {
  if (attempt.method !== "normal") return false;
  const grants = state.players[state.activePlayerId].currentInfluences;
  if (!grants.some(({ operation }) => operation.type === "protect_normal_summon_by_race")) return false;
  const definition = context.cardsById.get(attempt.card.definitionId);
  if (definition?.cardType !== "monster") return false;
  // Only the in-place attempt is already exposed to effects on face-up monsters.
  const race = attempt.handIndex === undefined ? faceUpMonsterRace(context, state, definition, attempt.card) : definition.race;
  return grants.some(({ operation }) => operation.type === "protect_normal_summon_by_race" && operation.race === race);
}

function hasResponse(context: RuleContext, state: PlayingGameState, timeline: GameTimeline) {
  return availableTrapEffectActivations(context, { state, timeline }).length > 0 ||
    availableTrapActivations(context, { state, timeline }).length > 0 ||
    availableMonsterEffectActivations(context, state, true).length > 0;
}

/** Only the procedure itself can open this window. Skip players without a legal response. */
export function offerSummonResponse(context: RuleContext, state: PlayingGameState, timeline: GameTimeline,
  attempt: PendingSummon): PlayingGameState | undefined {
  if (![state.players[0], state.players[1]].some(player => player.spellTrapZone.some(card => {
    const definition = card && context.cardsById.get(card.definitionId);
    if (!card || definition?.cardType !== "trap") return false;
    if (definition.trapType === "counter")
      return card.presentation === "face_down" && definition.effects[0].summonNegation;
    return definition.trapType === "continuous" && definition.effects.some(e =>
      "summonNegation" in e && e.summonNegation && (card.presentation === "face_up" || e.mayActivateWithCard));
  }) || monsterSlots(player).some(card => {
    const definition = card && card.position !== "face_down_defense" && context.cardsById.get(card.definitionId);
    return definition && definition.cardType === "monster" && definition.effects?.some(e => "summonNegation" in e);
  }))) return;
  if (protectedByRace(context, state, attempt)) return;
  const id = state.activePlayerId;
  // Reveal before testing responses. The manual position event belongs to success only.
  const players = attempt.method === "flip"
    ? { ...state.players, [id]: withMonsterPosition(state.players[id], attempt.zoneIndex, attempt.card, "attack") }
    : attempt.method === "normal" && attempt.handIndex !== undefined
      ? reserveSummonCard(state.players, id, attempt.handIndex) : state.players;
  const waiting = { ...state, players, pendingSummon: attempt };
  return hasResponse(context, waiting, timeline)
    ? waiting : offerOpponentResponse(context, waiting, timeline);
}

export function offerOpponentResponse(context: RuleContext, state: PlayingGameState, timeline: GameTimeline) {
  if (state.priorityPlayerId !== state.activePlayerId) return;
  const other = { ...state, priorityPlayerId: getOpponentPlayerId(state.activePlayerId) };
  if (hasResponse(context, other, timeline)) return other;
}

function replaceFlipDestruction(context: RuleContext, state: PlayingGameState, monster: CardInstance,
  cause: EventCause, replace?: ReturnType<typeof counterReplacementResolver>) {
  const { activePlayerId: playerId, players } = state;
  if (!replace || !("source" in cause) || cause.source !== "effect_resolution" ||
      cause.activatingPlayerId === playerId) return;
  const fields = context.cardsById.get(monster.definitionId)?.cardFields;
  if (!fields?.length) return;
  for (const [sourceZoneIndex, card] of players[playerId].graveyard.entries()) {
    const trap = context.cardsById.get(card.definitionId);
    if (trap?.cardType !== "trap" || !trap.graveyardFlipNegationReplacement) continue;
    const { fieldId, effectId, turnLimit } = trap.graveyardFlipNegationReplacement;
    if (!fields.includes(fieldId) || turnLimit &&
        cardNameEffectUsageCount(state, playerId, card.definitionId, turnLimit.usageGroupId) >= turnLimit.maximumUsesPerTurn) continue;
    if (!replace.banishInstead(monster, card, playerId, effectId)) continue;
    const payment = banishCards(players, [{ card, sourcePlayerId: playerId, sourceZone: "graveyard",
      sourceZoneIndex, presentation: "face_up", banishReason: "effect_resolution" }], playerId,
      { source: "rule", rule: "graveyard_destruction_replacement", turnNumber: state.turnNumber, playerId });
    const nextState = turnLimit ? consumeCardNameEffectTurnUsage(state, playerId, card.definitionId, turnLimit) : state;
    return { ...payment, value: { ...nextState, players: payment.value } };
  }
}

/** A negated activation is skipped by the Chain. Only a resolving first Link consumes the attempt. */
export function negateSummon(context: RuleContext, state: PlayingGameState, cause: EventCause,
  branch: SummonNegation, replace?: ReturnType<typeof counterReplacementResolver>): GroupedState {
  const { pendingSummon: attempt, ...rest } = state;
  if (!attempt) throw Error("Missing Summon attempt");
  const flip = attempt.method === "flip" ? locateMonsterObject(state.players, attempt.card) : undefined;
  const playerId = "materialPoint" in attempt ? attempt.card.ownerId : flip?.playerId ?? state.activePlayerId;
  if ("materialPoint" in attempt) {
    const { card, extraDeckIndex, zoneIndex } = attempt;
    const location = { playerId, zone: "extra_deck" as const, zoneIndex: extraDeckIndex };
    const moved = moveCardObject(state.players, { ...location, objectId: cardObjectIdOf(card) },
      { playerId, zone: "graveyard", zoneIndex: state.players[playerId].graveyard.length });
    const cleanup = attempt.method === "xyz_summon"
      ? releasePendingMaterials(moved.players, attempt.attachment, playerId, zoneIndex)
      : { players: moved.players, events: [] };
    const groups = [createEventGroup([{ type: "card_destroyed", card: cardEventReference(card), cause,
      location, reason: "effect", negatedSummon: attempt.method }]),
      createEventGroup([{ ...cardMovedEvent({ movement: moved.movement, cause, method: "destroy",
        movementCause: "effect_resolution" }), fromPendingSummon: true }, ...cleanup.events])];
    return { state: collectAfterMoves(context, { ...rest, players: cleanup.players }, groups), groups };
  }
  const targets = () => {
    if (attempt.method === "pendulum_summon") {
      const { players, placements } = pendulumOrigins(state, attempt);
      return { players, matches: placements.filter(p => matchesSummonLevel(context, branch, p.target.card)).map(p => p.target) };
    }
    const currentIndex = flip?.zoneIndex ?? attempt.zoneIndex;
    const handIndex = "handIndex" in attempt ? attempt.handIndex : undefined;
    const fromHand = handIndex !== undefined;
    const players = state.players;
    const origin = fromHand
      ? withSummonOrigin(state.players, playerId, attempt.card, handIndex)
      : { players, zoneIndex: currentIndex };
    const card = fromHand ? attempt.card : monsterAt(players[playerId], currentIndex);
    if (!card || !isSameCardObject(card, attempt.card)) throw Error("Summon object changed");
    return { players: origin.players, matches: [{
      card, playerId, zone: fromHand ? "hand" as const : "monster_zone" as const, zoneIndex: origin.zoneIndex,
    }] };
  };
  if (attempt.method === "normal" && normalSummonProtected(context, state, attempt.card))
    return { state, groups: [] };
  // Only a Gemini Summon attempts to Normal Summon an existing field object.
  // A response that cannot affect it leaves the attempt for normal chain completion.
  if (attempt.method === "normal" && attempt.handIndex === undefined) {
    const monster = monsterAt(state.players[playerId], attempt.zoneIndex);
    if (monster && isSameCardObject(monster, attempt.card) && blocksOtherEffect(monster, cause))
      return { state, groups: [] };
  }
  if (protectedByRace(context, state, attempt)) return { state, groups: [] };
  const settle = () => {
    const { players, matches } = targets();
    if (attempt.method === "flip" || attempt.method === "normal" && attempt.handIndex === undefined) {
      const monster = matches[0]!.card;
      // Protection stops destruction, but cannot restore a negated Summon.
      const guard = attempt.method === "flip"
        ? replaceFlipDestruction(context, { ...rest, players }, attempt.card, cause, replace)
        : replaceWithGuard(rest, monster, cause);
      if (guard) {
        const moved = routeCardsToOwnersGraveyards(guard.value.players, [{
          card: monsterAt(guard.value.players[playerId], matches[0]!.zoneIndex)!,
          previousControllerId: playerId, previousZone: "monster_zone", previousZoneIndex: matches[0]!.zoneIndex,
        }], { source: "rule", rule: "negated_summon_cleanup", playerId, turnNumber: state.turnNumber },
          { method: "move", cause: "rule" }, context);
        return combineOperationResults({ ...guard.value, players: moved.value }, guard, moved);
      }
    }
    const destroyed = destroyCardsWithEvents(players, matches, cause, { negatedSummon: attempt.method });
    if (attempt.method === "pendulum_summon" && matches.length < attempt.members.length) {
      // Keep survivors reserved until normal chain completion opens their success timing.
      // Destruction may have shifted their indices within either origin zone.
      const owner = destroyed.value[playerId];
      const members = attempt.members.filter(m => !matchesSummonLevel(context, branch, m.card)).map(m => {
        const sourceIndex = m.sourceZone === "hand"
          ? owner.hand.findIndex(c => isSameCardObject(c, m.card))
          : owner.extraDeck?.findIndex(e => isSameCardObject(e.card, m.card));
        if (sourceIndex === undefined || sourceIndex < 0) throw Error("Missing pending Pendulum monster");
        return { ...m, sourceIndex };
      });
      const reserved = members.reduceRight((p, m) => reserveSummonCard(p, playerId, m.sourceIndex, m.sourceZone), destroyed.value);
      return { ...destroyed, value: { ...rest, players: reserved, pendingSummon: { ...attempt, members } } };
    }
    return { ...destroyed, value: { ...rest, players: destroyed.value } };
  };
  const { value, eventGroups } = settle();
  const groups = [...eventGroups];
  const next = settleEquipment(value, groups);
  return { state: collectAfterMoves(context, next, groups), groups };
}
