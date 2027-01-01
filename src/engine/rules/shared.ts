import { monsterZoneDefinition } from "../../domain/monster-properties.js";
import { expiresAtTurnBoundary } from "../../domain/turn-deadline.js";
import { turnEndControls } from "./temporary-control.js";
import { expiresAtPhase } from "../../domain/monster-stat.js";
import { clearDependentCounters } from "../effects/counter-negation.js";
import { monsterSlots, withMonsterAt } from "../../domain/monster-zones.js";
import { expireTurnPlayerInfluences } from "../player-influences.js";
import type { CardDefinition, MonsterCardDefinition } from "../../domain/card.js";
import {
  getOpponentPlayerId,
  zeroLifePointResult,
  type CardInstance,
  type CardInstanceId,
  type FinishedGameState,
  type GameResult,
  type MonsterInstance,
  type SpellTrapInstance,
  type PlayerId,
  type PlayerState,
  type Players,
  type PlayingGameState,
} from "../../domain/state.js";
import { GameRuleError } from "../errors.js";
import type { DomainEventDraft, EventCause, OperationResult } from "../../domain/timeline.js";
import type { TimelineTransitionResult } from "../../domain/timeline.js";
import { drawCards } from "../draw.js";
import { cardEventReference, createEventGroup, createOperationResult, createRuleTimingBuilder } from "../timeline.js";
import type { RuleContext } from "./context.js";

export function continueCurrentPhase(
  state: PlayingGameState,
  players: Players,
  attackedMonsterIds: readonly CardInstanceId[] = state.attackedMonsterIds,
  hasSummonedThisTurn: boolean = state.hasSummonedThisTurn,
): PlayingGameState {
  return {
    ...state,
    players,
    completedActionCount: state.completedActionCount + 1,
    attackedMonsterIds,
    hasSummonedThisTurn,
  };
}

