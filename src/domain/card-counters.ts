import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { effectIdSchema } from "./effect-id.js";
import type { PlayerState } from "./state.js";
import { z } from "zod";
import type { CardDefinition } from "./card.js";
import { monsterEffectAllowsActivationLocation } from "./monster-effect-location.js";

// Keys identify a use, not a display name. Distinct unnamed counters need distinct keys.
export const counterTypeSchema = z.string().regex(/^(?:qualified:)?[a-z][a-z0-9_-]*$/);

/** Spell Counters are restricted. User-defined kinds opt in with an explicit qualifier. */
export function requiresCounterQualification(kind: string) {
  return kind === "spell" || kind.startsWith("qualified:");
}
export const counterAmountSchema = z.number().int().positive();
export const countersSchema = z.record(counterTypeSchema, counterAmountSchema)
  .refine(stock => Object.keys(stock).length > 0, "Omit empty counter stocks").readonly();

export interface CounterHost {
  readonly counterSubstitutionTurn?: number | undefined;
  readonly counterGuards?: z.infer<typeof countersSchema> | undefined;
  readonly counters?: z.infer<typeof countersSchema> | undefined;
}

export function counterCount({ counters }: CounterHost, counterType: string) {
  return counters && Object.hasOwn(counters, counterType) ? counters[counterType]! : 0;
}

export function validCounterGuards(host: CounterHost) {
  return Object.entries(host.counterGuards ?? {}).every(([kind, qty]) => qty <= counterCount(host, kind));
}

// A grant belongs to this occurrence and at most the surviving stock. Ordinary
// spending uses unprotected counters first. Replacement spends one grant too.
export function withRemainingCounters<T extends CounterHost>(host: T, remaining: Record<string, number>,
  spentGuard?: string) {
  const { counters, counterGuards, ...card } = host;
  const grants: Record<string, number> = {};
  for (const [kind, before] of Object.entries(counterGuards ?? {})) {
    const after = Math.min(counterCount({ counters: remaining }, kind), before - Number(kind === spentGuard));
    if (after) grants[kind] = after;
  }
  return { ...card, ...(Object.keys(remaining).length && { counters: remaining }),
    ...(Object.keys(grants).length && { counterGuards: grants }) };
}

export function isCounterReplacement(event: { replacementEffectId?: number | undefined; placementReplacement?: boolean | undefined }) {
  return event.replacementEffectId !== undefined || event.placementReplacement === true;
}

export function hasCounterGrant(player: PlayerState, kind: string) {
  return player.currentInfluences.some(({ operation }) =>
    operation.type === "grant_monster_counter_qualification" && operation.counterType === kind);
}

/** A self-placement clause confers qualification even at capacity or with no usable activation. */
export function qualifiesForCounter(definition: CardDefinition, zone: "monster_zone" | "spell_trap_zone" | "field_zone",
  counterType: string, player?: PlayerState): boolean {
  if (zone === "monster_zone" && player && hasCounterGrant(player, counterType)) return true;
  if (definition.cardType === "monster") {
    if (zone !== "monster_zone" || !definition.monsterTraits.includes("effect")) return false;
  } else if (zone !== (definition.cardType === "spell" && definition.spellType === "field" ? "field_zone" : "spell_trap_zone")) {
    return false;
  }
  return mentionsSelfPlacement(definition, counterType, zone);
}

export function mentionsSelfPlacement(definition: CardDefinition, counterType: string,
  zone?: "monster_zone" | "spell_trap_zone" | "field_zone"): boolean {
  if ("activationCounters" in definition && definition.activationCounters &&
      Object.hasOwn(definition.activationCounters, counterType)) return true;
  return definition.effects?.some(effect => {
    if ("influence" in effect && (effect.influence.type === "place_counter_per_field_card_sent_to_grave" ||
        effect.influence.type === "place_counters_from_destroyed_cards" ||
        effect.influence.type === "place_counters_on_summon" ||
        effect.influence.type === "place_counter_on_other_flip_summon" ||
        effect.influence.type === "place_counter_on_other_battle_flip" ||
        effect.influence.type === "place_counter_on_own_monster_turned_face_down" ||
        effect.influence.type === "place_counter_per_spell_activation"))
      return effect.influence.counterType === counterType;
    if (!("resolution" in effect)) return false;
    if ("activationKind" in effect) {
      if (zone && "activationLocation" in effect && effect.activationLocation && effect.activationLocation !== zone) return false;
    } else if (zone && !monsterEffectAllowsActivationLocation(effect, zone)) return false;
    return effect.resolution.some(segment => segment.actions.some(action =>
      action.actionType === "place_counter" && action.source.type === "effect_source" && action.counterType === counterType));
  }) ?? false;
}

/** Only an unambiguous use on the monster itself can supply the kind. */
export function recipientCounterType(definition: CardDefinition | undefined): string | undefined {
  if (definition?.cardType !== "monster" || !definition.monsterTraits.includes("effect")) return;
  const uses = new Set<string>();
  if (definition.atkPerCounter) uses.add(definition.atkPerCounter.counterType);
  if (definition.statPerCounter) uses.add(definition.statPerCounter.counterType);
  for (const effect of definition.effects ?? []) {
    if ("influence" in effect && (effect.influence.type === "protect_self_from_opponent_with_counter" ||
        effect.influence.type === "protect_self_with_counter" ||
        effect.influence.type === "replace_self_effect_destruction"))
      uses.add(effect.influence.counterType);
    if (!("resolution" in effect) || !monsterEffectAllowsActivationLocation(effect, "monster_zone")) continue;
    for (const cost of effect.cost)
      if (cost.actionType === "remove_counter" && cost.card.type === "effect_source") uses.add(cost.counterType);
    for (const segment of effect.resolution) for (const action of segment.actions)
      if (action.actionType === "remove_source_counters") uses.add(action.counterType);
  }
  if (uses.size === 1) return uses.values().next().value;
}

/** A supplier's cap cannot override a stricter limit printed on the host. */
export function placementAmount(limits: Readonly<Record<string, number>> | undefined,
  kind: string, before: number, requested: number, limit = Infinity): number {
  const capacity = limits && Object.hasOwn(limits, kind) ? Math.min(limit, limits[kind]!) : limit;
  return Math.min(requested, Math.max(0, capacity - before));
}

const changeFields = {
  counterType: counterTypeSchema,
  amount: counterAmountSchema,
  zone: z.enum(["monster_zone", "spell_trap_zone", "field_zone"]),
  zoneIndex: z.number().int().nonnegative(),
};

export const placementFields = {
  ...changeFields, type: z.literal("counters_placed"),
  before: z.number().int().nonnegative(), after: counterAmountSchema,
};

export const counterNegationSchema = z.strictObject({
  definitionId: cardDefinitionIdSchema, effectId: effectIdSchema, counterType: counterTypeSchema,
});
export type CounterNegation = z.infer<typeof counterNegationSchema>;

export const removalFields = {
  counterNegation: counterNegationSchema.optional(),
  ...changeFields, type: z.literal("counters_removed"),
  placementReplacement: z.literal(true).optional(),
  replacementEffectId: effectIdSchema.optional(),
  substitute: z.literal(true).optional(),
  before: counterAmountSchema, after: z.number().int().nonnegative(),
};
