import { getOpponentPlayerId } from "../../domain/state.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import { xyzSummonInputSchema, type XyzSummonInput } from "../../domain/input.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { EventCause, GameTimeline, TimelineTransitionResult } from "../../domain/timeline.js";
import { stageXyzMaterials } from "../card-movement.js";
import { getSpecialSummonSourceEligibility } from "../effects/special-summon.js";
import { settleEquipment } from "../equip.js";
import { GameRuleError } from "../errors.js";
import { xyzSolutions, type XyzSolution } from "../materials/xyz.js";
import { createEventGroup, createRuleTimingBuilder } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { canStartFieldSummon } from "./field-summon.js";
import { resolveExtraProcedure } from "./extra-procedure.js";

export function getXyzSolutions(context: RuleContext, state: PlayingGameState, exact?: XyzSummonInput) {
  if (!canStartFieldSummon(state, exact?.playerId)) return [];
  const player = state.players[state.activePlayerId];
  if (!player.extraDeck?.length) return [];
  // Current extra-deck restrictions depend only on the player and source, never on the departing set.
  return xyzSolutions(context, player, state.players[getOpponentPlayerId(player.id)], target =>
    getSpecialSummonSourceEligibility(context, state, player.id, target, "xyz_summon").allowed, exact, state);
}

export function exactXyzSolution(context: RuleContext, state: PlayingGameState, input: XyzSummonInput) {
  const [solution] = getXyzSolutions(context, state, input);
  return solution?.landings.some(l => l.zoneIndex === input.zoneIndex && l.position === input.position)
    ? solution : undefined;
}

export function applyXyzSummonRule(context: RuleContext, state: PlayingGameState,
  input: XyzSummonInput, timeline: GameTimeline): TimelineTransitionResult<PlayingGameState> {
  const parsed = xyzSummonInputSchema.safeParse(input);
  const solution = parsed.success ? exactXyzSolution(context, state, input) : undefined;
  if (!solution)
    throw new GameRuleError("SPECIAL_SUMMON_PROCEDURE_NOT_AVAILABLE", "Xyz Summon is not available");

  const { settled, groups, attempt } = stageXyzProcedure(state, solution, input);
  const builder = createRuleTimingBuilder();
  builder.appendEventGroup(groups[0]!);
  builder.closeTimingPoint("xyz_materials_completed");
  const points = builder.takeClosedTimingPoints();
  return resolveExtraProcedure(context, settled, timeline, points, { ...attempt, materialPoint: timeline.timingPoints.length });
}

export function stageXyzProcedure(state: PlayingGameState, solution: XyzSolution,
  landing: XyzSolution["landings"][number]) {
  const { target } = solution;
  const cause: EventCause = { inputType: "xyz_summon", playerId: target.playerId,
    turnNumber: state.turnNumber, target: cardObjectIdOf(target.card) };
  const { players, events, attachment } = stageXyzMaterials(state.players, solution, landing, cause);
  const groups = [createEventGroup(events)];
  const settled = settleEquipment({ ...state, players }, groups);
  const attempt = { method: "xyz_summon" as const, card: target.card, extraDeckIndex: target.zoneIndex,
    zoneIndex: landing.zoneIndex, position: landing.position, attachment };
  return { settled, groups, attempt };
}
