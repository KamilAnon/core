import { currentMonsterName } from "../rules/continuous-influence.js";
import { readMonsterStat } from "../../domain/monster-stat.js";
import { locateMonsterObject } from "../../domain/monster-zones.js";
import { compareNumeric } from "../../domain/numeric-comparison.js";
import { resolutionActionsOf, type ChooseCardsSelection, type SpellEffect } from "../../domain/card.js";
import type { CardInState } from "../../domain/card-filter.js";
import type { GameState, PlayerId } from "../../domain/state.js";
import type { RuleContext } from "../rules/context.js";
import { currentSelectionAttack, getCardSelectionCandidates, type EffectCardSelectionReference } from "./card-selection.js";

export function cardSelectionDefinition(effect: Pick<SpellEffect, "resolution">, selectionID: number): ChooseCardsSelection {
  const action = resolutionActionsOf(effect).find(a => a.actionType === "selection" &&
    a.selection.type === "choose_cards" && a.selection.selectionID === selectionID);
  if (action?.actionType !== "selection" || action.selection.type !== "choose_cards")
    throw new Error(`Missing card selection declaration: ${selectionID}`);
  return action.selection;
}
export function monsterAttack(context: RuleContext, candidate: CardInState): number | undefined {
  const definition = context.cardsById.get(candidate.card.definitionId);
  if (definition === undefined) throw new Error(`Unknown numeric candidate definition: ${candidate.card.definitionId}`);
  return definition.cardType === "monster" && definition.atk !== "?" ? definition.atk : undefined;
}
/** The same object must still supply the comparison when the choice is made. */
export function compareWithTarget(context: RuleContext, state: GameState, selection: ChooseCardsSelection,
  target: CardInState | undefined, pool: readonly CardInState[]) {
  const compare = selection.compareTarget;
  if (!compare) return pool;
  const live = target && locateMonsterObject(state.players, target.card);
  if (!live || live.monster.position === "face_down_defense") return [];
  const atk = compare.sameAttack && readMonsterStat(context.cardsById, state.players, live.monster, "atk", "current",
    state.status === "playing" ? state.battleContinuation : undefined);
  const name = compare.sameName && state.status === "playing"
    ? currentMonsterName(context, state, live.playerId, live.monster) : live.monster.definitionId;
  return pool.filter(c => (!compare.sameName || c.card.definitionId === name) &&
    (!compare.differentName || c.card.definitionId !== live.monster.definitionId) &&
    (!atk || atk.status === "value" && monsterAttack(context, c) === atk.value));
}

/** Queries only base filters; a forward relation never evaluates the follow-up's result bound. */
export function compatibleCardSelectionCandidates(context: RuleContext, state: GameState, playerId: PlayerId,
  effect: Pick<SpellEffect, "resolution">, selection: ChooseCardsSelection,
  effectSource?: Pick<EffectCardSelectionReference, "card">,
  numberSelections: ReadonlyMap<number, number> = new Map(),
  stage: "activation" | "resolution" = "activation"): readonly CardInState[] {
  const base = getCardSelectionCandidates(context, state, playerId, selection, effectSource, numberSelections, effect, stage);
  if (selection.candidateRequirement === undefined) return base;
  const comparison = selection.candidateRequirement.comparison;
  const followUp = cardSelectionDefinition(effect, selection.candidateRequirement.selectionID);
  const followCandidates = getCardSelectionCandidates(context, state, playerId, followUp, effectSource, numberSelections, effect, stage);
  const attacks = followCandidates.flatMap(candidate => {
    const atk = monsterAttack(context, candidate); return atk === undefined ? [] : [atk];
  });
  return base.filter(candidate => {
    const atk = monsterAttack(context, candidate);
    return atk !== undefined && attacks.some(followAtk => compareNumeric(atk, comparison.operator, followAtk));
  });
}
export function boundedCardSelectionCandidates(context: RuleContext, state: GameState, playerId: PlayerId,
  selection: ChooseCardsSelection, comparisonValue: number,
  effectSource?: Pick<EffectCardSelectionReference, "card">,
  numberSelections: ReadonlyMap<number, number> = new Map(),
  effect?: Pick<SpellEffect, "resolution">): readonly CardInState[] {
  const bound = selection.numericBound;
  if (bound === undefined) throw new Error("Missing numeric bound declaration");
  return getCardSelectionCandidates(context, state, playerId, selection, effectSource, numberSelections, effect).filter(candidate => {
    const atk = candidate.zone === "monster_zone" ? currentSelectionAttack(context, state, candidate)
      : monsterAttack(context, candidate);
    return atk !== undefined && compareNumeric(atk, bound.operator, comparisonValue);
  });
}
