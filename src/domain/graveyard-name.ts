import type { CardDefinition } from "./card.js";
import type { CardInstance } from "./state.js";

// Derive the name at read time so the override never travels with a moved card.
export function currentGraveyardName(cardsById: ReadonlyMap<number, CardDefinition>, card: Pick<CardInstance, "definitionId" | "graveIdentityNegated" | "currentNameId">) {
  if (!card.graveIdentityNegated) {
    for (const effect of cardsById.get(card.definitionId)?.effects ?? []) {
      if ("influence" in effect && effect.influence.type === "change_self_name_in_graveyard")
        return effect.influence.cardId;
    }
  }
  return card.currentNameId ?? card.definitionId;
}
