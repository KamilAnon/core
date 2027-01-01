import type { SpecialSummonMonsterInput } from "../../domain/input.js";
import type { PendingSummon, PlayingGameState } from "../../domain/state.js";
import { reserveSummonCard, withSummonOrigin } from "../card-movement.js";
import { specialSummonWithMovementEvent } from "../effects/special-summon.js";
import { banishCards } from "../effects/banish.js";
import { routeCardsToOwnersGraveyards } from "../graveyard.js";
import { GameRuleError } from "../errors.js";
import { payLifePoints } from "../effects/pay-life-points.js";
import { combineOperationResults, eventCause } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { recordHandProcedureUsage } from "./summon.js";
import { continueCurrentPhase } from "./shared.js";
import { getUnclassifiedSpecialSummonOptions } from "./unclassified-special-summon.js";

type HandAttempt = Extract<PendingSummon, { method: "special_summon_monster" }>;

export function beginHandProcedure(
  context: RuleContext,
  state: PlayingGameState,
  input: SpecialSummonMonsterInput,
  paymentPoint: number,
) {
  const option = getUnclassifiedSpecialSummonOptions(context, state).find((candidate) =>
    candidate.card.instanceId === input.cardInstanceId &&
    candidate.effect.effectId === input.effectId &&
    candidate.payment?.card.instanceId === input.paymentCardId &&
    candidate.zoneIndex === input.zoneIndex &&
    candidate.position === input.position
  );
  if (option === undefined) {
    throw new GameRuleError(
      "SPECIAL_SUMMON_PROCEDURE_NOT_AVAILABLE",
      "The declared unclassified Special Summon procedure is not currently available",
    );
  }
  const cost = option.payment;
  const cardPayment = cost?.method === "banish" ? banishCards(state.players, [{
    card: cost.card, sourcePlayerId: input.playerId, sourceZone: cost.sourceZone,
    sourceZoneIndex: cost.sourceZoneIndex, presentation: "face_up", banishReason: "summon_procedure",
  }], input.playerId, eventCause(input)) : cost && routeCardsToOwnersGraveyards(state.players, [{
    card: cost.card, banishDiscard: cost.banishInstead,
    previousControllerId: input.playerId, previousZone: "hand",
    previousZoneIndex: state.players[input.playerId].hand.indexOf(cost.card),
  }], eventCause(input), { method: cost.method, cause: "summon_procedure" });
  const rule = option.effect.ruleAction;
  const lifePayment = rule.type === "special_summon_self" && rule.payHalfLifePoints
    ? payLifePoints(cardPayment?.value ?? state.players, input.playerId, { type: "half" }, eventCause(input))
    : undefined;
  const payment = cardPayment && lifePayment
    ? combineOperationResults(lifePayment.value, cardPayment, lifePayment)
    : lifePayment ?? cardPayment;
  const paid = payment?.value ?? state.players;
  const handIndex = paid[input.playerId].hand.findIndex(
    (card) => card.instanceId === option.card.instanceId,
  );
  if (handIndex < 0) throw new Error("Special Summon option hand-location invariant violated");
  const attempt: HandAttempt = { method: input.type, card: option.card, handIndex,
    ...(cost?.method === "move" && cost.levelReduction && { levelReduction: cost.levelReduction }),
    ...(payment && { paymentPoint }), effectId: input.effectId, zoneIndex: input.zoneIndex, position: input.position };
  const players = reserveSummonCard(paid, input.playerId, handIndex);
  return { prepared: { ...state, players }, attempt, payment };
}

export function completeHandProcedure(context: RuleContext, state: PlayingGameState, attempt: HandAttempt) {
  const playerId = state.activePlayerId;
  const { card, handIndex, zoneIndex, position, effectId } = attempt;
  const origin = withSummonOrigin(state.players, playerId, card, handIndex);
  const summoned = specialSummonWithMovementEvent(context, { ...state, players: origin.players }, {
    target: { card, playerId, zone: "hand", zoneIndex: origin.zoneIndex },
    receivingPlayerId: playerId, zoneIndex, position,
    ...(attempt.levelReduction && { levelGain: -attempt.levelReduction }),
  }, eventCause({ type: attempt.method, playerId, cardInstanceId: card.instanceId, effectId, zoneIndex, position }),
  "summon_procedure");
  const value = recordHandProcedureUsage(context, summoned.value, card.definitionId, effectId);
  return {
    ...summoned,
    value: continueCurrentPhase(value, value.players),
  };
}
