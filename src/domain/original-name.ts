import type { PlayerId, PlayerState } from "./state.js";
import type { CardDefinition } from "./card.js";

// Effect-based name changes never alter the original names of a definition.
function originalNames({ id, ruleName }: CardDefinition) {
  if (!ruleName) return [id];
  return ruleName.mode === "instead" ? [ruleName.nameId] : [id, ruleName.nameId];
}

export function hasOriginalName(definition: CardDefinition, nameId: number) {
  return originalNames(definition).includes(nameId);
}

export function sharesOriginalName(left: CardDefinition, right: CardDefinition) {
  if (!left.ruleName && !right.ruleName) return left.id === right.id;
  const names = originalNames(left);
  return originalNames(right).some(name => names.includes(name));
}

type Board = Readonly<Record<PlayerId, Pick<PlayerState, "originalNameNegationsThisTurn">>>;

export function originalNameNegation(cards: ReadonlyMap<number, CardDefinition>, players: Board, definitionId: number) {
  for (const id of [0, 1] as const) {
    const entries = players[id].originalNameNegationsThisTurn;
    if (!entries) continue;
    const definition = cards.get(definitionId);
    if (!definition) return;
    for (const entry of entries) {
      const banished = cards.get(entry.banishedDefinitionId);
      if (banished && sharesOriginalName(banished, definition)) return entry.source;
    }
  }
}
