import { instantiateCardFilter, isDestructibleZone } from "../../domain/card-filter.js";
import { isSameCardObject } from "../../domain/card-object.js";
import { faceUpEquipSource, hasFaceUpEquipMonster } from "../../domain/equip.js";
import { type ResolutionAction, resolutionActionsOf } from "../../domain/card.js";
import type { PlayingGameState, PlayerId } from "../../domain/state.js";
import { filterCards } from "../card-filter.js";
import type { RuleContext } from "../rules/context.js";

/** Iterate candidates, not relations, so multiple equips never duplicate a monster. */
export function matchingDestructionCandidates(context: Pick<RuleContext, "cardsById" | "hiddenPaymentCards">, state: PlayingGameState,
  action: Extract<ResolutionAction, { actionType: "destroy" }>, playerId: PlayerId) {
  if (action.source.type !== "matching") throw new Error("Expected matching destruction");
  const matches = filterCards(context, state, instantiateCardFilter(action.source.filter, playerId),
    action.requireContinuousType || action.requireEquipSource || action.requireEquipped ? "face_up_field" : "target");
  const { attackedThisTurn } = action.source;
  const cards = matches.filter(({ zone, card }) => isDestructibleZone(zone) &&
    (!attackedThisTurn || state.damageStepAttackersThisTurn?.some(id => isSameCardObject(id, card))));
  if (action.requireContinuousType) return cards.filter(({ card }) => {
    const definition = context.cardsById.get(card.definitionId);
    return action.requireContinuousType === "spell"
      ? definition?.cardType === "spell" && definition.spellType === "continuous"
      : definition?.cardType === "trap" && definition.trapType === "continuous";
  });
  if (action.requireEquipSource) return cards.filter(({ card }) =>
    state.equipRelations?.some(({ source, monster }) => isSameCardObject(card, source) && hasFaceUpEquipMonster(state.players, monster)));
  if (!action.requireEquipped) return cards;
  return cards.filter(({ card }) => state.equipRelations?.some(({ monster, source }) =>
    isSameCardObject(card, monster) && faceUpEquipSource(state.players, source)));
}

/** Activation needs a match; resolution independently scans its current scene. */
export function matchingDestructionRequirementsAreMet(context: RuleContext, state: PlayingGameState,
  effect: Parameters<typeof resolutionActionsOf>[0], playerId: PlayerId): boolean {
  return resolutionActionsOf(effect).every(action =>
    action.actionType !== "destroy" || action.source.type !== "matching" || action.requires !== undefined ||
    matchingDestructionCandidates(context, state, action, playerId).length > 0);
}
