import { hasNormalGeminiIdentity, monsterCountAllowance } from "./continuous-influence.js";
import { ordinarySummonAvailable } from "./additional-summon.js";
import { offerSummonResponse } from "./summon-response.js";
import { emptyMainMonsterIndices, locateMonsterObject, monsterAt, withMonsterAt } from "../../domain/monster-zones.js";
import { settleEquipment } from "../equip.js";
import type { SummonMonsterInput } from "../../domain/input.js";
import type { NormalSummonProvenance } from "../../domain/normal-summon.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import type { CardInstance, PlayingGameState } from "../../domain/state.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import { GameRuleError } from "../errors.js";
import { routeCardsToOwnersGraveyards } from "../graveyard.js";
import type { GameTimeline, OperationResult, TimingPointDraft } from "../../domain/timeline.js";
import { cardEventReference, combineOperationResults, createEventGroup, createOperationResult, eventCause } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { phaseAllows } from "./phase-capabilities.js";
import {
  activePlayer,
  continueCurrentPhase, replacePlayer,
  getMonsterCardDefinition,
} from "./shared.js";
import { canTribute, normalTributeField, recordHandProcedureUsage } from "./summon.js";
import { geminiSummonOptions, getNormalSummonOptions } from "./normal-summon-options.js";

export function applySummonMonsterRule(
  context: RuleContext,
  state: PlayingGameState,
  input: SummonMonsterInput,
  timeline: GameTimeline = { schemaVersion: 4, timingPoints: [] },
): OperationResult<PlayingGameState> {
  if (!phaseAllows(state.phase, "summon")) {
    throw new GameRuleError(
      "ACTION_NOT_ALLOWED_IN_PHASE",
      "Monsters can only be summoned during a Main Phase",
    );
  }
  if (
    !state.immediateTribute && !ordinarySummonAvailable(context, state) && input.summonProvenance?.resource.type !== "additional"
  ) {
    throw new GameRuleError(
      "SUMMON_LIMIT_REACHED",
      "Normal Summon limit reached for this turn",
    );
  }

  const { cardInstanceId, zoneIndex, tributeIds } = input;
  const maximumZoneIndex = context.ruleset.zones.monster.slots - 1;
  if (!Number.isInteger(zoneIndex) || zoneIndex < 0 || zoneIndex > maximumZoneIndex) {
    throw new GameRuleError(
      "ZONE_INDEX_OUT_OF_RANGE",
      `Monster-zone index must be between 0 and ${maximumZoneIndex}: ${zoneIndex}`,
    );
  }

  const player = state.players[state.immediateTribute?.playerId ?? state.activePlayerId];
  const fieldCard = monsterAt(player, zoneIndex);
  if (fieldCard?.instanceId === cardInstanceId) {
    const option = geminiSummonOptions(context, state, zoneIndex).find(o => o.position === input.position &&
      (!input.summonProvenance || isSameSummonProvenance(o.provenance, input.summonProvenance)));
    if (!option || tributeIds.length || input.position === "face_down_defense")
      throw new GameRuleError("SUMMON_OPTION_NOT_AVAILABLE", "Gemini Summon unavailable");
    const paid = spendSummon(state, option.provenance);
    const attempt = { method: "normal" as const, card: cardEventReference(fieldCard), zoneIndex,
      position: input.position, provenance: option.provenance };
    const waiting = offerSummonResponse(context, paid, timeline, attempt);
    return waiting ? createOperationResult(waiting, []) : completeGeminiSummon(context, paid, attempt);
  }
  const handIndex = player.hand.findIndex((card) => card.instanceId === cardInstanceId);
  if (handIndex === -1) {
    throw new GameRuleError(
      "CARD_NOT_IN_HAND",
      `Card instance is not in player ${player.id}'s hand: ${cardInstanceId}`,
    );
  }
  const card = player.hand[handIndex];
  if (card === undefined) throw new Error("Hand index invariant violated");

  getMonsterCardDefinition(context, card);
  const summonProvenance: NormalSummonProvenance = input.summonProvenance ?? {
    resource: { type: "default" },
    form: input.position === "face_down_defense" ? "set" : "summon",
    tributeOption: { type: "standard" },
    positionPermission: { type: "default" },
  };
  const option = getNormalSummonOptions(context, state, card).find((candidate) =>
    candidate.position === input.position &&
    isSameSummonProvenance(candidate.provenance, summonProvenance)
  );
  if (option === undefined) {
    throw new GameRuleError(
      "SUMMON_OPTION_NOT_AVAILABLE",
      "The selected Normal Summon option is not currently available",
    );
  }
  const tributeCount = option.requiredTributes;
  if (tributeIds.length !== tributeCount) {
    throw new GameRuleError(
      "INCORRECT_TRIBUTE_COUNT",
      `This monster requires ${tributeCount} tribute(s), received ${tributeIds.length}`,
    );
  }
  if (new Set(tributeIds).size !== tributeIds.length) {
    throw new GameRuleError("DUPLICATE_TRIBUTE", "The same monster cannot be tributed twice");
  }

  const tributeIdSet = new Set(tributeIds);
  const tributes = normalTributeField(state).filter(({ card }) => tributeIdSet.has(card.instanceId));
  if (tributes.length !== tributeIds.length)
    throw new GameRuleError("TRIBUTE_NOT_CONTROLLED", "No permission to tribute that monster");
  if (tributes.some(({ card, previousControllerId }) =>
      !canTribute(context.cardsById, state, previousControllerId, card, "normal_summon")))
    throw new GameRuleError("SUMMON_OPTION_NOT_AVAILABLE", "Monster cannot be tributed for a Normal Summon");

  const released = tributes.flatMap(t => t.previousControllerId === player.id ? [t.card] : []);
  if (state.immediateTribute?.permission.allowOpponent && 1 - released.length > monsterCountAllowance(context, state, player.id))
    throw new GameRuleError("SUMMON_OPTION_NOT_AVAILABLE", "Exceeds the permitted monster count");
  if (!emptyMainMonsterIndices(player, released).includes(zoneIndex)) {
    throw new GameRuleError(
      "MONSTER_ZONE_OCCUPIED",
      `Player ${player.id}'s monster zone ${zoneIndex} remains occupied after tributes`,
    );
  }

  const graveyardResult = routeCardsToOwnersGraveyards(
    state.players, tributes,
    eventCause(input),
    { method: "tribute", cause: "summon_procedure" }, context,
  );
  const tributeGroups = [...graveyardResult.eventGroups];
  // A negation window already commits the declared summon resource.
  const paid = settleEquipment({ ...spendSummon(state, summonProvenance), players: graveyardResult.value }, tributeGroups);
  if (!state.immediateTribute && summonProvenance.form === "summon" && input.position !== "face_down_defense") {
    const waiting = offerSummonResponse(context, paid, timeline, {
      method: "normal", card, handIndex, zoneIndex, position: input.position, provenance: summonProvenance,
      ...(tributeGroups.length && { tributePoint: timeline.timingPoints.length }),
    });
    if (waiting) return createOperationResult(waiting, tributeGroups);
  }
  const completed = completeNormalSummon(context, paid, input, card, handIndex, summonProvenance);
  return combineOperationResults(completed.value, { ...graveyardResult, eventGroups: tributeGroups }, completed);
}

