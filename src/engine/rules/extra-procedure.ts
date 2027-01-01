import { rememberBoundary } from "../replay-monster-stats.js";
import { suppressedStatSources, statZoneCards } from "../../domain/stat-zone-count.js";
import { monsterAt, withMonsterAt } from "../../domain/monster-zones.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import type { PendingSummon, PlayingGameState } from "../../domain/state.js";
import type { GameTimeline, TimingPointDraft, TimelineTransitionResult } from "../../domain/timeline.js";
import { specialSummonWithMovementEvent } from "../effects/special-summon.js";
import { createRuleTimingBuilder } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { continueCurrentPhase } from "./shared.js";
import { offerSummonResponse } from "./summon-response.js";

type ExtraAttempt = Extract<PendingSummon, { materialPoint: number }>;

export function resolveExtraProcedure(context: RuleContext, state: PlayingGameState, timeline: GameTimeline,
  points: readonly TimingPointDraft[], attempt: ExtraAttempt): TimelineTransitionResult<PlayingGameState> {
  rememberBoundary(context, points.at(-1), state);
  const waiting = state.chainLifecycle?.status !== "chain_resolving" && offerSummonResponse(context, state, timeline, attempt);
  if (waiting) return { value: waiting, timingPoints: points.map(point => ({ ...point,
    eventGroups: point.eventGroups.map(group => ({ ...group, events: group.events.map(event =>
      event.type === "synchro_materials_used" || event.type === "xyz_material_attached"
        ? { ...event, responsePending: true as const } : event) })) })) };
  const result = completeExtraProcedure(context, state, attempt);
  const builder = createRuleTimingBuilder();
  builder.appendOperation(result);
  builder.closeTimingPoint("summon_completed");
  return { value: result.value, timingPoints: [...points, ...builder.takeClosedTimingPoints()] };
}

// In-chain Xyz placement has no separate material timing point and does not end a player action.
type InChainXyz = Omit<Extract<ExtraAttempt, { method: "xyz_summon" }>, "materialPoint">;

export function placeExtraMonster(context: RuleContext, state: PlayingGameState, attempt: ExtraAttempt | InChainXyz) {
  const { card, position, zoneIndex, method } = attempt;
  const playerId = card.ownerId;
  const landing = {
    target: { playerId, card, zone: "extra_deck", zoneIndex: attempt.extraDeckIndex, extraDeckPresentation: "face_down" },
    receivingPlayerId: playerId, zoneIndex, position,
  } as const;
  const cause = { playerId, turnNumber: state.turnNumber, target: cardObjectIdOf(card) };
  return method === "link_summon"
    ? specialSummonWithMovementEvent(context, state, { ...landing, position, summonMethod: method },
      { ...cause, inputType: method, materials: attempt.materials }, "summon_procedure")
    : method === "contact_summon"
    ? specialSummonWithMovementEvent(context, state, landing,
      { ...cause, inputType: method, materials: attempt.materials }, "summon_procedure")
    : method === "xyz_summon"
    ? specialSummonWithMovementEvent(context, state, { ...landing, summonMethod: method, attachment: attempt.attachment },
      { ...cause, inputType: method }, "summon_procedure")
    : specialSummonWithMovementEvent(context, state, { ...landing, summonMethod: method },
      { ...cause, inputType: method }, "summon_procedure");
}

export function completeExtraProcedure(context: RuleContext, state: PlayingGameState, attempt: ExtraAttempt) {
  const { card, zoneIndex, method } = attempt;
  const playerId = card.ownerId;
  const summoned = placeExtraMonster(context, state, attempt);
  const definition = context.cardsById.get(card.definitionId);
  let players = summoned.value.players;
  if (definition?.cardType === "monster" &&
      (method === "synchro_summon" && definition.originalPerSynchroMaterial ||
       method === "contact_summon" && definition.originalPerFusionMaterial) &&
      !suppressedStatSources(context.cardsById, new Map(statZoneCards(players, context.cardsById)))?.(definition)) {
    const player = players[playerId];
    players = { ...players, [playerId]: withMonsterAt(player, zoneIndex,
      { ...monsterAt(player, zoneIndex)!, ...(method === "contact_summon"
        ? { fusionMaterialCount: attempt.materials.length } : { synchroMaterialCount: attempt.materialCount }) }) };
  }
  return { ...summoned, value: continueCurrentPhase(summoned.value, players) };
}
