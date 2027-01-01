import { freezeHostEquipment } from "../battle-participant.js";
import { locateMonsterObject, monsterAt, monsterSlots, withMonsterAt } from "../../domain/monster-zones.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import type { RuleContext } from "./context.js";
import type { AttackContext } from "../../domain/attack-context.js";
import type { PlayingGameState, PlayerId } from "../../domain/state.js";
import type { DomainEvent, EventCause, OperationResult, TimingPoint } from "../../domain/timeline.js";
import { createEventGroup, createOperationResult } from "../timeline.js";
import { GameRuleError } from "../errors.js";
import type { AttackAssessment } from "./attack-assessment.js";

function committedFact<T extends DomainEvent["type"]>(points: readonly TimingPoint[], type: T) {
  const matches = points.flatMap(p => p.eventGroups.flatMap(g => g.events.flatMap(e => e.type === type
    ? [{ event: e as Extract<DomainEvent, { type: T }>, reference: { timingPointId: p.timingPointId, eventGroupId: g.eventGroupId, eventId: e.eventId } }] : [])));
  if (matches.length !== 1) throw new Error(`Expected one committed ${type} responsibility`);
  return matches[0]!;
}

/** The marker identifies a declaration, never a captured ATK. */
export function clearAttackStat(state: PlayingGameState) {
  const attack = state.attackContext ?? state.battleContinuation;
  const located = attack && locateMonsterObject(state.players, attack.attacker);
  if (!located || located.monster.attackStatPoint === undefined) return state;
  const { playerId, zoneIndex, monster } = located;
  const { attackStatPoint: _point, ...rest } = monster;
  return { ...state, players: { ...state.players, [playerId]: withMonsterAt(state.players[playerId], zoneIndex, rest) } };
}

/** Binds only an actually committed declaration. Never predicts timeline IDs. */
export function bindDeclaredAttack(state: PlayingGameState, points: readonly TimingPoint[], context?: Pick<RuleContext, "cardsById">): PlayingGameState {
  const { event, reference } = committedFact(points, "attack_declared");
  if (state.attackContext !== undefined || event.playerId !== state.activePlayerId ||
      !state.attackedMonsterIds.includes(event.attacker.instanceId)) throw new Error("Invalid declaration binding");
  const definition = context?.cardsById.get(event.attacker.definitionId);
  if (definition?.cardType === "monster" && definition.halveOriginalAtkWhileAttacking) {
    const player = state.players[event.playerId];
    const host = monsterAt(player, event.zoneIndex)!;
    state = { ...state, players: { ...state.players, [event.playerId]: withMonsterAt(player, event.zoneIndex,
      { ...host, attackStatPoint: reference.timingPointId }) } };
  }
  return { ...state, attackContext: { stage: "declaration_response", declaration: reference,
    playerId: event.playerId, attacker: cardObjectIdOf(event.attacker), eligibilityLost: false, defenderSnapshot: event.defenderSnapshot ?? (() => { throw new Error("Active declaration requires its snapshot"); })(), replayRequired: false,
    target: event.target.type === "monster"
      ? { type: "monster", playerId: event.target.playerId, card: cardObjectIdOf(event.target.card) }
      : event.target } };
}

export function attackCause(attack: AttackContext): EventCause {
  return { source: "battle", declaration: attack.declaration, playerId: attack.playerId };
}

export function closeDeclarationWindow(state: PlayingGameState, reason: "passed" | "chain_completed"): OperationResult<PlayingGameState> {
  const attack = state.attackContext;
  if (attack?.stage !== "declaration_response") return createOperationResult(state);
  return createOperationResult({ ...state, attackContext: { ...attack, stage: "continuing" } }, [createEventGroup([{
    type: "attack_declaration_window_closed", declaration: attack.declaration, cause: attackCause(attack), reason,
  }])]);
}