function spendSummon(state: PlayingGameState, provenance: NormalSummonProvenance): PlayingGameState {
  if (provenance.resource.type === "after_effect") {
    const { immediateTribute, ...rest } = state;
    return { ...rest, priorityPlayerId: state.pendingEffectResolution?.activatingPlayerId ?? state.activePlayerId };
  }
  if (provenance.resource.type === "additional") return { ...state, additionalSummonUsedThisTurn: true };
  if (!state.hasSummonedThisTurn) return { ...state, hasSummonedThisTurn: true };
  return { ...state, ordinarySummonsBeyondFirst: (state.ordinarySummonsBeyondFirst ?? 0) + 1 };
}

/** Check continuity before the next Link, including a cover undone within one resolution. */
export function interruptFieldSummon(context: RuleContext, state: PlayingGameState,
  points: readonly TimingPointDraft[]): PlayingGameState {
  const attempt = state.pendingSummon;
  if (attempt?.method === "flip") {
    const host = locateMonsterObject(state.players, attempt.card)?.monster;
    if (host && host.position !== "face_down_defense" &&
        !points.some(point => point.eventGroups.some(group => group.events.some(event =>
          event.type === "battle_position_changed" && event.to === "face_down_defense" &&
          isSameCardObject(event.card, attempt.card))))) return state;
  } else {
    // Losing Gemini identity does not refund the paid summon resource.
    if (attempt?.method !== "normal" || attempt.handIndex !== undefined ||
        hasNormalGeminiIdentity(context, state, state.activePlayerId, attempt.card)) return state;
  }
  const { pendingSummon, ...rest } = state;
  return rest;
}

