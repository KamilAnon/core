import { summoningPlayer } from "./summon-success.js";
import { monsterSlots } from "../domain/monster-zones.js";
import { meetsEmptyZoneCondition } from "./activation-condition.js";
import { damageStepAllowsEffectActivation } from "./damage-effect-eligibility.js";
import type { PhaseTriggerMonsterEffect } from "../domain/card.js";
import type { TimingPoint } from "../domain/timeline.js";
import { cardObjectIdOf, isSameCardObject } from "../domain/card-object.js";
import type { CardInstance, MonsterInstance, PlayerId, PlayingGameState } from "../domain/state.js";
import type { RuleContext } from "./rules/context.js";
import { currentMonsterName } from "./rules/continuous-influence.js";
import { phaseTriggerUsageAvailable } from "./rules/phase-trigger-usage.js";

export function recordPhaseTriggerFacts(state: PlayingGameState, points: readonly TimingPoint[]): PlayingGameState {
  let counts: [number, number] | undefined;
  let participants = state.battleParticipantsThisTurn;
  let summons = state.selfNormalSummonsThisTurn;
  let winners = state.battleDestroyersThisTurn;
  let objects = state.normalSummonedOrFlippedThisTurn;
  for (const point of points) for (const group of point.eventGroups) for (const event of group.events) {
    if (event.type === "monster_normal_summoned" || event.type === "monster_special_summoned") {
      const player = event.type === "monster_special_summoned" ? summoningPlayer(event) : event.playerId;
      counts ??= state.summonedMonsterCountsThisTurn ? [...state.summonedMonsterCountsThisTurn] : [0, 0];
      counts[player]++;
    }
    if (event.type === "battle_damage_calculated" && event.result.combatants) {
      const { attacker, target } = event.result.combatants;
      for (const card of target.type === "monster" ? [attacker.card, target.card] : [attacker.card]) {
        if (!participants?.some(id => isSameCardObject(id, card)))
          participants = [...participants ?? [], cardObjectIdOf(card)];
      }
    }
    // A return creates a new object. Setting instead invalidates the same object's battle.
    if (participants?.length && event.type === "battle_position_changed" && event.to === "face_down_defense")
      participants = participants.filter(id => !isSameCardObject(id, event.card));
    if (event.type === "monster_normal_summoned" && event.summonProvenance?.tributeOption.type === "self_effect")
      summons = [...summons ?? [], cardObjectIdOf(event.card)];
    if (event.type === "battle_position_changed" && event.to === "face_down_defense") {
      winners = winners?.filter(id => !isSameCardObject(id, event.card));
      summons = summons?.filter(id => !isSameCardObject(id, event.card));
    }
    if ((winners?.length || summons?.length) && event.type === "card_moved") {
      // Only a rule return can restore the record from banishment. A new summon cannot.
      const { fromObject: from, toObject: to } = event;
      const carry = event.method === "move" && (from.zone === "monster_zone" && to.zone === "banished" ||
        from.zone === "banished" && to.zone === "monster_zone" && event.movementCause === "rule");
      const follow = (id: typeof from.objectId) => !isSameCardObject(id, from.objectId) ? [id] : carry ? [to.objectId] : [];
      winners = winners?.flatMap(follow);
      summons = summons?.flatMap(follow);
    }
    if (event.type !== "monster_normal_summoned" &&
        !(event.type === "battle_position_changed" && event.from === "face_down_defense")) continue;
    if (!objects?.some(id => isSameCardObject(id, event.card)))
      objects = [...objects ?? [], cardObjectIdOf(event.card)];
  }
  if (counts) state = { ...state, summonedMonsterCountsThisTurn: counts };
  if (summons && summons !== state.selfNormalSummonsThisTurn) state = { ...state, selfNormalSummonsThisTurn: summons };
  if (participants && participants !== state.battleParticipantsThisTurn) state = { ...state, battleParticipantsThisTurn: participants };
  if (winners && winners !== state.battleDestroyersThisTurn) state = { ...state, battleDestroyersThisTurn: winners };
  return !objects || objects === state.normalSummonedOrFlippedThisTurn ? state
    : { ...state, normalSummonedOrFlippedThisTurn: objects };
}

export function phaseTriggerActivationEligible(
  context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState,
  playerId: PlayerId,
  source: CardInstance | MonsterInstance,
  effect: PhaseTriggerMonsterEffect,
  declarationId = source.definitionId,
): boolean {
  if (state.pendingProgression === null || (effect.optional && state.phase === "battle"))
    return phaseActivationReady(context, state, playerId, source, effect, declarationId);
  return optionalPhasePassEligible(context, state, playerId, source, effect, declarationId);
}