/** One real turn boundary. All monster expiries are simultaneous. */
export function expireTurnEffects(context: RuleContext, state: PlayingGameState): OperationResult<PlayingGameState> {
  const returns = state.turnEndReturns && turnEndControls(context, state);
  if (returns) state = returns.value;
  const influences = expireTurnPlayerInfluences(state);
  const events: DomainEventDraft[] = [];
  const granted = Object.values(state.players).some(p =>
    p.currentInfluences.some(i => i.operation.type === "grant_monster_counter_qualification"));
  let players = granted ? clearDependentCounters(context, influences.value, events, state).players : influences.value.players;
  const cause: EventCause = { source: "rule", rule: "turn_end_influence_expiry",
    playerId: state.activePlayerId, turnNumber: state.turnNumber };
  for (const playerId of [0, 1] as const) {
    const player = players[playerId];
    if ([...player.spellTrapZone, player.fieldZone].some(card => card?.banishOnLeave === "this_turn" || card?.targetNegation)) {
      const clear = (card: SpellTrapInstance | null) => {
        if (card?.targetNegation && expiresAtTurnBoundary(card.targetNegation, state.turnNumber, "turn_end")) {
          const { targetNegation, ...rest } = card;
          events.push({ type: "spell_trap_negation", cause, card: cardEventReference(card),
            negation: targetNegation, change: "turn_ended" });
          card = rest;
        }
        if (card?.banishOnLeave !== "this_turn") return card;
        const { banishOnLeave, ...rest } = card;
        return rest;
      };
      players = replacePlayer(players, { ...player, spellTrapZone: player.spellTrapZone.map(clear),
        ...(player.fieldZone && { fieldZone: clear(player.fieldZone) }) });
    }
    if (player.columnNegationsThisTurn || player.originalNameNegationsThisTurn) {
      const { columnNegationsThisTurn, originalNameNegationsThisTurn, ...rest } = players[playerId];
      players = replacePlayer(players, rest);
    }
    for (const [index, current] of monsterSlots(players[playerId]).entries()) {
      let host = current;
      if (host?.banishOnLeave === "this_turn") {
        const { banishOnLeave, ...rest } = host;
        host = rest;
        players = replacePlayer(players, withMonsterAt(players[playerId], index, host));
      }
      if (host?.turnAttribute) {
        const { turnAttribute, ...rest } = host;
        events.push({ type: "monster_attribute_override", cause, card: cardEventReference(host),
          attribute: turnAttribute, change: "turn_ended" });
        host = rest;
        players = replacePlayer(players, withMonsterAt(players[playerId], index, host));
      }
      if (host?.counterLevelChanges?.some(change => change.turnLevelGain)) {
        const counterLevelChanges = host.counterLevelChanges.flatMap(({ counterType, delta, turnLevelGain = 0 }) =>
          delta + turnLevelGain ? [{ counterType, delta: delta + turnLevelGain }] : []);
        const { counterLevelChanges: expired, ...rest } = host;
        host = counterLevelChanges.length ? { ...rest, counterLevelChanges } : rest;
        players = replacePlayer(players, withMonsterAt(players[playerId], index, host));
      }
      if (host?.turnLevelGain) {
        const { levelGain = 0, turnLevelGain, ...rest } = host;
        events.push({ type: "monster_level_changed", cause, card: cardEventReference(host), delta: -turnLevelGain });
        host = levelGain === turnLevelGain ? rest : { ...rest, levelGain: levelGain - turnLevelGain };
        players = replacePlayer(players, withMonsterAt(players[playerId], index, host));
      }
      if (host?.attackingAtkThisTurn) {
        const { attackingAtkThisTurn, ...rest } = host;
        events.push({ type: "attacking_atk", cause, card: cardEventReference(host),
          turnNumber: state.turnNumber, change: "turn_ended", delta: attackingAtkThisTurn });
        host = rest;
        players = replacePlayer(players, withMonsterAt(players[playerId], index, host));
      }
      if (host?.directAttackThisTurn) {
        const { directAttackThisTurn, ...rest } = host;
        players = replacePlayer(players, withMonsterAt(players[playerId], index, rest));
        events.push({ type: "direct_attack_permission", cause, card: cardEventReference(host),
          turnNumber: state.turnNumber, change: "turn_ended" });
        host = rest;
      }
      if (host?.otherEffectImmunity) {
        const { otherEffectImmunity, ...rest } = host;
        players = replacePlayer(players, withMonsterAt(players[playerId], index, rest));
        events.push({ type: "other_effect_immunity", cause, card: cardEventReference(host),
          turnNumber: state.turnNumber, change: "turn_ended" });
        host = rest;
      }
      if (host?.spellTrapImmunity) {
        const { spellTrapImmunity, ...rest } = host;
        players = replacePlayer(players, withMonsterAt(players[playerId], index, rest));
        events.push({ type: "spell_trap_immunity", cause, card: cardEventReference(host),
          turnNumber: state.turnNumber, change: "turn_ended" });
        host = rest;
      }
      if (host?.attackLimitThisTurn !== undefined) {
        const { attackLimitThisTurn, ...rest } = host;
        players = replacePlayer(players, withMonsterAt(players[playerId], index, rest));
        events.push({ type: "attack_limit", limit: attackLimitThisTurn, cause, card: cardEventReference(host),
          turnNumber: state.turnNumber, change: "turn_ended" });
        host = rest;
      }
      if (host?.doubleAttackThisTurn) {
        const { doubleAttackThisTurn, ...rest } = host;
        players = replacePlayer(players, withMonsterAt(players[playerId], index, rest));
        events.push({ type: "double_attack_permission", cause, card: cardEventReference(host),
          turnNumber: state.turnNumber, change: "turn_ended" });
        host = rest;
      }
      if (host?.destructionProtectionThisTurn) {
        const { destructionProtectionThisTurn, ...rest } = host;
        events.push({ type: "destruction_protection", cause, card: cardEventReference(host),
          turnNumber: state.turnNumber, change: "turn_ended" });
        players = replacePlayer(players, withMonsterAt(players[playerId], index, rest));
        host = rest;
      }
      if (host?.battleProtectionUsedThisTurn) {
        const { battleProtectionUsedThisTurn, ...rest } = host;
        players = replacePlayer(players, withMonsterAt(players[playerId], index, rest));
        host = rest;
      }
      if (host?.cannotAttack === "this_turn") {
        const { cannotAttack, ...rest } = host;
        players = replacePlayer(players, withMonsterAt(players[playerId], index, rest));
        host = rest;
      }
      if (host?.manualPositionLocked || host?.manualPositionStart) {
        const { manualPositionLocked, manualPositionStart, ...rest } = host;
        players = replacePlayer(players, withMonsterAt(players[playerId], index, rest));
        host = rest;
      }
      if (!host?.targetNegation) continue;
      const { targetNegation, ...monster } = host;
      const { turnNegation, ...linked } = targetNegation;
      const negation = turnNegation ?? targetNegation;
      if (!expiresAtTurnBoundary(negation, state.turnNumber, "turn_end")) continue;
      const updated = turnNegation ? { ...monster, targetNegation: linked } : monster;
      players = replacePlayer(players, withMonsterAt(players[playerId], index, updated));
      events.push({ type: "monster_negation", cause, card: cardEventReference(host),
        negation, ...(turnNegation && { otherNegation: linked }), change: "turn_ended" });
    }
  }
  const groups = [...(returns?.eventGroups ?? []), ...influences.eventGroups];
  if (events.length) groups.push(createEventGroup(events));
  return expireStatEffects({ ...influences.value, players }, cause, { groups });
}

