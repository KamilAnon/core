import { clearAttackStat } from "./attack-lifecycle.js";
import { monsterAt } from "../../domain/monster-zones.js";
import type { RuleContext } from "./context.js";
import { replayTargets } from "./attack-assessment.js";
import type { DeclineAttackInput, ReselectAttackTargetInput } from "../../domain/input.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import type { PlayingGameState, PlayerId } from "../../domain/state.js";
import type { TimingPoint } from "../../domain/timeline.js";
import { cardEventReference, createEventGroup, createOperationResult, eventCause } from "../timeline.js";
import { GameRuleError } from "../errors.js";
import { defenderSnapshot } from "./attack-eligibility.js";

export function attackReplayChoices(context: Pick<RuleContext, "cardsById">, state: PlayingGameState, playerId: PlayerId): readonly ReselectAttackTargetInput[] {
  const attack = state.attackContext;
  if (attack?.stage !== "replay_selection" || attack.playerId !== playerId || state.priorityPlayerId !== playerId ||
      attack.eligibilityLost || !attack.replayRequired || attack.replayCondition === undefined ||
      state.quickTiming !== undefined || state.triggerTiming !== undefined || state.pendingEffectResolution !== undefined ||
      state.pendingProgression !== null || (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle")) return [];
  return replayTargets(context, attack, state);
}

export function reselectAttackTarget(context: Pick<RuleContext, "cardsById">, state: PlayingGameState, input: ReselectAttackTargetInput) {
  if (!attackReplayChoices(context, state, input.playerId).some(choice => choice.target.type === input.target.type &&
      (choice.target.type === "player" || (input.target.type === "monster" && choice.target.zoneIndex === input.target.zoneIndex))))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Attack replay target is not currently legal");
  const attack = state.attackContext!;
  const defender = state.players[attack.target.playerId];
  const target = input.target.type === "player" ? { type: "player" as const, playerId: attack.target.playerId }
    : (() => {
        const card = monsterAt(defender, input.target.zoneIndex)!;
        return { type: "monster" as const, playerId: attack.target.playerId, zoneIndex: input.target.zoneIndex,
          card: cardEventReference(card), presentation: card.position === "face_down_defense" ? "face_down" as const : "face_up" as const };
      })();
  const snapshot = defenderSnapshot(state, attack.target.playerId);
  const { replayCondition: _condition, ...rest } = attack;
  return createOperationResult({ ...state, attackContext: { ...rest, stage: "continuing" as const, replayRequired: false,
    defenderSnapshot: snapshot, target: target.type === "player" ? target : { type: "monster" as const, playerId: target.playerId, card: cardObjectIdOf(target.card) } } },
    [createEventGroup([{ type: "attack_target_reselected", declaration: attack.declaration, condition: attack.replayCondition!,
      ...(target.type === "monster" && monsterAt(defender, target.zoneIndex)?.xyzMaterials?.length && { targetHasXyzMaterials: true as const }),
      target, playerId: input.playerId, defenderSnapshot: snapshot, cause: eventCause(input) }])]);
}

export function bindAttackReselection(state: PlayingGameState, points: readonly TimingPoint[]): PlayingGameState {
  const facts = points.flatMap(p => p.eventGroups.flatMap(g => g.events.flatMap(e => e.type === "attack_target_reselected"
    ? [{ event: e, reference: { timingPointId: p.timingPointId, eventGroupId: g.eventGroupId, eventId: e.eventId } }] : [])));
  if (facts.length !== 1 || state.attackContext?.stage !== "continuing" ||
      JSON.stringify(facts[0]!.event.declaration) !== JSON.stringify(state.attackContext.declaration)) throw new Error("Reselection binding requires its actual fact");
  return { ...state, attackContext: { ...state.attackContext, latestReselection: facts[0]!.reference } };
}

export function declineAttack(context: Pick<RuleContext, "cardsById">, state: PlayingGameState, input: DeclineAttackInput): import("../../domain/timeline.js").OperationResult<PlayingGameState> {
  if (attackReplayChoices(context, state, input.playerId).length === 0)
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Only the attacking player may decline an opened replay");
  const { attackContext: attack, ...rest } = clearAttackStat(state);
  return createOperationResult({ ...rest, priorityPlayerId: state.activePlayerId, pendingProgression: null }, [createEventGroup([{
    type: "attack_terminated", declaration: attack!.declaration, reason: "replay_declined", cause: eventCause(input),
  }])]);
}
