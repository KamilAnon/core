import { monsterSlots } from "../../domain/monster-zones.js";
import { defenderSnapshot } from "./attack-eligibility.js";
import type { AttackPlayerInput } from "../../domain/input.js";
import { getOpponentPlayerId, type PlayingGameState } from "../../domain/state.js";
import type { GameTimeline, OperationResult } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { createEventGroup, createOperationResult, eventCause } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { canAttackPlayer, recordAttack, validateAttackTiming } from "./attack.js";
import { activePlayer } from "./shared.js";

export function declarePlayerAttack(
  context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState,
  input: AttackPlayerInput,
  timeline?: GameTimeline,
): OperationResult<PlayingGameState> {
  const attacker = validateAttackTiming(context, state, input.attackerId, timeline);
  const attackerPlayer = activePlayer(state);
  const defenderId = getOpponentPlayerId(attackerPlayer.id);
  const defenderPlayer = state.players[defenderId];
  if (!canAttackPlayer(context, attacker, state, defenderId)) {
    throw new GameRuleError("DIRECT_ATTACK_BLOCKED", `Player ${defenderId} cannot be attacked directly`);
  }
  return createOperationResult(recordAttack(state, attacker), [
    createEventGroup([{
      type: "attack_declared",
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
      zoneIndex: monsterSlots(attackerPlayer).findIndex(
        (monster) => monster?.instanceId === attacker.instanceId,
      ),
      target: { type: "player", playerId: defenderId },
    }]),

  ]);
}
