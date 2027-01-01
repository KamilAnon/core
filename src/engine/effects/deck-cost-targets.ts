import type { RuleContext } from "../rules/context.js";
import type { PlayingGameState, PlayerId } from "../../domain/state.js";
import type { ActivatedEffectDefinition } from "./activation-preparation.js";

function paysFromDeck(effect: ActivatedEffectDefinition) {
  return effect.cost.some(c => c.actionType === "send_to_grave" && c.card.type === "deck_top");
}

/** A payment can expand this target pool with cards whose identities are still unknown. */
export function waitsForDeckPayment(effect: ActivatedEffectDefinition) {
  return paysFromDeck(effect) &&
    effect.activation.some(({ selection }) => selection.target.filter.anyOf.some(({ allOf }) =>
      allOf.every(c => c.type !== "location" || (c.zone === "graveyard" && c.relativePlayer === "self") !== c.negated)));
}

/** Check the true paid board, but never use a private Deck identity to justify payment. */
export function paymentTargetContext(context: RuleContext, before: PlayingGameState,
  playerId: PlayerId, sourceId: string | undefined, effect: ActivatedEffectDefinition): RuleContext {
  // The activation preview also checks required resolution choices, even without targets.
  if (!paysFromDeck(effect) || sourceId === context.paidTargetSource) return context;
  return { ...context, hiddenPaymentCards: new Set(before.players[playerId].deck.map(card => card.instanceId)) };
}