export function requestDamageEntry(state: PlayingGameState, playerId: PlayerId, cause: EventCause): OperationResult<PlayingGameState> {
  const attack = state.attackContext;
  if (attack?.stage !== "continuing" || attack.replayRequired || attack.eligibilityLost || playerId !== state.activePlayerId ||
      state.priorityPlayerId !== playerId || state.quickTiming !== undefined || state.triggerTiming !== undefined ||
      state.pendingEffectResolution !== undefined || (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle"))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Only an open continuing attack can request damage entry");
  return createOperationResult(state, [createEventGroup([{
    type: "damage_entry_requested", declaration: attack.declaration, playerId, cause,
  }])]);
}

export function bindDamageRequest(state: PlayingGameState, points: readonly TimingPoint[]): PlayingGameState {
  const { event, reference } = committedFact(points, "damage_entry_requested");
  const attack = state.attackContext;
  if (attack?.stage !== "continuing" || JSON.stringify(event.declaration) !== JSON.stringify(attack.declaration))
    throw new Error("Damage request must bind the current attack");
  return { ...state, priorityPlayerId: attack.target.playerId,
    attackContext: { ...attack, stage: "damage_confirmation", request: reference } };
}

export function cancelDamageEntry(state: PlayingGameState, cause: EventCause): OperationResult<PlayingGameState> {
  const attack = state.attackContext;
  if (attack?.stage !== "damage_confirmation") return createOperationResult(state);
  const { request: _request, ...rest } = attack;
  return createOperationResult({ ...state, attackContext: { ...rest, stage: "continuing" } }, [createEventGroup([{
    type: "damage_entry_cancelled", declaration: attack.declaration, request: attack.request, reason: "effect_activated", cause,
  }])]);
}

export function terminateAttack(state: PlayingGameState, assessment: Extract<AttackAssessment, { kind: "terminate" }>): OperationResult<PlayingGameState> {
  const attack = state.attackContext;
  if (attack === undefined) throw new Error("Termination requires a current attack");
  const { attackContext: _attack, ...rest } = clearAttackStat(state);
  return createOperationResult({ ...rest, priorityPlayerId: state.activePlayerId, pendingProgression: null }, [createEventGroup([{
    type: "attack_terminated", declaration: attack.declaration, reason: assessment.reason, cause: attackCause(attack),
  }])]);
}

/** The caller rechecks continuation before transferring responsibility to the damage cycle. */
export function confirmDamageEntry(state: PlayingGameState, playerId: PlayerId, cause: EventCause): OperationResult<PlayingGameState> {
  const attack = state.attackContext;
  if (attack?.stage !== "damage_confirmation" || playerId !== attack.target.playerId || state.priorityPlayerId !== playerId)
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Damage entry requires the current defender confirmation");
  const { attackContext: _attack, ...rest } = state;
  const fields = { turnNumber: state.turnNumber, turnPlayerId: state.activePlayerId, phase: "battle" as const, cause };
  return createOperationResult({ ...rest, battleStep: "damage", priorityPlayerId: state.activePlayerId,
    damageStepAttackersThisTurn: [...(state.damageStepAttackersThisTurn ?? []), attack.attacker],
    battleContinuation: { kind: "complete_damage_step", declaration: attack.declaration, attacker: attack.attacker,
      playerId: attack.playerId, target: attack.target, timing: "start", calculation: { status: "not_calculated" }, firstOpportunity: "open" } }, [
    createEventGroup([{ type: "damage_entry_confirmed", declaration: attack.declaration, request: attack.request, playerId, cause }]),
    createEventGroup([{ ...fields, type: "battle_step_ended", step: "battle", next: "damage" }]),
    createEventGroup([{ ...fields, type: "battle_step_started", step: "damage" }]),
    createEventGroup([{ type: "damage_timing_started", declaration: attack.declaration, timing: "start", combatants: freezeDamageCombatants(state), cause }]),
  ]);
}

/** Bind only actual committed condition facts; operation drafts never guess timeline coordinates. */
export function bindAttackReplayCondition(state: PlayingGameState, points: readonly TimingPoint[]): PlayingGameState {
  const attack = state.attackContext;
  if (attack === undefined || !attack.replayRequired || attack.replayCondition !== undefined) return state;
  const { event, reference } = committedFact(points, "attack_replay_required");
  if (JSON.stringify(event.declaration) !== JSON.stringify(attack.declaration)) throw new Error("Foreign replay condition");
  return { ...state, attackContext: { ...attack, replayCondition: reference } };
}

export function openAttackReplaySelection(state: PlayingGameState): OperationResult<PlayingGameState> {
  const attack = state.attackContext;
  if (attack === undefined || attack.stage !== "continuing" || !attack.replayRequired || attack.replayCondition === undefined || attack.eligibilityLost)
    throw new Error("Replay opening requires its bound qualified condition");
  return createOperationResult({ ...state, priorityPlayerId: attack.playerId, attackContext: { ...attack, stage: "replay_selection" } }, [createEventGroup([{
    type: "attack_replay_selection_opened", declaration: attack.declaration, condition: attack.replayCondition, cause: attackCause(attack),
  }])]);
}

export function freezeDamageCombatants(state: PlayingGameState) {
  const attack = state.attackContext;
  if (attack === undefined) throw new Error("Combatants require the current attack");
  const freeze = (playerId: PlayerId, object: import("../../domain/card-object.js").CardObjectId) => {
    const zoneIndex = monsterSlots(state.players[playerId]).findIndex(card => card !== null &&
      card.instanceId === object.instanceId && card.zoneVersion === object.zoneVersion);
    const card = monsterAt(state.players[playerId], zoneIndex);
    if (!card) throw new Error("Damage entry must freeze the actual combatant");
    return { ...freezeHostEquipment(state, card), card: { instanceId: card.instanceId, zoneVersion: card.zoneVersion,
      definitionId: card.definitionId, ownerId: card.ownerId }, controllerId: playerId,
      zoneIndex, position: card.position };
  };
  return { attacker: freeze(attack.playerId, attack.attacker), target: attack.target.type === "monster"
    ? { type: "monster" as const, ...freeze(attack.target.playerId, attack.target.card) } : attack.target };
}