export function expirePhaseStats(state: PlayingGameState, boundary: "start" | "end") {
  return expireStatEffects(state, { source: "rule", rule: "phase_stat_expiry",
    playerId: state.activePlayerId, turnNumber: state.turnNumber }, { boundary });
}

export function expireStatEffects(state: PlayingGameState, cause: Extract<EventCause, { source: "rule" }>,
  { events = [], groups = [], boundary }: {
    events?: DomainEventDraft[];
    groups?: OperationResult<PlayingGameState>["eventGroups"];
    boundary?: "start" | "end";
  } = {}): OperationResult<PlayingGameState> {
  let players = state.players;
  for (const playerId of [0, 1] as const) {
    for (const [zoneIndex, monster] of monsterSlots(players[playerId]).entries()) {
      if (!monster?.statModifiers) continue;
      const { statModifiers, ...retained } = monster;
      const remaining = [];
      for (const modifier of statModifiers) {
        if (boundary ? expiresAtPhase(modifier.lifetime, state.phase, state.activePlayerId, boundary) :
            cause.rule === "complete_damage_step" ? modifier.lifetime.type === "until_damage_step_end" :
            cause.rule === "advance_damage_timing" ? modifier.lifetime.type === "until_calculation_end" :
            cause.rule === "turn_end_influence_expiry" && expiresAtTurnBoundary(modifier.lifetime, state.turnNumber, "turn_end"))
          events.push({ type: "monster_stat_expired", cause, playerId, zoneIndex, card: cardEventReference(monster), modifier });
        else remaining.push(modifier);
      }
      if (remaining.length === statModifiers.length) continue;
      players = replacePlayer(players, withMonsterAt(players[playerId], zoneIndex,
        remaining.length ? { ...retained, statModifiers: remaining } : retained));
    }
  }
  return events.length ? createOperationResult({ ...state, players },
    [...groups, createEventGroup(events)]) : createOperationResult(state, groups);
}