export function optionalPhasePassEligible(
  context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState,
  playerId: PlayerId,
  source: CardInstance | MonsterInstance,
  effect: PhaseTriggerMonsterEffect,
  declarationId = source.definitionId,
): boolean {
  return (state.phase === "end" || state.phase === "standby") && state.pendingProgression === "next_phase" &&
    state.activePlayerId !== playerId && state.mandatoryPhaseActionWindow === undefined &&
    state.handAdjustment === undefined && effect.optional && effect.phaseCondition.battleStep === undefined &&
    phaseActivationReady(context, state, playerId, source, effect, declarationId);
}

function phaseActivationReady(
  context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState,
  playerId: PlayerId,
  source: CardInstance | MonsterInstance,
  effect: PhaseTriggerMonsterEffect,
  declarationId = source.definitionId,
): boolean {
  return damageStepAllowsEffectActivation(state, effect) && state.phaseLifecycle === "open" &&
    state.triggerTiming === undefined &&
    state.quickTiming === undefined &&
    state.pendingEffectResolution === undefined &&
    (state.chainLifecycle === undefined || state.chainLifecycle.status === "idle") &&
    state.priorityPlayerId === playerId &&
    matchesPhaseCondition(context, state, playerId, source, effect) &&
    phaseUsageAvailable(state, playerId, source, effect, declarationId);
}

function selfBanishmentDue(
  turnNumber: number,
  entry: NonNullable<PlayingGameState["selfBanishments"]>[number],
  condition: PhaseTriggerMonsterEffect["phaseCondition"],
): boolean {
  if (condition.sameTurnAsBanishment) return turnNumber === entry.turnNumber;
  // A specified player's next turn is filtered by turn ownership and ledger expiry.
  if (condition.turn !== "either") return turnNumber > entry.turnNumber;
  const dueTurn = entry.remainingPhases.includes(condition.phase) ? entry.turnNumber : entry.turnNumber + 1;
  return turnNumber === dueTurn;
}

function matchesPhaseCondition(
  context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState,
  playerId: PlayerId,
  source: CardInstance | MonsterInstance,
  effect: PhaseTriggerMonsterEffect,
): boolean {
  const condition = effect.phaseCondition;
  const player = state.players[playerId];
  if (effect.activationAndResolutionCondition && !meetsEmptyZoneCondition(context, player, effect.activationAndResolutionCondition)) return false;
  if (condition.afterBattleThisTurn &&
      !state.battleParticipantsThisTurn?.some(id => isSameCardObject(id, source))) return false;
  if (condition.afterDestroyingMonsterByBattleThisTurn &&
      !state.battleDestroyersThisTurn?.some(id => isSameCardObject(id, source))) return false;
  if (condition.afterSelfNormalSummonThisTurn !== undefined) {
    const option = "position" in source && source.normalSummonProvenance?.tributeOption;
    if (!option || option.type !== "self_effect" || option.effectId !== condition.afterSelfNormalSummonThisTurn ||
        !state.selfNormalSummonsThisTurn?.some(id => isSameCardObject(id, source))) return false;
  }
  if (condition.afterNormalSummonOrFlipThisTurn &&
      !state.normalSummonedOrFlippedThisTurn?.some(id => isSameCardObject(id, source))) return false;
  if (condition.noFaceUpSameName && monsterSlots(player).some(card =>
    card && card.position !== "face_down_defense" && currentMonsterName(context, state, playerId, card) === source.definitionId)) return false;
  const matchesSource = effect.activationLocation === "banished"
    ? state.selfBanishments?.some(entry => entry.playerId === playerId &&
        selfBanishmentDue(state.turnNumber, entry, condition) &&
        entry.effectId === condition.afterSelfBanishment && isSameCardObject(entry.sourceObjectId, source))
    : effect.activationLocation === "graveyard"
    ? condition.afterSelfTributeNegation === undefined || state.tributeNegationsThisTurn?.some(entry => entry.effectId === condition.afterSelfTributeNegation &&
        isSameCardObject(entry.sourceObjectId, source))
    : "position" in source && source.position !== "face_down_defense" &&
        (condition.sourcePosition === undefined || condition.sourcePosition === source.position);
  return !!matchesSource && condition.phase === state.phase &&
    (condition.battleStep === undefined || condition.battleStep === state.battleStep) &&
    (condition.turn === "either" || (condition.turn === "self") === (state.activePlayerId === playerId));
}
function phaseUsageAvailable(state: PlayingGameState, playerId: PlayerId, source: CardInstance | MonsterInstance, effect: PhaseTriggerMonsterEffect, declarationId: number): boolean {
  const limit = effect.turnLimit;
  if (limit === undefined) return phaseTriggerUsageAvailable(state, source, effect);
  return (state.cardNameEffectTurnUsages ?? []).filter(entry => entry.playerId === playerId &&
    entry.turnNumber === state.turnNumber && entry.cardDefinitionId === declarationId &&
    entry.usageGroupId === limit.usageGroupId).every(entry => entry.uses < limit.maximumUsesPerTurn);
}
