import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { monsterAt } from "../../domain/monster-zones.js";
import { destroyCardsWithEvents } from "./destroy.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { DomainEventDraft } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import type { RuleContext } from "../rules/context.js";
import { activeContinuousEffects } from "../rules/continuous-influence.js";

export class FlipChoiceRequired extends Error {
  constructor(readonly kind: "uniqueNameKeep" | "handLimitLast" | "presenceKeep", readonly playerId: PlayerId, readonly offer: readonly CardObjectId[]) {
    super("Awaiting flip choice: " + kind);
  }
}

// Replay controller decisions in resolution order, without reordering the original facts.
export function flipChoiceResolver(context: RuleContext, preview: boolean) {
  let index = 0;
  function choose(kind: FlipChoiceRequired["kind"], playerId: PlayerId, offer: CardObjectId[]) {
    const answer = context.flipChoices?.[index++];
    if (!answer) throw new FlipChoiceRequired(kind, playerId, offer);
    if (!offer.some(card => isSameCardObject(card, answer)))
      throw new GameRuleError("INVALID_EFFECT_SELECTION", "Invalid flip choice");
    return answer;
  }
  function settleNames(state: PlayingGameState, events: readonly DomainEventDraft[]) {
    if (preview || events.length < 2) return;
    const candidates = events.flatMap(event => {
      if (event.type !== "battle_position_changed" || event.from !== "face_down_defense") return [];
      const { playerId, zoneIndex } = event;
      const card = monsterAt(state.players[playerId], zoneIndex);
      if (!card || card.position === "face_down_defense" || !isSameCardObject(event.card, card)) return [];
      const definition = context.cardsById.get(card.definitionId);
      return definition?.cardType === "monster" && definition.uniqueFaceUpName === true
        ? [{ playerId, zoneIndex, card, zone: "monster_zone" as const }] : [];
    });
    const victims = [];
    for (const id of new Set(candidates.map(c => c.card.definitionId))) {
      const group = candidates.filter(c => c.card.definitionId === id);
      if (group.length < 2) continue;
      const turn = group.filter(c => c.playerId === state.activePlayerId);
      const eligible = turn.length ? turn : group;
      const first = eligible[0]!;
      const kept = eligible.length === 1 ? first.card :
        choose("uniqueNameKeep", first.playerId, eligible.map(c => cardObjectIdOf(c.card)));
      victims.push(...group.filter(c => !isSameCardObject(c.card, kept)));
    }
    if (victims.length) return destroyCardsWithEvents(state.players, victims,
      { source: "rule", rule: "unique_face_up_name", playerId: state.activePlayerId, turnNumber: state.turnNumber }, context);
  }
  function orderLimits(state: PlayingGameState, events: readonly DomainEventDraft[]): readonly DomainEventDraft[] {
    if (preview || events.length < 2) return events;
    const flips = events.filter((e): e is Extract<DomainEventDraft, { type: "battle_position_changed" }> =>
      e.type === "battle_position_changed" && e.from === "face_down_defense");
    if (flips.length < 2) return events;
    const limits = flips.flatMap(event => {
      const result = [];
      for (const { source, effect: { influence } } of activeContinuousEffects(context, state, event.playerId)) {
        if (!isSameCardObject(event.card, source)) continue;
        if (influence.type === "remove_both_hand_limits") result.push({ event, limit: Infinity });
        if (influence.type === "set_opponent_hand_limit") result.push({ event, limit: influence.limit });
      }
      return result;
    });
    const first = limits[0];
    if (!first || limits.every(l => l.limit === first.limit) ||
        limits.some(l => l.event.playerId !== first.event.playerId) ||
        new Set(limits.map(l => l.event.card.instanceId)).size !== limits.length) return events;
    const last = choose("handLimitLast", first.event.playerId, limits.map(l => cardObjectIdOf(l.event.card)));
    return events.map(e => e.type === "battle_position_changed" && isSameCardObject(e.card, last)
      ? { ...e, handLimitLast: true as const } : e);
  }
  return { orderLimits, settleNames, choose };
}
