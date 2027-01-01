import type { CostAction } from "./card.js";

export interface MonsterEffectLocation {
  readonly activationType?: string | undefined;
  readonly activationLocation?: string | undefined;
  readonly activationLocations?: readonly string[] | undefined;
}

/** Declaration permission; running activations always bind one actual zone. */
export function monsterEffectAllowsActivationLocation(effect: MonsterEffectLocation, location: string): boolean {
  return effect.activationLocations?.includes(location) ??
    (effect.activationLocation ?? "monster_zone") === location;
}

export function allowsSpellTrapSourceSend(effect: MonsterEffectLocation & { readonly activationKind?: unknown }): boolean {
  return effect.activationKind === "effect_activation" &&
    (effect.activationType === "ignition" || effect.activationType === "quick") &&
    (effect.activationLocation ?? "spell_trap_zone") === "spell_trap_zone";
}

export function allowsSourceSendCost(effect: MonsterEffectLocation): boolean {
  return effect.activationType !== undefined && (monsterEffectAllowsActivationLocation(effect, "monster_zone") ||
    monsterEffectAllowsActivationLocation(effect, "hand"));
}

export function sourcePaymentZone(cost: CostAction, effect?: MonsterEffectLocation) {
  if (cost.actionType === "send_to_grave" && cost.card.type === "hand_selection" && cost.card.withSource) return "hand";
  if (cost.actionType === "banish" && cost.card.type === "graveyard_selection" && cost.card.withSource) return "graveyard";
  if (!("card" in cost) || cost.card.type !== "effect_source") return undefined;
  switch (cost.actionType) {
    case "remove_counter":
    case "tribute": return "monster_zone";
    case "discard":
    case "reveal": return "hand";
    case "banish": return effect?.activationLocation === "hand" ? "hand" : effect?.activationType === "ignition" && monsterEffectAllowsActivationLocation(effect, "monster_zone")
      ? "monster_zone" : "graveyard";
    default: return undefined;
  }
}
