import { hasOriginalName } from "../../domain/original-name.js";
import type { CardInstance } from "../../domain/state.js";
import type { CardDefinition } from "../../domain/card.js";
import { GameRuleError } from "../errors.js";
import type { RuleContext } from "./context.js";

type Cards = Pick<RuleContext, "cardsById">;

function canDeclareName(definition: CardDefinition | undefined) {
  return !!definition && definition.ruleName?.mode !== "instead" && !(definition.cardType === "monster" && definition.token);
}

export function declaredDeckIndex(context: Cards, deck: readonly CardInstance[], nameId: number) {
  return deck.findIndex(card => hasOriginalName(context.cardsById.get(card.definitionId)!, nameId));
}

export function nameDeclarations(context: Cards, required: boolean, deck?: readonly CardInstance[]) {
  return required
    ? Array.from(context.cardsById.values()).filter(d => canDeclareName(d) &&
      (!deck || declaredDeckIndex(context, deck, d.id) >= 0)).map(d => ({ declaredNameId: d.id }))
    : [{}];
}

export function validateNameDeclaration(context: Cards, required: boolean, declaredNameId: number | undefined, deck?: readonly CardInstance[]) {
  if (required !== (declaredNameId !== undefined) ||
      declaredNameId !== undefined && (!canDeclareName(context.cardsById.get(declaredNameId)) ||
        deck && declaredDeckIndex(context, deck, declaredNameId) < 0))
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected exactly the required name declaration");
  return declaredNameId === undefined ? {} : { declaredNameId };
}
