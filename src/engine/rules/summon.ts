import { isSameCardObject } from "../../domain/card-object.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import { getOpponentPlayerId, type MonsterInstance, type PlayerId, type PlayingGameState } from "../../domain/state.js";
import type { RuleContext } from "./context.js";
import { activeMonsterSources } from "./continuous-influence.js";

export function matchesSummonMonsterDistribution(state: PlayingGameState,
  condition: "controller_has_no_monsters" | "only_opponent_has_monsters") {
  if (monsterSlots(state.players[state.activePlayerId]).some(card => card !== null)) return false;
  return condition === "controller_has_no_monsters" ||
    monsterSlots(state.players[getOpponentPlayerId(state.activePlayerId)]).some(card => card !== null);
}

export function recordHandProcedureUsage(context: RuleContext, state: PlayingGameState,
  definitionId: number, effectId: number): PlayingGameState {
  const effect = context.cardsById.get(definitionId)?.effects?.find(e => e.effectId === effectId);
  const limit = effect && "effectType" in effect && effect.effectType === "unclassified" ? effect.duelLimit : undefined;
  return limit ? {
    ...state,
    cardNameEffectDuelUsages: [...(state.cardNameEffectDuelUsages ?? []),
      { playerId: state.activePlayerId, cardDefinitionId: definitionId, usageGroupId: limit.usageGroupId }],
  } : state;
}

export function normalTributeField(state: PlayingGameState) {
  const playerId = state.immediateTribute?.playerId ?? state.activePlayerId;
  const controllers = state.immediateTribute?.permission.allowOpponent ? [playerId, getOpponentPlayerId(playerId)] : [playerId];
  return controllers.flatMap(previousControllerId =>
    monsterSlots(state.players[previousControllerId]).flatMap((card, previousZoneIndex) =>
      card ? [{ card, previousControllerId, previousZoneIndex, previousZone: "monster_zone" as const }] : []));
}

type TributePurpose = "normal_summon" | "activation_cost" | "ritual_summon" | "effect_resolution";

export function canTribute(cardsById: RuleContext["cardsById"] | undefined, state: PlayingGameState,
  playerId: PlayerId, monster: MonsterInstance, purpose: TributePurpose) {
  if (monster.temporaryControl?.restrictions?.cannotTribute) return false;
  if (purpose === "normal_summon" && monster.noTributeSummonOnCreationTurn &&
      state.summonedMonsterIdsThisTurn.includes(monster.instanceId)) return false;
  if (!cardsById?.get(monster.definitionId)?.effects?.some(effect => "influence" in effect &&
      effect.influence.type === "prohibit_self_tribute" && effect.influence.except !== purpose)) return true;
  for (const { source } of activeMonsterSources({ cardsById }, state, playerId)) {
    if (isSameCardObject(source, monster)) return false;
  }
  return true;
}

export type TributeCount = 0 | 1 | 2;

export function requiredTributes(level: number): TributeCount {
  if (level <= 4) return 0;
  if (level <= 6) return 1;
  return 2;
}
