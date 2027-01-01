import type { MonsterCardDefinition } from "../../domain/card.js";
import type { CardInstance } from "../../domain/state.js";
import type { RuleContext } from "../rules/context.js";

export type LeveledMonster = MonsterCardDefinition & { level: number };

// Link declarations retain a legacy placeholder, excluded for materials and level-based tribute costs.
export function hasLevel(definition: MonsterCardDefinition): definition is LeveledMonster {
  return definition.level !== undefined && !definition.monsterTraits.includes("link") &&
    !definition.monsterTraits.includes("xyz");
}

/** Field gains belong to the current occurrence. Off-field cards carry no gain. */
export function currentLevel(card: CardInstance, printed: number): number {
  return printed + ("levelGain" in card && typeof card.levelGain === "number" ? card.levelGain : 0);
}

export function levelSum(context: Pick<RuleContext, "cardsById">, cards: readonly Pick<CardInstance, "definitionId">[]) {
  let sum = 0;
  for (const card of cards) {
    const monster = leveledMonster(context, card);
    if (!monster) return undefined;
    sum += monster.level;
  }
  return sum;
}

export function leveledMonster(context: Pick<RuleContext, "cardsById">, card: Pick<CardInstance, "definitionId">): LeveledMonster | undefined {
  const definition = context.cardsById.get(card.definitionId);
  if (definition?.cardType !== "monster" || !hasLevel(definition)) return undefined;
  return definition;
}
