import { getOpponentPlayerId } from "../../domain/state.js";
import { activeContinuousEffects } from "./continuous-influence.js";
import { historyEventAt } from "../history-binding.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import type { AdjustHandInput } from "../../domain/input.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { GameTimeline, TimingPointDraft, TimelineTransitionResult } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import { GameRuleError } from "../errors.js";
import { createEventGroup, createRuleTimingBuilder, eventCause } from "../timeline.js";
import type { RuleContext } from "./context.js";

// Current applicability comes from the board. Only competing limits need establishment history.
function currentHandLimit(context: RuleContext, state: PlayingGameState, timeline?: GameTimeline,
  preceding: readonly TimingPointDraft[] = []): number {
  const opponent = getOpponentPlayerId(state.activePlayerId);
  const limits: { source: CardObjectId; limit: number }[] = [];
  for (const controller of [opponent, state.activePlayerId]) {
    for (const { source, effect: { influence } } of activeContinuousEffects(context, state, controller)) {
      if (influence.type === "remove_both_hand_limits") limits.push({ source, limit: Infinity });
      if (controller === opponent && influence.type === "set_opponent_hand_limit")
        limits.push({ source, limit: influence.limit });
    }
  }
  if (!limits.length) return context.ruleset.handLimit;
  if (limits.every(entry => entry.limit === limits[0]!.limit)) return limits[0]!.limit;
  // Preserve the prior fallback for a simultaneous group or an opening snapshot with no ordering facts.
  const fallback = (items: typeof limits) => items.some(item => item.limit === Infinity) ? Infinity : items[0]!.limit;
  if (!timeline) return fallback(limits);
  let turnPlayer = state.activePlayerId;
  for (const points of [preceding, timeline.timingPoints]) {
    for (let i = points.length - 1; i >= 0; i--) {
      const groups = points[i]!.eventGroups;
      for (let j = groups.length - 1; j >= 0; j--) {
        const established: { card: CardObjectId; monsterController?: PlayerId }[] = [];
        for (const event of groups[j]!.events) {
          if (event.type === "turn_started") turnPlayer = event.previousPlayerId;
          if (event.type === "monster_normal_summoned" || event.type === "monster_special_summoned" ||
              (event.type === "battle_position_changed" && event.from === "face_down_defense"))
            established.push({ card: event.card, monsterController: event.playerId });
          if (event.type === "equip_changed" && event.outcome === "equipped") established.push({ card: event.source });
          if (event.type !== "chain_resolved" || !("source" in event.cause) || event.cause.source !== "effect_resolution") continue;
          const cause = event.cause;
          if (!limits.some(entry => isSameCardObject(entry.source, cause.sourceCard))) continue;
          // Resolving an independent effect of an already face-up card does not renew its priority.
          const activation = historyEventAt(timeline, cause.activationEvent);
          if (activation.type === "spell_activated" || activation.type === "trap_activated") established.push({ card: cause.sourceCard });
        }
        const matches = limits.filter(entry => established.some(e => isSameCardObject(e.card, entry.source)));
        // A same-controller flip records the selected source on the original fact.
        if (matches.length > 1) {
          const last = groups[j]!.events.find(e => e.type === "battle_position_changed" && e.handLimitLast);
          if (last?.type === "battle_position_changed") {
            const chosen = matches.find(entry => isSameCardObject(last.card, entry.source));
            if (chosen) return chosen.limit;
          }
        }
        // At establishment the turn player's continuous monster effect applies first.
        if (matches.length === 2 && matches[0]!.limit !== matches[1]!.limit) {
          const [first, second] = matches.map(entry =>
            established.find(e => isSameCardObject(e.card, entry.source))?.monsterController);
          if (first !== undefined && second !== undefined && first !== second)
            return matches[first === turnPlayer ? 1 : 0]!.limit;
        }
        if (matches.length) return fallback(matches);
      }
    }
  }
  return fallback(limits);
}

export function requiredHandDiscards(context: RuleContext, state: PlayingGameState, timeline?: GameTimeline,
  preceding?: readonly TimingPointDraft[]): number {
  const limit = currentHandLimit(context, state, timeline, preceding);
  return Math.max(0, state.players[state.activePlayerId].hand.length - limit);
}

export function applyAdjustHandRule(
  context: RuleContext,
  state: PlayingGameState,
  input: AdjustHandInput,
  timeline?: GameTimeline,
): TimelineTransitionResult<PlayingGameState> {
  const adjustment = state.handAdjustment;
  if (state.phase !== "end" || adjustment?.stage !== "selection" ||
      input.playerId !== state.activePlayerId || state.priorityPlayerId !== input.playerId) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Hand adjustment selection is not open");
  }
  const hand = state.players[input.playerId].hand;
  const discardCount = requiredHandDiscards(context, state, timeline);
  if (discardCount <= 0 || discardCount !== adjustment.discardCount || input.cardInstanceIds.length !== discardCount ||
      new Set(input.cardInstanceIds).size !== input.cardInstanceIds.length) {
    throw new GameRuleError("INCORRECT_SELECTION_COUNT", "Hand adjustment must discard the exact excess count");
  }
  const selected = new Set(input.cardInstanceIds);
  if (hand.filter((card) => selected.has(card.instanceId)).length !== selected.size) {
    throw new GameRuleError("CARD_NOT_IN_HAND", "Hand adjustment selection contains a stale or foreign card");
  }

  const cause = eventCause(input);
  let players = state.players;
  const movementEvents = hand.flatMap((card) => {
    if (!selected.has(card.instanceId)) return [];
    const sourceIndex = players[input.playerId].hand.findIndex((entry) => entry.instanceId === card.instanceId);
    const movement = moveCardObject(players,
      { objectId: cardObjectIdOf(card), playerId: input.playerId, zone: "hand", zoneIndex: sourceIndex },
      { playerId: card.ownerId, zone: "graveyard", zoneIndex: players[card.ownerId].graveyard.length });
    players = movement.players;
    return [cardMovedEvent({ movement: movement.movement, cause,
      method: "discard", movementCause: "rule" })];
  });
  const initial = !adjustment.initialDiscardCompleted;
  const builder = createRuleTimingBuilder();
  builder.appendEventGroup(createEventGroup(movementEvents));
  builder.appendEventGroup(createEventGroup([{
    type: "hand_adjustment_completed", cause, playerId: input.playerId,
    discardCount, initial,
  }]));
  builder.closeTimingPoint("action_completed");
  return {
    value: { ...state, players, completedActionCount: state.completedActionCount + 1,
      handAdjustment: { stage: initial ? "first_trigger" : "recheck",
        initialDiscardCompleted: true, chainUsed: adjustment.chainUsed, discardCount: 0 } },
    timingPoints: builder.takeClosedTimingPoints(),
  };
}
