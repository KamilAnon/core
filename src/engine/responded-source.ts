import type { PlayerInput } from "../domain/input.js";
import { cardsInState } from "./card-filter.js";
import type { RuleContext } from "./rules/context.js";
import type { ResolutionSegment } from "../domain/card.js";
import type { ChainReference } from "../domain/chain.js";
import type { CardObjectId } from "../domain/card-object.js";
import type { PlayingGameState } from "../domain/state.js";
import { locateCardObject } from "./card-movement.js";
import { sameHistoryIdentity as same } from "./history-binding.js";

/** Only the top card activation closes responses, never an independent effect of the same card. */
export function responseProhibition(context: Pick<RuleContext, "cardsById">, state: PlayingGameState) {
  const chain = state.chainLifecycle;
  if (chain?.status !== "chain_building") return;
  const top = chain.chains.at(-1)?.continuation;
  if (top?.effectType !== "spell" || top.activationKind !== "card_activation") return;
  const source = context.cardsById.get(top.sourceCard.definitionId);
  if (source?.cardType !== "spell") return;
  const restriction = source.prohibitCardActivationResponses;
  if (restriction === true) return true;
  if (!restriction || state.priorityPlayerId === top.activatingPlayerId) return;

  const types = new Set(top.paidCards?.filter(p => p.costID === restriction.costID)
    .map(p => context.cardsById.get(p.card.definitionId)?.cardType));
  // Resolve the physical source, even if it has changed type or borrowed another effect.
  const definitions = new Map(cardsInState(state).map(({ card }) => [card.instanceId, card.definitionId]));
  return (input: PlayerInput) => {
    const definitionId = input.type === "select_trigger_effect"
      ? state.triggerTiming?.candidates.find(c => c.eligibilityId === input.eligibilityId)?.sourceCard.definitionId
      : "effectSelection" in input ? definitions.get("monsterId" in input ? input.monsterId : input.cardInstanceId) : undefined;
    return definitionId !== undefined && types.has(context.cardsById.get(definitionId)?.cardType);
  };
}

export function hasRespondedDestruction(effect: { readonly resolution: readonly ResolutionSegment[] }) {
  return effect.resolution.some(s => s.actions.some(a => a.actionType === "destroy" && a.source.type === "responded_effect_source"));
}

/** Destruction alone requires a field object. Negation can still apply to
 * the pending Link even when the source has already left or cannot be destroyed. */
export function responseSourceAvailable(state: PlayingGameState, effect: Parameters<typeof hasRespondedDestruction>[0]) {
  if (!hasRespondedDestruction(effect) ||
      effect.resolution.some(s => s.actions.some(a => a.actionType === "negate_effect"))) return true;
  const top = state.chainLifecycle?.status === "chain_building" && state.chainLifecycle.chains.at(-1);
  return !!top && !!locateFieldSource(state, top.continuation.sourceCard);
}

export function locateFieldSource(state: PlayingGameState, objectId: CardObjectId) {
  for (const playerId of [0, 1] as const) {
    for (const zone of ["monster_zone", "spell_trap_zone", "field_zone"] as const) {
      const located = locateCardObject(state.players, { objectId, playerId, zone, zoneIndex: 0 });
      if (located) return located;
    }
  }
}

export function locateRespondedSource(state: PlayingGameState, objectId: CardObjectId) {
  const field = locateFieldSource(state, objectId);
  if (field) return field;
  for (const playerId of [0, 1] as const) {
    const card = locateCardObject(state.players, { objectId, playerId, zone: "hand", zoneIndex: 0 });
    if (card) return card;
  }
}

export function directResponse(state: PlayingGameState, reference?: ChainReference) {
  const life = state.chainLifecycle;
  if (life?.status !== "chain_resolving" || !reference) throw Error("Missing resolving response");
  const current = life.chains[life.currentChainNumber - 1];
  const target = current?.respondsTo;
  const prior = target && life.chains[target.chainNumber - 1];
  if (!current || !prior || !target || current.chainNumber !== reference.chainNumber ||
      reference.sequenceId !== life.sequenceId || target.sequenceId !== life.sequenceId ||
      !same(reference.activationEvent, current.activationEvent) || target.chainNumber !== current.chainNumber - 1 ||
      !same(prior.activationEvent, target.activationEvent)) throw Error("Invalid direct response identity");
  return { lifecycle: life, current, prior };
}

export function directSource(state: PlayingGameState, reference?: ChainReference) {
  return directResponse(state, reference).prior.continuation.sourceCard;
}
