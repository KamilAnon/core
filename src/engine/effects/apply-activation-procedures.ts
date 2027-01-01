import type { SpellEffect } from "../../domain/card.js";
import type { ActivationEffectAction } from "../../domain/input.js";
import type { CardInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import type { EventCause, EventGroupDraft } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import type { RuleContext } from "../rules/context.js";
import {
  targetActivationActions,
  type ActivatedEffectDefinition,
} from "./activation-preparation.js";
import {
  resolveTargetsWithEvents,
  type EffectTargetReference,
  type EffectTargetsById,
  type TargetPayment,
} from "./target.js";

export interface ActivationProcedureResult {
  readonly targetsById: EffectTargetsById;
  readonly eventGroups: readonly EventGroupDraft[];
}

export function applyActivationProcedures(
  context: RuleContext,
  state: PlayingGameState,
  playerId: PlayerId,
  effect: ActivatedEffectDefinition & Pick<SpellEffect, "resolution">,
  source: CardInstance,
  selections: readonly ActivationEffectAction[],
  cause: EventCause,
  declarationAttacker?: import("../../domain/card-object.js").CardObjectId,
  payment?: TargetPayment,
): ActivationProcedureResult {
  const actions = targetActivationActions(effect);
  if (actions.length !== selections.length) {
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Target selections do not match activation procedures");
  }
  const targetsById = new Map<number, readonly EffectTargetReference[]>();
  const eventGroups: EventGroupDraft[] = [];
  actions.forEach((action, index) => {
    const submitted = selections[index];
    if (submitted?.type !== "target") {
      throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Missing activation target selection");
    }
    const result = resolveTargetsWithEvents(
      context,
      state,
      playerId,
      action.selection,
      submitted.target.cardInstanceIds,
      cause,
      source,
      effect,
      declarationAttacker,
      payment,
      submitted.target.destinationZoneIndex,
    );
    targetsById.set(action.selection.target.targetID, result.value);
    eventGroups.push(...result.eventGroups);
  });
  return { targetsById, eventGroups };
}
