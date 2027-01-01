import { extraMonsterSlot } from "../../domain/monster-zones.js";
import type { SpecialSummonAction } from "../../domain/card.js";
import type { CardInState } from "../../domain/card-filter.js";
import type { ResolutionEffectAction, ZoneIndex } from "../../domain/input.js";
import type { PlayerId, SpecialSummonPosition } from "../../domain/state.js";
import { GameRuleError } from "../errors.js";
import type { EffectTargetsById } from "./target.js";

export interface SpecialSummonParameters {
  readonly target: CardInState;
  readonly source?: SpecialSummonAction["source"];
  readonly steps?: SpecialSummonAction["steps"];
  readonly receivingPlayerId: PlayerId;
  readonly zoneIndex: ZoneIndex;
  readonly position: SpecialSummonPosition;
  readonly ignoreNormalSummonableMonsterConditions?: true;
  readonly ignoreFusionRevivalConditions?: true;
  readonly ignoreRitualRevivalConditions?: true;
  readonly summonMethod?: "special_summon" | "fusion_summon";
}

export function mapSelectedCardSpecialSummonInput(
  action: SpecialSummonAction,
  activatingPlayerId: PlayerId,
  selectionsById: ReadonlyMap<number, readonly CardInState[]>,
  selections: readonly ResolutionEffectAction[],
): SpecialSummonParameters {
  if (action.source.type !== "selection") {
    throw new GameRuleError(
      "UNSUPPORTED_EFFECT_ACTION",
      "Special Summon action does not reference a card selection",
    );
  }
  const selectedCards = selectionsById.get(action.source.selectionID);
  const selectedCard = selectedCards?.[0];
  if (selectedCards?.length !== 1 || selectedCard === undefined) {
    throw new GameRuleError(
      "INVALID_EFFECT_SELECTION",
      `Special Summon requires exactly one resolved card for selection ID ${action.source.selectionID}`,
    );
  }
  return mapDestination(action, activatingPlayerId, selectedCard, selections);
}

export function mapSpecialSummonInput(
  action: SpecialSummonAction,
  activatingPlayerId: PlayerId,
  targetsById: EffectTargetsById,
  selections: readonly ResolutionEffectAction[],
): SpecialSummonParameters {
  if (action.source.type !== "target") {
    throw new GameRuleError(
      "UNSUPPORTED_EFFECT_ACTION",
      "Special Summon from a non-target selection is not implemented",
    );
  }
  const targets = targetsById.get(action.source.targetID);
  const target = targets?.[0];
  if (targets?.length !== 1 || target === undefined) {
    throw new GameRuleError(
      "INVALID_EFFECT_TARGET",
      `No resolved target exists for target ID ${action.source.targetID}`,
    );
  }

  return mapDestination(action, activatingPlayerId, target, selections);
}

export function mapEffectSourceSpecialSummonInput(
  action: SpecialSummonAction,
  activatingPlayerId: PlayerId,
  source: CardInState,
  selections: readonly ResolutionEffectAction[],
): SpecialSummonParameters {
  if (action.source.type !== "effect_source") {
    throw new GameRuleError(
      "UNSUPPORTED_EFFECT_ACTION",
      "Special Summon action does not reference the effect source",
    );
  }
  return mapDestination(action, activatingPlayerId, source, selections);
}

export function mapDestination(
  action: SpecialSummonAction,
  activatingPlayerId: PlayerId,
  target: CardInState,
  selections: readonly ResolutionEffectAction[],
): SpecialSummonParameters {
  const [zoneSelection, positionSelection] = selections;
  if (
    selections.length !== 2 ||
    zoneSelection?.type !== "choose_zone" ||
    positionSelection?.type !== "choose_position"
  ) {
    throw new GameRuleError(
      "EFFECT_SELECTION_MISMATCH",
      "Special Summon selections must choose a zone followed by a position",
    );
  }

  const [zoneStep, positionStep] = action.steps;
  if (
    zoneSelection.zone !== zoneStep.zone ||
    (extraMonsterSlot(zoneSelection.zoneIndex) && target.zone !== "extra_deck") ||
    !positionStep.options.some(option => option === positionSelection.position)
  ) {
    throw new GameRuleError(
      "EFFECT_SELECTION_MISMATCH",
      "Special Summon selections do not satisfy the action module",
    );
  }

  return {
    target,
    ...((target.zone === "spell_trap_zone" || action.source.type === "effect_source") && { source: action.source }),
    receivingPlayerId: activatingPlayerId,
    zoneIndex: zoneSelection.zoneIndex,
    position: positionSelection.position,
    ...(positionStep.options.length === 1 ? { steps: action.steps } : {}),
    ...(action.ignoreNormalSummonableMonsterConditions ? { ignoreNormalSummonableMonsterConditions: true } : {}),
    ...(action.ignoreFusionRevivalConditions ? { ignoreFusionRevivalConditions: true } : {}),
    ...(action.ignoreRitualRevivalConditions ? { ignoreRitualRevivalConditions: true } : {}),
    summonMethod: action.summonMethod ?? "special_summon",
  };
}