export function startNextTurn(
  context: RuleContext,
  state: PlayingGameState,
  cause: EventCause,
): TimelineTransitionResult<PlayingGameState | FinishedGameState> {
  const phaseEnd = expirePhaseStats(state, "end");
  const expiry = expireTurnEffects(context, phaseEnd.value);
  const nextPlayerId = getOpponentPlayerId(state.activePlayerId);
  const turnNumber = state.turnNumber + 1;
  const { summonedMonsterCountsThisTurn, trapNegationsThisTurn, targetingNegations, endPhaseRecoveries, ordinarySummonsBeyondFirst, additionalSummonUsedThisTurn, followUpAttacker, damageStepAttackersThisTurn, attackOathSources, exclusiveAttackTargets, ...nextTurn } = expiry.value;
  const started: PlayingGameState = {
    ...nextTurn,
    activePlayerId: nextPlayerId,
    priorityPlayerId: nextPlayerId,
    pendingProgression: null,
    turnNumber,
    phase: context.ruleset.turn.draw.phase,
    phaseLifecycle: "open",
    hasSummonedThisTurn: false,
    summonedMonsterIdsThisTurn: [],
    attackedMonsterIds: [],
    positionChangedMonsterIdsThisTurn: [],
    sourceObjectTurnUsages: [],
    cardNameEffectTurnUsages: [],
    cardNameCardActivationTurnUsages: [],
    phaseTriggerUsages: [],
    // Both players have had their next turn after two turn changes.
    ...(state.selfBanishments && { selfBanishments: state.selfBanishments.filter(
      entry => turnNumber <= entry.turnNumber + 2) }),
    ...(state.normalSummonedOrFlippedThisTurn && { normalSummonedOrFlippedThisTurn: [] }),
    ...(state.battleParticipantsThisTurn && { battleParticipantsThisTurn: [] }),
    ...(state.battleDestroyersThisTurn && { battleDestroyersThisTurn: [] }),
    ...(state.selfNormalSummonsThisTurn && { selfNormalSummonsThisTurn: [] }),
    ...(state.tributeNegationsThisTurn && { tributeNegationsThisTurn: [] }),
    completedActionCount: state.completedActionCount + 1,
  };
  const phaseStart = expirePhaseStats(started, "start");
  const turnStartState = phaseStart.value;
  const drawCount = context.ruleset.turn.draw.cardsPerTurn;
  const drawCause = {
    source: "rule",
    rule: "turn_start_draw",
    playerId: nextPlayerId,
    turnNumber,
  } as const;
  const drawIsImpossible = turnStartState.players[nextPlayerId].deck.length < drawCount;
  const drawResult = drawCount === 0 || drawIsImpossible
    ? createOperationResult(turnStartState.players)
    : drawCards(
      turnStartState.players,
      nextPlayerId,
      drawCount,
      drawCause,
      "rule",
    );
  const value: PlayingGameState = {
    ...turnStartState,
    players: drawResult.value,
  };
  const builder = createRuleTimingBuilder(context);
  if (phaseEnd.eventGroups.length) builder.appendOperation(phaseEnd);
  builder.appendEventGroup(createEventGroup([{
        type: "phase_ended", cause, playerId: state.activePlayerId, phase: state.phase,
      }]));
  builder.appendOperation(expiry);
  builder.appendEventGroup(createEventGroup([{
        type: "turn_ended", cause, playerId: state.activePlayerId, turnNumber: state.turnNumber,
      }]));
  builder.closeTimingPoint("turn_ended", expiry.value);
  builder.appendEventGroup(createEventGroup([{
      type: "turn_started",
      cause,
      previousPlayerId: state.activePlayerId,
      playerId: nextPlayerId,
      turnNumber,
      phase: context.ruleset.turn.draw.phase,
    }]));
  builder.closeTimingPoint("turn_started", started);
  if (phaseStart.eventGroups.length) builder.appendOperation(phaseStart);
  builder.appendEventGroup(createEventGroup([{
      type: "phase_started", cause, playerId: nextPlayerId, phase: context.ruleset.turn.draw.phase,
    }]));
  builder.closeTimingPoint("phase_started", turnStartState);
  if (drawIsImpossible) {
    const finished = finishGame(turnStartState, turnStartState.players, {
      outcome: "win",
      winnerId: getOpponentPlayerId(nextPlayerId),
      loserId: nextPlayerId,
      reason: "deck_out",
    }, drawCause);
    builder.appendOperation(finished);
    builder.closeTimingPoint("phase_automatic_processing_step_completed");
    return { value: finished.value, timingPoints: builder.takeClosedTimingPoints() };
  }
  if (drawResult.eventGroups.length > 0) {
    builder.appendOperation(drawResult);
    builder.closeTimingPoint("phase_automatic_processing_step_completed", value);
  }
  builder.appendEventGroup(createEventGroup([{
      type: "phase_automatic_processed",
      cause: { source: "rule", rule: "phase_automatic_processing", playerId: nextPlayerId, turnNumber },
      playerId: nextPlayerId,
      phase: context.ruleset.turn.draw.phase,
      outcome: drawResult.eventGroups.length === 0 ? "skipped" : "completed",
      reason: drawResult.eventGroups.length === 0 ? "no_automatic_action" : "draw_completed",
    }]));
  builder.closeTimingPoint("phase_automatic_processing_completed");
  return { value, timingPoints: builder.takeClosedTimingPoints() };
}

