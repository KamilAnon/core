import { isActivatedMonsterEffect, type ActivatedMonsterEffect } from "../../domain/card.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { RuleContext } from "./context.js";

export function optionalTriggerChainLimitAvailable(
  context: RuleContext,
  state: PlayingGameState,
  playerId: PlayerId,
  effect: ActivatedMonsterEffect,
): boolean {
  const limit = "optionalTriggerChainLimit" in effect
    ? effect.optionalTriggerChainLimit : undefined;
  if (limit === undefined || state.chainLifecycle?.status !== "chain_building") return true;
  return !state.chainLifecycle.chains.some((chain) => {
    if (chain.activatingPlayerId !== playerId || chain.continuation.effectType !== "monster") {
      return false;
    }
    const definition = context.cardsById.get(chain.continuation.effectDefinitionId);
    if (definition?.cardType !== "monster") return false;
    const linkedEffect = (definition.effects ?? []).find(
      (candidate) => candidate.effectId === chain.continuation.effectId,
    );
    return linkedEffect !== undefined && isActivatedMonsterEffect(linkedEffect) &&
      "optionalTriggerChainLimit" in linkedEffect &&
      linkedEffect.optionalTriggerChainLimit === limit;
  });
}
