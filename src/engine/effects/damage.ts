import { isSameCardObject } from "../../domain/card-object.js";
import { activeMonsterSources } from "../rules/continuous-influence.js";
import { readMonsterStat } from "../../domain/monster-stat.js";
import { isSubstituteDestruction, type DomainEventDraft } from "../../domain/timeline.js";
import type { RuleContext } from "../rules/context.js";
import type { RelativePlayer } from "../../domain/card-filter.js";
import { getOpponentPlayerId, type PlayerId, type Players, type PlayingGameState } from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { createEventGroup, createOperationResult } from "../timeline.js";

export function destroyedAttackTotal(context: RuleContext, before: Players, events: readonly DomainEventDraft[]) {
  return events.reduce((total, event) => {
    if (event.type !== "card_destroyed" || event.location.zone !== "monster_zone" || isSubstituteDestruction(event.cause)) return total;
    const atk = readMonsterStat(context.cardsById, before, event.card, "atk", "current");
    return atk.status === "value" ? total + atk.value : total;
  }, 0);
}

type Recipient = {
  playerId: PlayerId;
  redirectedBy?: { playerId: PlayerId; definitionId: number };
};

/** Resolve once against the original recipient, before LP changes and triggers. */
export function effectDamageRecipient(
  context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState,
  actor: PlayerId,
  target: RelativePlayer,
): Recipient | undefined {
  const playerId = target === "self" ? actor : getOpponentPlayerId(actor);
  const battle = state.battleStep === "damage" ? state.battleContinuation : undefined;
  const participant = battle?.playerId === playerId ? battle.attacker
    : battle?.target.type === "monster" ? battle.target.card : undefined;
  let recipient: Recipient = { playerId };
  if (participant || actor !== playerId) {
    for (const { source, definition } of activeMonsterSources(context, state, playerId)) {
      if (participant && definition.preventOwnEffectDamageWhileBattling && isSameCardObject(source, participant)) return undefined;
      if (actor !== playerId && source.position === "attack" && definition.redirectOpponentEffectDamageInAttackPosition)
        recipient = { playerId: actor, redirectedBy: { playerId, definitionId: source.definitionId } };
    }
  }
  return recipient;
}

export function damagePlayer(
  players: Players,
  perspectivePlayerId: PlayerId,
  relativePlayer: RelativePlayer,
  amount: number,
): Players {
  const damagedPlayerId =
    relativePlayer === "self"
      ? perspectivePlayerId
      : getOpponentPlayerId(perspectivePlayerId);
  return {
    ...players,
    [damagedPlayerId]: {
      ...players[damagedPlayerId],
      lifePoints: Math.max(0, players[damagedPlayerId].lifePoints - amount),
    },
  };
}

export function damagePlayerWithEvent(
  players: Players,
  perspectivePlayerId: PlayerId,
  relativePlayer: RelativePlayer,
  amount: number,
  cause: EventCause,
  damageType: "effect" | "battle",
  redirectedBy?: Recipient["redirectedBy"],
): OperationResult<Players> {
  const damagedPlayerId = relativePlayer === "self"
    ? perspectivePlayerId
    : getOpponentPlayerId(perspectivePlayerId);
  const previousLifePoints = players[damagedPlayerId].lifePoints;
  const value = damagePlayer(players, perspectivePlayerId, relativePlayer, amount);
  if (amount === 0) return createOperationResult(value);
  return createOperationResult(value, [createEventGroup([{
    type: "damage_inflicted",
    cause,
    playerId: damagedPlayerId,
    amount,
    previousLifePoints,
    newLifePoints: value[damagedPlayerId].lifePoints,
    damageType,
    ...(redirectedBy && { redirectedBy }),
  }])]);
}
