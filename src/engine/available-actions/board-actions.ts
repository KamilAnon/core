import { entryProhibited } from "../rules/continuous-influence.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import { canDeclareAttacks, hasAttackerBan } from "../rules/attack-declaration.js";
import { battleStepAllowsAttack, canAttackPlayer, isAttackTargetProtected, hasAttackOpportunity, isAttackBlockedBySummon } from "../rules/attack.js";
import type { GameTimeline } from "../../domain/timeline.js";
import type { PlayerInput } from "../../domain/input.js";
import { getOpponentPlayerId, type MonsterInstance, type PlayingGameState } from "../../domain/state.js";
import { GameRuleError } from "../errors.js";
import { validateManualPositionChange } from "../rules/change-position.js";
import type { RuleContext } from "../rules/context.js";

export function availableSpellTrapSets(context: RuleContext, state: PlayingGameState): readonly PlayerInput[] {
  const player = state.players[state.priorityPlayerId];
  const emptyZones = player.spellTrapZone.flatMap((card, zoneIndex) => card === null ? [zoneIndex] : []);
  return player.hand.flatMap((card) => {
    if (entryProhibited(context, state, card.definitionId)) return [];
    const definition = context.cardsById.get(card.definitionId);
    if (definition?.cardType !== "spell" && definition?.cardType !== "trap") return [];
    if (definition.cardType === "spell" && definition.spellType === "field") return [];
    return emptyZones.map((zoneIndex) => ({ type: "set_spell_trap" as const,
      playerId: state.activePlayerId, cardInstanceId: card.instanceId, zoneIndex }));
  });
}

export function availableFieldSpellSets(
  context: RuleContext,
  state: PlayingGameState,
): readonly PlayerInput[] {
  const player = state.players[state.priorityPlayerId];
  return player.hand.flatMap((card) => {
    if (entryProhibited(context, state, card.definitionId)) return [];
    const definition = context.cardsById.get(card.definitionId);
    return definition?.cardType === "spell" && definition.spellType === "field"
      ? [{ type: "set_field_spell" as const, playerId: state.activePlayerId,
          cardInstanceId: card.instanceId }]
      : [];
  });
}

export function availablePositionChanges(context: RuleContext, state: PlayingGameState): readonly PlayerInput[] {
  return monsterSlots(state.players[state.activePlayerId]).flatMap((monster) => {
    if (monster === null) return [];
    const input = { type: "change_position" as const, playerId: state.activePlayerId,
      monsterId: monster.instanceId };
    try { validateManualPositionChange(state, input, context); return [input]; }
    catch (error) { if (error instanceof GameRuleError) return []; throw error; }
  });
}

export function availableAttacks(context: RuleContext, state: PlayingGameState, timeline: GameTimeline): readonly PlayerInput[] {
  if (!battleStepAllowsAttack(state) || state.turnNumber === 1) return [];
  if (!canDeclareAttacks(context, state)) return [];
  const player = state.players[state.activePlayerId];
  const attackers = monsterSlots(player).filter((card): card is MonsterInstance =>
    card !== null && card.position === "attack" && !isAttackBlockedBySummon(context, state, card) &&
    !hasAttackerBan(context, state, state.activePlayerId, card) && hasAttackOpportunity(context, state, card, timeline));
  const opponentId = getOpponentPlayerId(state.activePlayerId);
  const defenders = monsterSlots(state.players[opponentId]);
  return attackers.flatMap(attacker => {
    const targets = defenders.filter((card): card is MonsterInstance =>
      card !== null && !isAttackTargetProtected(context, state, opponentId, card, attacker));
    const source = { playerId: state.activePlayerId, attackerId: attacker.instanceId };
    const actions: PlayerInput[] = targets.map(target => ({ type: "attack_monster", ...source, targetId: target.instanceId }));
    if (canAttackPlayer(context, attacker, state, opponentId)) actions.push({ type: "attack_player", ...source });
    return actions;
  });
}
