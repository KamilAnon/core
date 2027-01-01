import { getOpponentPlayerId } from "../../domain/state.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import { synchroSummonInputSchema, type SynchroSummonInput } from "../../domain/input.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { EventCause, GameTimeline, TimelineTransitionResult } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import { getSpecialSummonSourceEligibility } from "../effects/special-summon.js";
import { settleEquipment } from "../equip.js";
import { GameRuleError } from "../errors.js";
import { graveyardDestination } from "../graveyard.js";
import { synchroSolutions } from "../materials/synchro.js";
import { cardEventReference, createEventGroup, createRuleTimingBuilder } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { canStartFieldSummon } from "./field-summon.js";
import { resolveExtraProcedure } from "./extra-procedure.js";

export function getSynchroSolutions(context: RuleContext, state: PlayingGameState, exact?: SynchroSummonInput) {
  const choice = state.immediateSynchro;
  if (choice ? exact && exact.playerId !== choice.playerId : !canStartFieldSummon(state, exact?.playerId)) return [];
  const player = state.players[choice?.playerId ?? state.activePlayerId];
  if (!player.extraDeck?.length) return [];
  // Current extra-deck restrictions depend only on the player and source, never on the departing set.
  const solutions = synchroSolutions({ cardsById: context.cardsById, state }, player, state.players[getOpponentPlayerId(player.id)], target =>
    getSpecialSummonSourceEligibility(context, state, player.id, target, "synchro_summon").allowed, exact);
  return choice ? solutions.filter(s => s.materials.some(m => isSameCardObject(m.id, choice.source))) : solutions;
}

export function exactSynchroSolution(context: RuleContext, state: PlayingGameState, input: SynchroSummonInput) {
  const [solution] = getSynchroSolutions(context, state, input);
  return solution?.landings.some(l => l.zoneIndex === input.zoneIndex && l.position === input.position)
    ? solution : undefined;
}

export function applySynchroSummonRule(context: RuleContext, state: PlayingGameState,
  input: SynchroSummonInput, timeline: GameTimeline): TimelineTransitionResult<PlayingGameState> {
  const parsed = synchroSummonInputSchema.safeParse(input);
  const solution = parsed.success ? exactSynchroSolution(context, state, input) : undefined;
  if (!solution)
    throw new GameRuleError("SPECIAL_SUMMON_PROCEDURE_NOT_AVAILABLE", "Synchro Summon is not available");

  const { immediateSynchro, ...rest } = state;
  const { target, materials } = solution;
  const cause: EventCause = { inputType: "synchro_summon", playerId: input.playerId,
    turnNumber: state.turnNumber, target: cardObjectIdOf(target.card) };
  const builder = createRuleTimingBuilder();
  builder.appendEventGroup(createEventGroup([{
    type: "synchro_materials_used", cause,
    ...(immediateSynchro && { afterEffect: { turnPlayerId: state.activePlayerId,
      chainContinues: state.chainLifecycle?.status === "chain_resolving" } }),
    target: cardEventReference(target.card), extraDeckIndex: target.zoneIndex,
    zoneIndex: input.zoneIndex, position: input.position,
    materials: materials.map(({ card, zoneIndex, position, level, tuner, currentAttributes, currentAtk, originalAtk }) =>
      ({ card: cardEventReference(card), zoneIndex, position, level, tuner,
        ...(currentAttributes && { materialAttributes: currentAttributes }),
        ...(card.levelGain && { levelGain: card.levelGain }),
        ...(card.banishOnLeave && { banishOnLeave: true as const }),
        ...(solution.readsAtk.current && { materialAtk: currentAtk }),
        ...(solution.readsAtk.original && { materialOriginalAtk: originalAtk }) })),
  }]));
  let players = state.players;
  const moves = materials.map(({ id, card, playerId, zoneIndex }) => {
    const result = moveCardObject(players, { objectId: id, playerId, zone: "monster_zone", zoneIndex },
      card.banishOnLeave
        ? { playerId: card.ownerId, zone: "banished", zoneIndex: players[card.ownerId].banishedCards.length,
            presentation: "face_up", banishReason: "summon_procedure" }
        : graveyardDestination(players, card, "monster_zone", context));
    players = result.players;
    return cardMovedEvent({ movement: result.movement, cause, method: "move",
      ...(result.movement.toObject.zone === "deck" && { disclosure: { type: "public" as const } }),
      movementCause: "summon_procedure", fromPresentation: "face_up" });
  });
  const groups = [createEventGroup(moves)];
  const settled = settleEquipment({ ...rest, players,
    priorityPlayerId: state.pendingEffectResolution?.activatingPlayerId ?? state.activePlayerId }, groups);
  builder.appendEventGroup(groups[0]!);
  builder.closeTimingPoint("synchro_materials_completed");
  const points = builder.takeClosedTimingPoints();
  const attempt = { method: input.type, card: target.card, extraDeckIndex: target.zoneIndex,
    zoneIndex: input.zoneIndex, position: input.position, materialPoint: timeline.timingPoints.length,
    materialCount: solution.materials.length };
  return resolveExtraProcedure(context, settled, timeline, points, attempt);
}
