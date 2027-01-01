import type { PriorityExchange } from "../domain/priority-exchange.js";
import { priorityExchangeSchema } from "../domain/priority-exchange.js";
import { getOpponentPlayerId, type PlayerId } from "../domain/state.js";

export type PriorityPassResult =
  | { readonly status: "transferred"; readonly exchange: PriorityExchange }
  | { readonly status: "completed"; readonly passedPlayerIds: readonly [PlayerId, PlayerId] };

export function startPriorityExchange(firstResponderId: PlayerId): PriorityExchange {
  return priorityExchangeSchema.parse({ currentResponderId: firstResponderId, passedPlayerIds: [] });
}

export function resetPriorityExchangeAfterAction(actingPlayerId: PlayerId): PriorityExchange {
  return startPriorityExchange(getOpponentPlayerId(actingPlayerId));
}

export function passPriorityExchange(
  exchange: PriorityExchange,
  playerId: PlayerId,
): PriorityPassResult {
  priorityExchangeSchema.parse(exchange);
  if (playerId !== exchange.currentResponderId) {
    throw new Error("Only the current responder can pass a priority exchange");
  }
  const opponentId = getOpponentPlayerId(playerId);
  const firstPass = exchange.passedPlayerIds[0];
  if (firstPass === undefined) {
    return {
      status: "transferred",
      exchange: priorityExchangeSchema.parse({
        currentResponderId: opponentId,
        passedPlayerIds: [playerId],
      }),
    };
  }
  return { status: "completed", passedPlayerIds: [firstPass, playerId] };
}
