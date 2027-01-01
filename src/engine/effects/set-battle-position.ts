import { isLinkMonster } from "../../domain/monster-properties.js";
import { blocksResolution } from "./spell-trap-immunity.js";
import { providesFieldStats } from "../../domain/stat-zone-count.js";
import { monsterSlots, withMonsterPosition } from "../../domain/monster-zones.js";
import { resolutionActionsOf, type ActivatedMonsterEffect } from "../../domain/card.js";
import type { CardInstance, PlayerId } from "../../domain/state.js";
import type { EffectCardSelectionReference } from "./card-selection.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import type { MonsterInstance, PlayingGameState } from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { locateCardObject } from "../card-movement.js";
import { cardEventReference, createEventGroup, createOperationResult } from "../timeline.js";
import { massPositionCandidates, type MassPositionAction } from "./mass-position-eligibility.js";
import type { RuleContext } from "../rules/context.js";
import type { EffectTargetReference } from "./target.js";

function fieldStatSource(context: Pick<RuleContext, "cardsById"> | undefined, card: CardInstance) {
  const definition = context?.cardsById.get(card.definitionId);
  return definition?.cardType === "monster" && providesFieldStats(definition);
}

export function setMassBattlePosition(
  context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState,
  perspectivePlayerId: PlayerId,
  action: MassPositionAction,
  cause: EventCause,
): OperationResult<PlayingGameState> {
  const candidates = massPositionCandidates(context, state, perspectivePlayerId, action)
    .filter(({ card }) => !blocksResolution(context, card, cause));
  if (!candidates.length) {
    return createOperationResult(state, [createEventGroup([{
      type: "effect_not_applied", cause, actionType: "set_battle_position", reason: "no_eligible_cards",
    }])]);
  }

  const players = { ...state.players };
  const events = candidates.map(({ playerId, zoneIndex, card }) => {
    const from = card.position;
    const to = action.position === "toggle" ? (from === "attack" ? "face_up_defense" : "attack") : action.position;
    players[playerId] = withMonsterPosition(players[playerId], zoneIndex, card, to, fieldStatSource(context, card));
    return {
      type: "battle_position_changed", cause, playerId, zoneIndex,
      card: cardEventReference(card),
      from, to, reason: "effect",
      ...(action.scope === "all_face_down_monsters" && action.suppressFlipTriggers && { suppressFlipTriggers: true as const }),
    } as const;
  });
  return createOperationResult({ ...state, players }, [createEventGroup(events)]);
}

export function setTargetBattlePosition(
  state: PlayingGameState,
  target: EffectTargetReference,
  targetId: number | undefined,
  cause: EventCause,
  requested: MonsterInstance["position"] | "toggle" = "face_down_defense",
  context?: Pick<RuleContext, "cardsById">,
  requiredTargetPosition?: "face_up",
): OperationResult<PlayingGameState> {
  const located = target.zone === "monster_zone"
    ? locateCardObject(state.players, {
        objectId: cardObjectIdOf(target.card),
        playerId: target.playerId,
        zone: "monster_zone",
        zoneIndex: target.zoneIndex,
      })
    : undefined;
  if (located === undefined || !("position" in located.card)) {
    return createOperationResult(state, [createEventGroup([{
      type: "effect_not_applied",
      cause,
      actionType: "set_battle_position",
      ...(targetId === undefined ? {} : { targetId }),
      reason: "target_missing",
    }])]);
  }
  const monster = located.card as MonsterInstance;
  if ((requested !== "attack" && isLinkMonster(context?.cardsById.get(monster.definitionId))) ||
      blocksResolution(context, monster, cause) ||
      requiredTargetPosition === "face_up" && monster.position === "face_down_defense") {
    return createOperationResult(state, [createEventGroup([{
      type: "effect_not_applied", cause, actionType: "set_battle_position",
      ...(targetId === undefined ? {} : { targetId }), reason: "no_eligible_cards",
    }])]);
  }
  const position = requested === "toggle"
    ? (monster.position === "attack" ? "face_up_defense" : "attack")
    : requested;
  if (monster.position === position) {
    return createOperationResult(state, [createEventGroup([{
      type: "effect_not_applied",
      cause,
      actionType: "set_battle_position",
      ...(targetId === undefined ? {} : { targetId }),
      reason: "already_in_position",
    }])]);
  }

  const controlledPlayer = state.players[located.playerId];
  const cleared = (state.sourceObjectTurnUsages ?? []).filter((entry) =>
    position === "face_down_defense" && isSameCardObject(entry.sourceObjectId, monster)
  );
  const retained = (state.sourceObjectTurnUsages ?? []).filter((entry) =>
    position !== "face_down_defense" || !isSameCardObject(entry.sourceObjectId, monster)
  );
  const nextState: PlayingGameState = {
    ...state,
    players: {
      ...state.players,
      [located.playerId]: withMonsterPosition(controlledPlayer, located.zoneIndex, monster, position, fieldStatSource(context, monster)),
    },
    sourceObjectTurnUsages: retained,
  };
  const card = {
    instanceId: monster.instanceId,
    zoneVersion: monster.zoneVersion,
    definitionId: monster.definitionId,
    ownerId: monster.ownerId,
  };
  return createOperationResult(nextState, [createEventGroup([{
    type: "battle_position_changed",
    cause,
    card,
    playerId: located.playerId,
    zoneIndex: located.zoneIndex,
    ...(position === "face_down_defense" && monster.targetNegation && { endedNegation: monster.targetNegation }),
    ...(position === "face_down_defense" && monster.counters && { clearedCounters: monster.counters }),
    from: monster.position,
    to: position,
    reason: "effect",
  }, ...(cleared.length === 0 ? [] : [{
    type: "source_effect_usage_reset" as const,
    cause,
    card,
    playerId: located.playerId,
    turnNumber: state.turnNumber,
    clearedUsages: cleared.map(({ usageGroupId, uses }) => ({ usageGroupId, uses })),
  }])])]);
}

/** Necessary activation condition, shared by decision, enumeration and submission. */
export function selfPositionActivationRequirementsAreMet(state: PlayingGameState,
  effect: Pick<ActivatedMonsterEffect, "resolution">, source: CardInstance | undefined): boolean {
  return !resolutionActionsOf(effect).some(a => a.actionType === "set_battle_position" && "source" in a) ||
    source !== undefined && ([0, 1] as const).some(id => monsterSlots(state.players[id]).some(c =>
      c !== null && isSameCardObject(c, source) && c.position === "attack"));
}

export function setEffectSourceBattlePosition(state: PlayingGameState,
  source: EffectCardSelectionReference | undefined, cause: EventCause): OperationResult<PlayingGameState> {
  const located = source?.zone === "monster_zone" ? locateCardObject(state.players, {
    objectId: cardObjectIdOf(source.card), playerId: source.playerId, zone: "monster_zone", zoneIndex: source.zoneIndex,
  }) : undefined;
  if (!located || !("position" in located.card) || located.card.position === "face_down_defense") {
    return createOperationResult(state, [createEventGroup([{
      type: "effect_not_applied", actionType: "set_battle_position", cause,
      reason: located || source && source.zone !== "monster_zone" ? "source_location_mismatch" : "source_missing",
    }])]);
  }
  return setTargetBattlePosition(state, { ...located, card: located.card }, undefined, cause, "face_up_defense");
}
