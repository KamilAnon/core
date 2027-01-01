import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import type { RuleContext } from "./context.js";
import type { SummonNegation } from "../../domain/card.js";
import type { PendingSummon, PlayingGameState, PlayerId } from "../../domain/state.js";

export function isPendingFlip(state: Pick<PlayingGameState, "pendingSummon">, card: CardObjectId) {
  return state.pendingSummon?.method === "flip" && isSameCardObject(state.pendingSummon.card, card);
}

export function waitingForSummonResponse(state: PlayingGameState) {
  return state.pendingSummon && (!state.chainLifecycle || state.chainLifecycle.status === "idle");
}

export function matchesAttempt(context: RuleContext, branch: SummonNegation, attempt: PendingSummon,
  responder: PlayerId, turnPlayer: PlayerId) {
  const own = responder === ("materialPoint" in attempt ? attempt.card.ownerId : turnPlayer);
  const count = attempt.method === "pendulum_summon" ? attempt.members.length : 1;
  if (!matchesSummon(branch, attempt.method, own, count)) return false;
  return attempt.method === "pendulum_summon"
    ? attempt.members.some(({ card }) => matchesSummonLevel(context, branch, card))
    : matchesSummonLevel(context, branch, attempt.card);
}

export function matchesSummonLevel(context: RuleContext, branch: SummonNegation, card: { definitionId: number }) {
  if (branch.minimumLevel === undefined) return true;
  const definition = context.cardsById.get(card.definitionId);
  return definition?.cardType === "monster" && definition.level !== undefined && definition.level >= branch.minimumLevel;
}

export function matchesSummonMethod(branch: SummonNegation, method: PendingSummon["method"]) {
  return branch.methods.includes(method) || method === "contact_summon" && branch.methods.includes("special_summon_monster");
}

export function matchesSummon(branch: SummonNegation, method: PendingSummon["method"],
  own: boolean, monsterCount: number): boolean {
  return matchesSummonMethod(branch, method) &&
    (branch.summoningPlayer === "either" || (branch.summoningPlayer === "self") === own) &&
    (branch.monsterCount === undefined || branch.monsterCount === monsterCount);
}
