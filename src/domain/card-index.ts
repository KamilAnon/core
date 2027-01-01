import type { CardDatabase, CardDefinition } from "./card.js";

/** Embedded tokens have runtime definition IDs, but no manifest entry or deck slot. */
export function indexCardDefinitions(cards: CardDatabase): ReadonlyMap<number, CardDefinition> {
  const index = new Map<number, CardDefinition>();
  const add = (card: CardDefinition) => {
    if (index.has(card.id)) throw Error(`Duplicate card definition ID: ${card.id}`);
    index.set(card.id, card);
  };
  for (const card of cards) {
    add(card);
    if (card.cardType === "monster") card.tokenDefinitions?.forEach(add);
  }
  for (const card of cards) {
    if (card.cardType !== "monster") continue;
    for (const effect of card.effects ?? []) {
      if (!("resolution" in effect)) continue;
      for (const segment of effect.resolution) {
        for (const action of segment.actions) {
          if (action.actionType !== "summon_token" && action.actionType !== "summon_token_pair") continue;
          const token = index.get(action.definitionId);
          if (token?.cardType !== "monster" || !token.token)
            throw Error(`Card ${card.id} requires token definition ${action.definitionId}`);
        }
      }
    }
  }
  return index;
}
