import { releaseCounterLevels } from "./counter-level.js";
import type { CostAction } from "../../domain/card.js";
import { withRemainingCounters, counterCount } from "../../domain/card-counters.js";
import { locateMonsterObject, withMonsterAt } from "../../domain/monster-zones.js";
import type { CardInstance, Players, PlayerId } from "../../domain/state.js";
import type { DomainEventDraft, EventCause, OperationResult } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { cardEventReference, createEventGroup, createOperationResult } from "../timeline.js";

export function paySelfCounterCost(players: Players, playerId: PlayerId, source: CardInstance,
  { counterType, amount }: Extract<CostAction, { actionType: "remove_counter"; amount: number }>, cause: EventCause): OperationResult<Players> {
  const host = locateMonsterObject(players, source);
  if (!host || host.playerId !== playerId || host.monster.position === "face_down_defense")
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Counter cost requires the same face-up monster");
  const before = counterCount(host.monster, counterType);
  if (amount > before)
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Insufficient counters on the effect source");

  const after = before - amount;
  const { counters } = host.monster;
  const remaining = { ...counters };
  if (after) remaining[counterType] = after;
  else delete remaining[counterType];
  const events: DomainEventDraft[] = [{
    type: "counters_removed", cause, playerId, zone: "monster_zone", zoneIndex: host.zoneIndex,
    card: cardEventReference(host.monster), counterType, amount, before, after,
  }];
  const player = withMonsterAt(players[playerId], host.zoneIndex,
    releaseCounterLevels(withRemainingCounters(host.monster, remaining), cause, events));
  return createOperationResult({ ...players, [playerId]: player }, [createEventGroup(events)]);
}