export function completeGeminiSummon(context: RuleContext, paid: PlayingGameState,
  attempt: Extract<NonNullable<PlayingGameState["pendingSummon"]>, { method: "normal" }>): OperationResult<PlayingGameState> {
  const player = activePlayer(paid);
  const { zoneIndex, position, provenance } = attempt;
  const card = monsterAt(player, zoneIndex);
  if (!card || !isSameCardObject(card, attempt.card)) throw Error("Gemini Summon object changed");
  const updated = withMonsterAt(player, zoneIndex, { ...card, geminiSummoned: true, normalSummonProvenance: provenance });
  const next = continueCurrentPhase(paid, replacePlayer(paid.players, updated));
  const summoned = new Set(paid.summonedMonsterIdsThisTurn).add(card.instanceId);
  const input: SummonMonsterInput = { type: "summon_monster", playerId: player.id, cardInstanceId: card.instanceId,
    zoneIndex, position, tributeIds: [], summonProvenance: provenance };
  const groups = [
    createEventGroup([{ type: "monster_normal_summoned", cause: eventCause(input), card: cardEventReference(card),
      playerId: player.id, zoneIndex, position, summonProvenance: provenance }]),
  ];
  const completed = { ...next, summonedMonsterIdsThisTurn: [...summoned] };
  return createOperationResult(settleEquipment(completed, groups, context, paid), groups);
}

export function completeNormalSummon(context: RuleContext, paid: PlayingGameState, input: SummonMonsterInput, card: CardInstance,
  handIndex: number, summonProvenance: NormalSummonProvenance): OperationResult<PlayingGameState> {
  const player = summonProvenance.resource.type === "after_effect" ? paid.players[input.playerId] : activePlayer(paid);
  const { zoneIndex } = input;
  const summoned = moveCardObject(
    paid.players,
    { objectId: cardObjectIdOf(card), playerId: player.id, zone: "hand", zoneIndex: handIndex },
    { playerId: player.id, zone: "monster_zone", zoneIndex, position: input.position,
      normalSummonProvenance: summonProvenance },
  );
  const option = summonProvenance.tributeOption;
  const used = option.type === "self_effect"
    ? recordHandProcedureUsage(context, paid, card.definitionId, option.effectId) : paid;
  const nextState = continueCurrentPhase(used, summoned.players);
  const value: PlayingGameState = {
    ...nextState,
    summonedMonsterIdsThisTurn: [
      ...paid.summonedMonsterIdsThisTurn,
      card.instanceId,
    ],
  };
  return createOperationResult(value, [
    createEventGroup([cardMovedEvent({
      movement: summoned.movement, cause: eventCause(input), method: "move",
      movementCause: "summon_procedure",
    })]),
    createEventGroup([summonProvenance.form === "summon" ? {
      type: "monster_normal_summoned",
      cause: eventCause(input),
      card: cardEventReference(summoned.movement.toObject.card),
      playerId: player.id,
      zoneIndex,
      position: input.position === "face_down_defense" ? "attack" : input.position,
      summonProvenance,
    } : {
      type: "monster_set",
      cause: eventCause(input),
      card: cardEventReference(summoned.movement.toObject.card),
      playerId: player.id,
      zoneIndex,
      position: "face_down_defense",
      summonProvenance,
    }]),
  ]);
}

function isSameSummonProvenance(
  first: NormalSummonProvenance,
  second: NormalSummonProvenance,
): boolean {
  if (first.resource.type !== second.resource.type) return false;
  if (first.resource.type === "additional" && second.resource.type === "additional" &&
      (first.resource.grantIndex !== second.resource.grantIndex ||
       first.resource.sourceDefinitionId !== second.resource.sourceDefinitionId)) return false;
  return first.form === second.form &&
    isSameProvenanceChoice(first.tributeOption, second.tributeOption) &&
    isSameProvenanceChoice(first.positionPermission, second.positionPermission);
}

function isSameProvenanceChoice(
  first: NormalSummonProvenance["tributeOption"] | NormalSummonProvenance["positionPermission"],
  second: NormalSummonProvenance["tributeOption"] | NormalSummonProvenance["positionPermission"],
): boolean {
  if (first.type !== second.type) return false;
  if (first.type === "self_effect" && second.type === "self_effect") return first.effectId === second.effectId;
  if (first.type !== "continuous_effect" || second.type !== "continuous_effect") return true;
  return first.sourceObjectId.instanceId === second.sourceObjectId.instanceId &&
    first.sourceObjectId.zoneVersion === second.sourceObjectId.zoneVersion &&
    first.sourceDefinitionId === second.sourceDefinitionId && first.effectId === second.effectId;
}
