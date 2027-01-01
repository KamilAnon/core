import { monsterSlots } from "../../domain/monster-zones.js";
import type { RuleContext } from "./context.js";
import type { ReselectAttackTargetInput } from "../../domain/input.js";
import { canAttackPlayer, isAttackTargetProtected } from "./attack.js";
import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import type { MonsterInstance, PlayerId, Players, PlayingGameState } from "../../domain/state.js";

export type AttackTarget =
  | { readonly type: "monster"; readonly playerId: PlayerId; readonly card: CardObjectId }
  | { readonly type: "player"; readonly playerId: PlayerId };

export interface AttackObservation {
  readonly attacker: CardObjectId;
  readonly playerId: PlayerId;
  readonly target: AttackTarget;
  readonly eligibilityLost: boolean;
  readonly replayRequired?: boolean;
}

export type AttackAssessment = { readonly kind: "continue" } | { readonly kind: "replay" } |
  { readonly kind: "terminate"; readonly reason: "attacker_ineligible" | "original_target_missing" | "all_targets_protected" | "direct_attack_blocked" | "battle_phase_ended" };

export function currentAttacker(attack: AttackObservation, players: Players): MonsterInstance | undefined {
  if (attack.eligibilityLost) return undefined;
  return monsterSlots(players[attack.playerId]).find((card): card is MonsterInstance =>
    card?.position === "attack" && isSameCardObject(card, attack.attacker));
}

/** Read-only assessment of the already observed attack conclusion. */
export function assessAttack(attack: AttackObservation, state: PlayingGameState, context: Pick<RuleContext, "cardsById">): AttackAssessment {
  const attacker = currentAttacker(attack, state.players);
  if (!attacker) {
    return { kind: "terminate", reason: "attacker_ineligible" };
  }
  if (!attack.replayRequired) return { kind: "continue" };
  if (replayTargets(context, attack, state).length) return { kind: "replay" };
  return { kind: "terminate", reason: monsterSlots(state.players[attack.target.playerId]).some(Boolean)
    ? "all_targets_protected" : "direct_attack_blocked" };
}

/** Independent of whether selection has opened. */
export function replayTargets(context: Pick<RuleContext, "cardsById">, attack: AttackObservation, state: PlayingGameState): readonly ReselectAttackTargetInput[] {
  const attacker = currentAttacker(attack, state.players);
  const playerId = attack.playerId;
  if (!attacker) return [];
  const defender = state.players[attack.target.playerId];
  const targets: ReselectAttackTargetInput[] = monsterSlots(defender).flatMap((card, zoneIndex) =>
    card === null || isAttackTargetProtected(context, state, defender.id, card, attacker) ? [] : [
    { type: "reselect_attack_target" as const, playerId, target: { type: "monster" as const, zoneIndex } },
  ]);
  if (canAttackPlayer(context, attacker, state, defender.id))
    targets.push({ type: "reselect_attack_target", playerId, target: { type: "player" } });
  return targets;
}
