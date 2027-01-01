import { suppressedTraps } from "./trap-suppression.js";
import { counterCount, type CounterHost, type CounterNegation } from "./card-counters.js";
import type { CardDefinition } from "./card.js";
import type { CardObjectId } from "./card-object.js";
import type { StatZoneCard } from "./stat-zone-count.js";

type Cards = ReadonlyMap<number, CardDefinition>;
type Rule = CounterNegation & { excludeSameName: boolean };
type StockAt = (card: CardObjectId) => CounterHost["counters"];

export function matchesCounterNegation(cards: Cards, fact: CounterNegation, target: number) {
  const effect = cards.get(fact.definitionId)?.effects?.find(e => e.effectId === fact.effectId);
  return effect && "influence" in effect && effect.influence.type === "negate_monster_effects_with_counter" &&
    effect.influence.counterType === fact.counterType && (!effect.influence.excludeSameName || target !== fact.definitionId);
}

/** Match the current occurrence, never all copies of a marked monster. */
export function counterNegations(cards: Cards, members: Iterable<[string, StatZoneCard]>, stockAt?: StockAt,
  inactive?: (card: CardObjectId) => boolean) {
  const candidates: { rule: Rule; host: CounterHost }[] = [];
  let suppressMonsterSources = false;
  const sources = members instanceof Map ? members : new Map(members);
  const suppressedTrap = suppressedTraps(cards, sources);
  for (const [instanceId, { definitionId, monster, established, frozenStats, nameNegated }] of sources) {
    if (frozenStats || definitionId === undefined || !monster && !established) continue;
    const definition = cards.get(definitionId);
    if (nameNegated && (definition?.cardType === "monster" || definition?.negationProtection?.scope !== "card")) continue;
    if (suppressedTrap(instanceId, definition)) continue;
    for (const effect of definition?.effects ?? []) {
      if (!("influence" in effect)) continue;
      if (!monster && effect.influence.type === "negate_field_monster_influences") suppressMonsterSources = true;
      if (effect.influence.type !== "negate_monster_effects_with_counter") continue;
      const card = monster && { instanceId, zoneVersion: monster.zoneVersion };
      if (card && inactive?.(card)) continue;
      const { counterType, excludeSameName } = effect.influence;
      candidates.push({ rule: { definitionId, effectId: effect.effectId, counterType, excludeSameName: !!excludeSameName },
        host: { counters: card && stockAt ? stockAt(card) : monster?.counters } });
    }
  }
  const matches = (rule: Rule, target: number, host: CounterHost) =>
    (!rule.excludeSameName || rule.definitionId !== target) && counterCount(host, rule.counterType) > 0;
  // Only unopposed sources can eliminate others. Repeat after removing their
  // targets, preserving field order for the reported source. Unresolved cycles
  // stay out of the active set as before.
  // A resolved Spell/Trap may occur after a monster in field order.
  let remaining = suppressMonsterSources
    ? candidates.filter(({ rule }) => cards.get(rule.definitionId)?.cardType !== "monster")
    : candidates;
  let active: typeof candidates;
  do {
    active = remaining.filter(({ rule, host }) => !remaining.some(other =>
      matches(other.rule, rule.definitionId, host)));
    const next = remaining.filter(({ rule, host }) => !active.some(other =>
      matches(other.rule, rule.definitionId, host)));
    if (next.length === remaining.length) break;
    remaining = next;
  } while (true);
  return (target: number, host: CounterHost): CounterNegation | undefined => {
    const source = active.find(({ rule }) => matches(rule, target, host));
    if (!source) return;
    const { definitionId, effectId, counterType } = source.rule;
    return { definitionId, effectId, counterType };
  };
}
