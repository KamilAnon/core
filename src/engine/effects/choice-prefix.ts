import { boundDrawCount } from "./draw-requirements.js";
import { resolveLifePointAmount } from "./life-point-amount.js";
import type { RuleContext } from "../rules/context.js";
import type { CardObjectId } from "../../domain/card-object.js";
import type { ResolutionAction } from "../../domain/card.js";
import { getOpponentPlayerId, type PlayerId, type Players, type PlayingGameState } from "../../domain/state.js";
import { moveDrawnCards } from "../draw.js";
import { damagePlayer } from "./damage.js";
import { recoverLifePoints } from "./recover-life-points.js";

/** Pure state projection up to the first decision. LP differences can change equipped materials' ATK.
 * Lethal damage or an insufficient deck ends play before a material or linked selection is due. */
export function previewChoicePrefix(context: Pick<RuleContext, "cardsById">,
  state: Pick<PlayingGameState, "players" | "chainLifecycle">, actor: PlayerId, actions: readonly ResolutionAction[],
  attacker?: CardObjectId, amounts?: Map<ResolutionAction, number>, source?: CardObjectId): Players | undefined {
  let { players } = state;
  for (const action of actions) {
    if (action.actionType === "draw") {
      const playerId = action.source.player.relativePlayer === "self" ? actor : getOpponentPlayerId(actor);
      const count = boundDrawCount(action.source.count);
      if (players[playerId].deck.length < count) return undefined;
      players = moveDrawnCards(players, playerId, count).value;
    } else if (action.actionType === "damage" || action.actionType === "recover_life_points") {
      const amount = resolveLifePointAmount(context, { ...state, players }, actor, action.amount, attacker, source);
      amounts?.set(action, amount);
      if (amount === 0) continue;
      const target = action.targetPlayer.relativePlayer;
      if (action.actionType === "damage") {
        players = damagePlayer(players, actor, target, amount);
        if (players[0].lifePoints === 0 || players[1].lifePoints === 0) return undefined;
      } else {
        if (action.atEndPhase) continue;
        players = recoverLifePoints(players, target === "self" ? actor : getOpponentPlayerId(actor), amount);
      }
    } else break;
  }
  return players;
}
