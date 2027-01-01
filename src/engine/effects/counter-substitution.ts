import type { CostAction } from "../../domain/card.js";
import { counterCount } from "../../domain/card-counters.js";
import type { CardObjectId } from "../../domain/card-object.js";
import type { CounterPayment } from "../../domain/input.js";
import { locateMonsterObject } from "../../domain/monster-zones.js";
import type { PlayingGameState, PlayerId } from "../../domain/state.js";
import type { EventCause } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { sameHistoryIdentity } from "../history-binding.js";
import { activeContinuousSources } from "../rules/continuous-influence.js";
import type { RuleContext } from "../rules/context.js";
import { payDistributedCounters } from "./counter-distribution.js";

export function substitutionOptions(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  source: CardObjectId, cost: CostAction, index: number): CounterPayment[] {
  if (cost.actionType !== "remove_counter" || cost.amount === "all" || cost.card.type !== "effect_source") return [];
  const host = locateMonsterObject(state.players, source);
  if (host?.playerId !== playerId || host.monster.position === "face_down_defense") return [];
  const options: CounterPayment[] = [];
  for (const { source: payer, definition, zone, zoneIndex } of activeContinuousSources(context, state, playerId)) {
    if (payer.instanceId === source.instanceId || payer.counterSubstitutionTurn === state.turnNumber ||
        !("substituteCounterCost" in definition) || definition.substituteCounterCost !== cost.counterType || counterCount(payer, cost.counterType) < cost.amount) continue;
    const payment: CounterPayment = { type: "remove_counter", substitute: true, costID: index, counterType: cost.counterType,
      cardInstanceIds: [payer.instanceId], cards: [{ playerId, zone, zoneIndex,
        zoneVersion: payer.zoneVersion, amount: cost.amount }] };
    options.push(payment);
    // The payment preview checks the remaining stock and activity after all earlier costs.
    if ("destroyOnCounterDepletion" in definition && definition.destroyOnCounterDepletion === cost.counterType) {
      for (const effect of definition.effects ?? []) {
        if ("influence" in effect && effect.influence.type === "replace_self_effect_destruction")
          options.push({ ...payment, depletionReplacementEffectId: effect.effectId });
      }
    }
  }
  return options;
}

export function paySubstitution(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  source: CardObjectId, cost: Extract<CostAction, { actionType: "remove_counter"; amount: number }>,
  choice: CounterPayment, cause: EventCause) {
  const expected = substitutionOptions(context, state, playerId, source, cost, choice.costID)
    .find(option => sameHistoryIdentity(option, choice));
  if (!expected) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Invalid counter substitute");
  return payDistributedCounters(state.players, playerId, { ...cost,
    card: { type: "counter_selection", costID: choice.costID, scope: "self" } }, expected, cause, state.turnNumber);
}
