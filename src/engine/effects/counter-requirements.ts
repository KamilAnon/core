import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { counterCount, placementAmount } from "../../domain/card-counters.js";
import { resolutionActionsOf } from "../../domain/card.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { RuleContext } from "../rules/context.js";
import { locateFieldSource } from "../responded-source.js";
import { allowsCounterSupply, counterRecipients } from "./counter-supply.js";
import { counterHosts, removalAmount } from "./remove-all-counters.js";

export function lacksCounterRequirements(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  effect: Parameters<typeof resolutionActionsOf>[0], source?: CardObjectId) {
  return resolutionActionsOf(effect).some(action => {
    if (action.requires) return false;
    if (action.actionType === "place_counter" && action.source.type === "own_monsters")
      return counterRecipients(context, state, playerId, action.counterType).next().done;
    if (action.actionType === "place_counter" && action.source.type === "triggering_battle_opponent" &&
        typeof action.counterType === "string") {
      const battle = state.battleContinuation;
      if (!source || !battle || battle.target.type !== "monster") return true;
      // The source can have moved by battle. The recipient must still be the calculated object.
      const opponent = battle.attacker.instanceId === source.instanceId ? battle.target.card
        : battle.target.card.instanceId === source.instanceId ? battle.attacker : undefined;
      const host = opponent && locateFieldSource(state, opponent);
      if (!host || host.zone !== "monster_zone" || !("position" in host.card) || host.card.position === "face_down_defense" ||
          !allowsCounterSupply(context, state, host, action.counterType)) return true;
      const limits = context.cardsById.get(host.card.definitionId)?.counterLimits;
      return !placementAmount(limits, action.counterType, counterCount(host.card, action.counterType), 1,
        "limit" in action ? action.limit : undefined);
    }
    if (action.actionType === "remove_all_counters") return counterHosts(state.players).next().done === true;
    if (action.actionType !== "remove_source_counters") return false;
    const host = source && [...counterHosts(state.players)].find(h => isSameCardObject(h.card, source));
    return !host || !removalAmount(counterCount(host.card, action.counterType), action.quantity);
  });
}
