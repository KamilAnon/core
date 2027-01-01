import type { ActivationAction, CostAction, SpellEffect } from "../../domain/card.js";
import type {
  ActivationEffectAction,
  CostEffectAction,
  SpellActivationEffectSelection,
} from "../../domain/input.js";
import { GameRuleError } from "../errors.js";

export type ActivatedEffectDefinition = Pick<SpellEffect, "cost" | "activation">;
export type HandSelectionDiscardCost = Extract<CostAction, { actionType: "discard" }> & {
  readonly card: Extract<Extract<CostAction, { actionType: "discard" }>["card"], { type: "hand_selection" }>;
};
export type TargetActivationAction = Extract<ActivationAction, { actionType: "selection" }>;

export function selectableDiscardCosts(
  effect: ActivatedEffectDefinition,
): readonly HandSelectionDiscardCost[] {
  return effect.cost.flatMap((action) =>
    action.actionType === "discard" && action.card.type === "hand_selection"
      ? [action as HandSelectionDiscardCost]
      : []
  );
}

export function selectableEffectCosts(effect: ActivatedEffectDefinition) {
  return effect.cost.filter((action): action is HandSelectionDiscardCost | Extract<CostAction, { card: { type: "deck_selection" | "counter_selection" | "face_up_field_selection" | "controlled_monster_selection" | "hand_or_field_selection" | "graveyard_selection" | "hand_selection" | "xyz_material_selection" | "spell_trap_zone_selection" | "monster_zone_selection" } }> =>
    action.actionType === "remove_counter" && action.card.type === "counter_selection" ||
    action.actionType === "return_to_owner_hand" || action.actionType === "return_to_owner_deck" ||
    (action.actionType === "banish" || action.actionType === "reveal") && "costID" in action.card ||
    action.actionType === "tribute" && action.card.type === "monster_zone_selection" ||
    action.actionType === "send_to_grave" && "costID" in action.card ||
    action.actionType === "discard" && action.card.type === "hand_selection");
}

export function targetActivationActions(
  effect: ActivatedEffectDefinition,
): readonly TargetActivationAction[] {
  return effect.activation;
}

/** Payments are ordered independently of target groups. Match the declared IDs. */
export function paidTargetCount(
  effect: ActivatedEffectDefinition, cost: readonly CostEffectAction[], target: TargetActivationAction["selection"]["target"],
) {
  let { minimum, maximum } = target.count;
  for (const { card } of selectableDiscardCosts(effect)) {
    if (typeof card.count === "number" || card.count.equalToTargetID !== target.targetID) continue;
    const payment = cost.find(c => c.type === "discard" && c.costID === card.costID);
    const count = payment?.cardInstanceIds.length ?? 0;
    minimum = Math.max(minimum, count);
    maximum = Math.min(maximum, count);
  }
  return { minimum, maximum };
}

export function assertActivationSelectionStructure(
  effect: ActivatedEffectDefinition,
  selection: SpellActivationEffectSelection,
): void {
  assertCostSelectionStructure(effect, selection);
  assertTargetSelectionStructure(effect, selection);
}

export function assertCostSelectionStructure(
  effect: ActivatedEffectDefinition,
  selection: SpellActivationEffectSelection,
): void {
  if (selection.resolution.length !== 0) {
    throw new GameRuleError(
      "EFFECT_SELECTION_MISMATCH",
      "Resolution selections must be submitted when the pending effect resolves",
    );
  }
  const costs = selectableEffectCosts(effect);
  const first = selection.cost[0];
  const offset = first?.type === "remove_counter" && first.substitute ? 1 : 0;
  if (costs.length + offset !== selection.cost.length) {
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Cost selections do not match the effect costs");
  }
  costs.forEach((cost, index) => {
    const submitted = selection.cost[index + offset];
    if (submitted?.type !== cost.actionType || (submitted.type === "remove_counter" && submitted.substitute) || submitted.costID !== cost.card.costID ||
        cost.actionType !== "remove_counter" && (typeof cost.card.count === "number"
          ? submitted.cardInstanceIds.length !== cost.card.count : !submitted.cardInstanceIds.length) ||
        new Set(submitted.cardInstanceIds).size !== submitted.cardInstanceIds.length) {
      throw new GameRuleError("EFFECT_SELECTION_MISMATCH", `Invalid selection for cost ID ${cost.card.costID}`);
    }
  });
}

export function assertTargetSelectionStructure(
  effect: ActivatedEffectDefinition,
  selection: SpellActivationEffectSelection,
): void {
  const targets = targetActivationActions(effect);
  if (targets.length !== selection.activation.length) {
    throw new GameRuleError(
      targets.length === 0 ? "EFFECT_SELECTION_NOT_ALLOWED" : "EFFECT_SELECTION_MISMATCH",
      "Target selections do not match the activation procedures",
    );
  }
  targets.forEach((target, index) => {
    const submitted = selection.activation[index];
    const { minimum, maximum } = paidTargetCount(effect, selection.cost, target.selection.target);
    if (submitted?.type !== "target" ||
        submitted.target.cardInstanceIds.length < minimum ||
        submitted.target.cardInstanceIds.length > maximum ||
        new Set(submitted.target.cardInstanceIds).size !== submitted.target.cardInstanceIds.length) {
      throw new GameRuleError(
        "EFFECT_SELECTION_MISMATCH",
        `Invalid selection for target ID ${target.selection.target.targetID}`,
      );
    }
  });
}

export function combineActivationSelections(
  costOptions: readonly (readonly CostEffectAction[])[],
  targetOptions: readonly (readonly ActivationEffectAction[])[],
): readonly SpellActivationEffectSelection[] {
  return costOptions.flatMap((cost) => targetOptions.map((activation) => ({
    cost,
    activation,
    resolution: [] as const,
  })));
}
