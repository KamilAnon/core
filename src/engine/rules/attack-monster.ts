import { readMonsterStat } from "../../domain/monster-stat.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import { defenderSnapshot } from "./attack-eligibility.js";
import type { AttackMonsterInput } from "../../domain/input.js";
import { getOpponentPlayerId, type PlayingGameState } from "../../domain/state.js";
import type { GameTimeline, OperationResult } from "../../domain/timeline.js";
import { createEventGroup, createOperationResult, eventCause } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { GameRuleError } from "../errors.js";
import { isAttackTargetProtected, recordAttack, validateAttackTiming } from "./attack.js";
import { activePlayer, findControlledMonster } from "./shared.js";

export function declareMonsterAttack(
  context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState,
  input: AttackMonsterInput,
  timeline?: GameTimeline,
): OperationResult<PlayingGameState> {
  const attacker = validateAttackTiming(context, state, input.attackerId, timeline);
  const attackerPlayer = activePlayer(state);
  const defenderPlayer = state.players[getOpponentPlayerId(attackerPlayer.id)];
  const target = findControlledMonster(defenderPlayer, input.targetId, "TARGET_NOT_OPPONENT_MONSTER");
  if (isAttackTargetProtected(context, state, defenderPlayer.id, target, attacker))
    throw new GameRuleError("ATTACK_DECLARATION_PROHIBITED", "The selected monster is protected from attacks");
  const attackerZoneIndex = monsterSlots(attackerPlayer).findIndex(card => card?.instanceId === attacker.instanceId);
  const targetZoneIndex = monsterSlots(defenderPlayer).findIndex(card => card?.instanceId === target.instanceId);
  const targetAtk = readMonsterStat(context.cardsById, state.players, target, "atk", "current");
  const attackerAtk = readMonsterStat(context.cardsById, state.players, attacker, "atk", "current");
  const attackDeclaration = createOperationResult<PlayingGameState>(recordAttack(state, attacker), [createEventGroup([{
    type: "attack_declared",
    ...(target.xyzMaterials?.length && { targetHasXyzMaterials: true as const }),
    ...(targetAtk.status === "value" && attackerAtk.status === "value" && targetAtk.value > attackerAtk.value &&
      { targetAtkHigher: true as const }),
    defenderSnapshot: defenderSnapshot(state, defenderPlayer.id),
    attackOpportunityConsumed: true, turnNumber: state.turnNumber,
    cause: eventCause(input),
    attacker: {
      instanceId: attacker.instanceId,
      zoneVersion: attacker.zoneVersion,
      definitionId: attacker.definitionId,
      ownerId: attacker.ownerId,
    },
    playerId: attackerPlayer.id,
    zoneIndex: attackerZoneIndex,
    target: {
      type: "monster",
      presentation: target.position === "face_down_defense" ? "face_down" : "face_up",
      card: {
        instanceId: target.instanceId,
        zoneVersion: target.zoneVersion,
        definitionId: target.definitionId,
        ownerId: target.ownerId,
      },
      playerId: defenderPlayer.id,
      zoneIndex: targetZoneIndex,
    },
  }])]);
  return attackDeclaration;
}
