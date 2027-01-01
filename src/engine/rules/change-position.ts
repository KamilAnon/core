import { collectFlip } from "../effects/continuous-counter-placement.js";
import type { RuleContext } from "./context.js";
import { conflictsWithFaceUpName } from "./unique-face-up-name.js";
import { monsterAt, monsterSlots, withMonsterPosition } from "../../domain/monster-zones.js";
import type { ChangePositionInput } from "../../domain/input.js";
import type { MonsterInstance, PlayingGameState, PlayerState } from "../../domain/state.js";
import type { OperationResult } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { phaseAllows } from "./phase-capabilities.js";
import { createEventGroup, createOperationResult, eventCause } from "../timeline.js";
import { activePlayer, continueCurrentPhase, replacePlayer } from "./shared.js";

export function validateManualPositionChange(
  state: PlayingGameState,
  input: ChangePositionInput,
  context: RuleContext,
): { readonly player: PlayerState; readonly monster: MonsterInstance;
     readonly zoneIndex: number } {
  if (!phaseAllows(state.phase, "change_position")) {
    throw new GameRuleError(
      "POSITION_CHANGE_NOT_ALLOWED_IN_PHASE",
      "Battle position can only be changed during a Main Phase",
    );
  }
  const player = activePlayer(state);
  const zoneIndex = monsterSlots(player).findIndex(
    (monster) => monster?.instanceId === input.monsterId,
  );
  if (zoneIndex < 0) {
    throw new GameRuleError(
      "POSITION_CHANGE_MONSTER_NOT_CONTROLLED",
      `Monster is not controlled by player ${player.id}: ${input.monsterId}`,
    );
  }
  // The instance still carries its attack and summon history for other rules.
  const start = monsterAt(player, zoneIndex)?.manualPositionStart;
  if (state.summonedMonsterIdsThisTurn.includes(input.monsterId, start?.summons)) {
    throw new GameRuleError(
      "SUMMONED_MONSTER_CANNOT_CHANGE_POSITION",
      `Monster was summoned this turn: ${input.monsterId}`,
    );
  }
  if (state.attackedMonsterIds.includes(input.monsterId, start?.attacks)) {
    throw new GameRuleError(
      "ATTACKED_MONSTER_CANNOT_CHANGE_POSITION",
      `Monster attacked this turn: ${input.monsterId}`,
    );
  }
  if (state.positionChangedMonsterIdsThisTurn.includes(input.monsterId, start?.changes)) {
    throw new GameRuleError(
      "POSITION_ALREADY_CHANGED_THIS_TURN",
      `Monster already changed position this turn: ${input.monsterId}`,
    );
  }
  const monster = monsterAt(player, zoneIndex);
  if (monster === null || monster === undefined) {
    throw new Error("Controlled monster invariant violated");
  }
  const definition = context.cardsById.get(monster.definitionId);
  if (definition?.cardType === "monster" && definition.monsterTraits.includes("link")) {
    throw new GameRuleError(
      "LINK_MONSTER_CANNOT_CHANGE_POSITION",
      `Link Monster cannot change battle position: ${input.monsterId}`,
    );
  }
  if (monster.position === "face_down_defense" && conflictsWithFaceUpName(context, state, monster, player.id))
    throw new GameRuleError("POSITION_CHANGE_NOT_ALLOWED_IN_PHASE", "Another face-up copy prevents Flip Summon");
  if (monster.manualPositionLocked)
    throw new GameRuleError("POSITION_CHANGE_NOT_ALLOWED_IN_PHASE", "Manual change forbidden until turn end");
  return { player, monster, zoneIndex };
}

export function applyChangePositionRule(
  context: RuleContext,
  state: PlayingGameState,
  input: ChangePositionInput,
  validated = validateManualPositionChange(state, input, context),
): OperationResult<PlayingGameState> {
  const { player, monster, zoneIndex } = validated;
  const nextPosition = monster.position === "attack" ? "face_up_defense" : "attack";
  const updatedPlayer = withMonsterPosition(player, zoneIndex, monster, nextPosition);
  const nextState = continueCurrentPhase(state, replacePlayer(state.players, updatedPlayer));
  const value: PlayingGameState = {
    ...nextState,
    positionChangedMonsterIdsThisTurn: [
      ...state.positionChangedMonsterIdsThisTurn,
      input.monsterId,
    ],
  };
  return collectFlip(context, createOperationResult(value, [createEventGroup([{
    type: "battle_position_changed",
    cause: eventCause(input),
    card: {
      instanceId: monster.instanceId,
      zoneVersion: monster.zoneVersion,
      definitionId: monster.definitionId,
      ownerId: monster.ownerId,
    },
    playerId: player.id,
    zoneIndex,
    from: monster.position,
    to: nextPosition,
    reason: "manual",
  }])]));
}