export function finishForZeroLifePoints(
  state: PlayingGameState,
  players: Players,
  cause: EventCause,
): OperationResult<FinishedGameState> | null {
  const result = zeroLifePointResult(players);
  return result && finishGame(state, players, result, cause);
}

export function finishGame(
  state: PlayingGameState,
  players: Players,
  result: GameResult,
  cause: EventCause,
): OperationResult<FinishedGameState> {
  const value: FinishedGameState = {
    status: "finished",
    ...(state.destructionLinks && { destructionLinks: state.destructionLinks }),
    ...(state.equipRelations === undefined ? {} : { equipRelations: state.equipRelations }),
    randomState: state.randomState,
    ...(state.gameOptions === undefined ? {} : { gameOptions: state.gameOptions }),
    ruleset: state.ruleset,
    players,
    completedActionCount: state.completedActionCount + 1,
    result,
  };
  const resultFields = result.outcome === "win"
    ? { outcome: result.outcome, winnerId: result.winnerId, loserId: result.loserId, reason: result.reason }
    : { outcome: result.outcome, reason: result.reason };
  return createOperationResult(value, [createEventGroup([{
    type: "game_finished", cause, ...resultFields,
  }])]);
}

export function activePlayer(state: PlayingGameState): PlayerState {
  return state.players[state.activePlayerId];
}

export function findControlledMonster(
  player: PlayerState,
  instanceId: CardInstanceId,
  errorCode: "ATTACKER_NOT_CONTROLLED" | "TARGET_NOT_OPPONENT_MONSTER",
): MonsterInstance {
  const card = monsterSlots(player).find((candidate) => candidate?.instanceId === instanceId);
  if (card === undefined || card === null) {
    throw new GameRuleError(
      errorCode,
      `Card instance is not controlled by player ${player.id}: ${instanceId}`,
    );
  }
  return card;
}

export function getCardDefinition(
  context: Pick<RuleContext, "cardsById">,
  instance: CardInstance,
): CardDefinition {
  const definition = context.cardsById.get(instance.definitionId);
  if (definition === undefined) {
    throw new GameRuleError(
      "UNKNOWN_CARD_DEFINITION",
      `Unknown card definition: ${instance.definitionId}`,
    );
  }
  return definition;
}

export function getMonsterCardDefinition(
  context: Pick<RuleContext, "cardsById">,
  instance: CardInstance,
): MonsterCardDefinition {
  const raw = getCardDefinition(context, instance);
  const definition = "position" in instance ? monsterZoneDefinition(raw)! : raw;
  if (definition.cardType !== "monster") {
    throw new GameRuleError(
      "CARD_NOT_MONSTER",
      `Card definition is not a monster: ${instance.definitionId}`,
    );
  }
  return definition;
}

export function replacePlayer(players: Players, player: PlayerState): Players {
  return { ...players, [player.id]: player };
}

export function replacePlayers(
  players: Players,
  first: PlayerState,
  second: PlayerState,
): Players {
  return { ...players, [first.id]: first, [second.id]: second };
}
