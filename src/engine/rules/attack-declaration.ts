import { isSameCardObject } from "../../domain/card-object.js";
import { liveMonsterStatInputs, currentMonsterAtk } from "../../domain/monster-stat.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import { activeMonsterSources, deckSummonRestriction, hasContinuousInfluence } from "./continuous-influence.js";
import type { MonsterInstance } from "../../domain/state.js";
import { getMonsterCardDefinition } from "./shared.js";
import { getPlayerActionPermission } from "../player-influences.js";
import { equipProhibitsAttackDeclaration } from "../equip.js";
import { getOpponentPlayerId, type PlayingGameState, type PlayerId } from "../../domain/state.js";
import type { RuleContext } from "./context.js";

export function hasMonsterCountAttackBan(
  context: Pick<RuleContext, "cardsById">, state: PlayingGameState, playerId: PlayerId,
): boolean {
  const count = monsterSlots(state.players[playerId]).filter(card => card !== null).length;
  return hasContinuousInfluence(context, state, getOpponentPlayerId(playerId), op =>
    op.type === "prohibit_opponent_attack_by_monster_count" && count >= op.minimum);
}

export function hasRaceAttackBan(
  context: Pick<RuleContext, "cardsById">, state: PlayingGameState, playerId: PlayerId, attacker: MonsterInstance,
): boolean {
  return hasContinuousInfluence(context, state, getOpponentPlayerId(playerId), op =>
    op.type === "prohibit_opponent_attack_by_race" && getMonsterCardDefinition(context, attacker).race === op.race);
}

export function hasAttackerBan(
  context: Pick<RuleContext, "cardsById">, state: PlayingGameState, playerId: PlayerId, attacker: MonsterInstance,
): boolean {
  if (state.players[playerId].currentInfluences.some(({ operation }) =>
    operation.type === "restrict_attack_to_field" &&
    !context.cardsById.get(attacker.definitionId)?.cardFields?.includes(operation.fieldId))) return true;
  // Each ignition oath independently limits this turn's declarations, even for later arrivals.
  if (playerId === state.activePlayerId && state.exclusiveAttackTargets?.some(target => !isSameCardObject(target, attacker))) return true;
  if (state.attackOathSources?.some(source => isSameCardObject(source, attacker))) return true;
  if (deckSummonRestriction(context, state, attacker, "prohibit_deck_summoned_attacks")) return true;
  if (hasRaceAttackBan(context, state, playerId, attacker)) return true;
  if (equipProhibitsAttackDeclaration(state, attacker, context.cardsById)) return true;
  const atk = currentMonsterAtk(getMonsterCardDefinition(context, attacker), attacker.statModifiers,
    liveMonsterStatInputs(context.cardsById, attacker, state.players, playerId));
  for (const controller of [0, 1] as const) {
    if (hasContinuousInfluence(context, state, controller, op =>
      op.type === "prohibit_both_attacks_at_or_above_atk" && atk >= op.minimum)) return true;
    for (const { definition } of activeMonsterSources(context, state, controller)) {
      const minimum = definition.prohibitBothAttacksAtOrAboveAtk;
      if (minimum !== undefined && atk >= minimum) return true;
    }
  }
  return false;
}

export function canDeclareAttacks(context: Pick<RuleContext, "cardsById">, state: PlayingGameState): boolean {
  return getPlayerActionPermission(state, { performingPlayerId: state.activePlayerId, actionType: "attack_declaration" }).allowed &&
    !hasMonsterCountAttackBan(context, state, state.activePlayerId);
}
