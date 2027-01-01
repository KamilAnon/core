import type { CardInState } from "../../domain/card-filter.js";
import type { ResolutionEffectAction } from "../../domain/input.js";
import { nextRandomInteger, type RandomState } from "../../domain/random-state.js";
import { GameRuleError } from "../errors.js";

const slot = (c: CardInState) => c.zone === "hand" || c.zone === "graveyard" ? c.zone : "field";

// A single answer combines visible slots with a yes/no count. No hand ID crosses the input boundary.
export function perZoneOptions(pool: readonly CardInState[], selectionID: number): ResolutionEffectAction[][] {
  const options = (zone: "field" | "graveyard") =>
    [[], ...pool.filter(c => slot(c) === zone).map(c => [c.card.instanceId])];
  const counts = pool.some(c => c.zone === "hand") ? [0, 1] : [0];
  return options("field").flatMap(field => options("graveyard").flatMap(grave =>
    counts.map((value): ResolutionEffectAction[] => [
      { type: "choose_cards", selectionID, cardInstanceIds: [...field, ...grave] },
      { type: "choose_number", selectionID, value },
    ])));
}

export function resolvePerZoneChoice(pool: readonly CardInState[], selectionID: number,
  cards: ResolutionEffectAction | undefined, count: ResolutionEffectAction | undefined,
  randomState: RandomState) {
  const hand = pool.filter(c => c.zone === "hand");
  if (cards?.type !== "choose_cards" || cards.selectionID !== selectionID || cards.zoneVersions ||
      count?.type !== "choose_number" || count.selectionID !== selectionID ||
      (count.value !== 0 && (count.value !== 1 || !hand.length)))
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected visible cards and a random hand count");
  const slots = new Set<string>();
  for (const id of cards.cardInstanceIds) {
    const candidate = pool.find(c => c.card.instanceId === id);
    if (!candidate || candidate.zone === "hand" || slots.has(slot(candidate)))
      throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected at most one card per visible area");
    slots.add(slot(candidate));
  }
  if (!count.value) return { input: cards, randomState };
  const sample = nextRandomInteger(randomState, hand.length);
  return { input: { ...cards, cardInstanceIds: [...cards.cardInstanceIds, hand[sample.value]!.card.instanceId] },
    randomState: sample.randomState };
}
