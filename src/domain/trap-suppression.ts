import type { CardDefinition } from "./card.js";
import type { StatZoneCard } from "./stat-zone-count.js";

export function trapSuppressionEffect(definition: CardDefinition | undefined) {
  return definition?.cardType === "trap" && definition.trapType === "continuous"
    ? definition.effects.find(e => "influence" in e && e.influence.type === "negate_other_field_trap_effects")
    : undefined;
}

type Source = { definitionId: number | undefined; trapSuppressionOrder?: number | undefined };

// Compare established occurrences, never names, owners or slot indices.
export function firstTrapSuppressor<T, S extends Source>(cards: ReadonlyMap<number, CardDefinition>,
  candidates: Iterable<[T, S]>) {
  let first: { key: T; source: S; effectId: number } | undefined;
  for (const [key, source] of candidates) {
    if (source.definitionId === undefined) continue;
    const effect = trapSuppressionEffect(cards.get(source.definitionId));
    if (effect && (!first || (source.trapSuppressionOrder ?? 0) < (first.source.trapSuppressionOrder ?? 0)))
      first = { key, source, effectId: effect.effectId };
  }
  return first;
}

export function suppressedTraps(cards: ReadonlyMap<number, CardDefinition>, members: ReadonlyMap<string, StatZoneCard>) {
  const first = firstTrapSuppressor(cards, establishedTraps(cards, members));
  return (id: string, definition: CardDefinition | undefined) =>
    first !== undefined && first.key !== id && definition?.cardType === "trap";
}

function* establishedTraps(cards: ReadonlyMap<number, CardDefinition>, members: ReadonlyMap<string, StatZoneCard>) {
  for (const entry of members) {
    const member = entry[1];
    if (!member.established || member.definitionId === undefined) continue;
    if (member.columnNegated || member.nameNegated) {
      const definition = cards.get(member.definitionId);
      if (definition?.cardType !== "trap" || definition.negationProtection?.scope !== "card") continue;
    }
    yield entry;
  }
}
