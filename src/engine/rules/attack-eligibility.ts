import type { RuleContext } from "./context.js";
import { currentAttacker } from "./attack-assessment.js";
import { canAttackPlayer } from "./attack.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { createEventGroup, createOperationResult } from "../timeline.js";

export function defenderSnapshot(state: PlayingGameState, defenderId: 0 | 1) {
  return monsterSlots(state.players[defenderId]).flatMap(card => card === null ? [] : [cardObjectIdOf(card)])
    .sort((a, b) => `${a.instanceId}:${a.zoneVersion}` < `${b.instanceId}:${b.zoneVersion}` ? -1 : 1);
}

/** Called at actual operation boundaries, before any later action can restore the board. */
export function observeAttackEligibility(state: PlayingGameState, cause: EventCause): OperationResult<PlayingGameState> {
  const attack = state.attackContext;
  if (attack === undefined || attack.eligibilityLost) return createOperationResult(state);
  const attacker = monsterSlots(state.players[attack.playerId]).find(card => card !== null && isSameCardObject(card, attack.attacker));
  if (attacker?.position === "attack") return createOperationResult(state);
  return createOperationResult({ ...state, attackContext: { ...attack, eligibilityLost: true } }, [createEventGroup([{
    type: "attack_eligibility_lost", declaration: attack.declaration, attacker: attack.attacker,
    reason: attacker === undefined ? "attacker_left" : "attacker_not_in_attack_position", cause,
  }])]);
}

type Definitions = Pick<RuleContext, "cardsById">;

export function lostDirectPermission(context: Definitions, before: PlayingGameState, after: PlayingGameState) {
  const attack = before.attackContext;
  if (!attack || attack.target.type !== "player" || attack.replayRequired || !attack.defenderSnapshot.length) return false;
  const attacker = currentAttacker(attack, before.players);
  const current = currentAttacker(attack, after.players);
  return !!attacker && !!current && canAttackPlayer(context, attacker, before, attack.target.playerId) &&
    !canAttackPlayer(context, current, after, attack.target.playerId);
}

export function observeAttackState(state: PlayingGameState, cause: EventCause,
  establishment?: { context: Definitions; before: PlayingGameState }): OperationResult<PlayingGameState> {
  const eligibility = observeAttackEligibility(state, cause);
  if (eligibility.value.attackContext === undefined || eligibility.value.attackContext.eligibilityLost) return eligibility;
  const attack = eligibility.value.attackContext;
  if (attack.replayRequired) return createOperationResult(state);
  const currentDefenders = defenderSnapshot(state, attack.target.playerId);
  if (currentDefenders.length === attack.defenderSnapshot.length &&
      currentDefenders.every((card, index) => isSameCardObject(card, attack.defenderSnapshot[index]!)) &&
      !(establishment && lostDirectPermission(establishment.context, establishment.before, state)))
    return createOperationResult(state);
  return createOperationResult({ ...state, attackContext: { ...attack, replayRequired: true } }, [createEventGroup([{
      type: "attack_replay_required", declaration: attack.declaration,
      roundStart: attack.latestReselection ?? attack.declaration,
      defenderSnapshot: attack.defenderSnapshot, currentDefenders, cause,
    }])]);
}
