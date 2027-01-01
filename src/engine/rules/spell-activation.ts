import { declarationCardResponseEligibility } from "../declaration-card-response.js";
import { isPendulumMonster, isPendulumSlot, pendulumActivationEffect } from "../pendulum-zone.js";
import { immediateTributeWindow } from "../available-actions/summon-actions.js";
import { canApplySummonGrant } from "./additional-summon.js";
import { entryProhibited, hasContinuousInfluence } from "./continuous-influence.js";
import { meetsActivationOaths } from "../activation-oaths.js";
import { matchingReturnCandidates } from "../effects/return-to-owner.js";
import { hasOnlyZeroLifePointActions } from "../effects/life-point-amount.js";
import { canExchange } from "../effects/exchange-control.js";
import { massPositionFailure } from "../effects/mass-position-eligibility.js";
import { materialRequirementsMet } from "./material-activation.js";
import { damageStepAllowsEffectActivation } from "../damage-effect-eligibility.js";
import {
  spellEffectForActivation,
  resolutionActionsOf,
  spellTrapCardActivationEffect,
  spellTypeOf,
  type SpellCardDefinition,
  type MonsterCardDefinition,
  type SpellEffect,
} from "../../domain/card.js";
import type { PlayingDuelState } from "../../domain/duel-state.js";
import { meetsActivationCondition } from "../activation-condition.js";
import { declaredDrawRequirementsAreMet, declaredMillRequirementsAreMet } from "../effects/draw-requirements.js";
import type { CardInState } from "../../domain/card-filter.js";
import type {
  CardInstance,
  PlayerId,
  PlayerState,
  PlayingGameState,
} from "../../domain/state.js";
import { getOpponentPlayerId } from "../../domain/state.js";
import { lacksCounterRequirements } from "../effects/counter-requirements.js";
import { matchingDestructionRequirementsAreMet } from "../effects/matching-destruction-eligibility.js";
import { GameRuleError, type GameRuleErrorCode } from "../errors.js";
import { getTargetCandidates, meetsTargetDistribution } from "../effects/target.js";
import { confirmsHand, canSelectCards } from "../effects/card-selection.js";
import { compatibleCardSelectionCandidates } from "../effects/linked-card-selection.js";
import type { RuleContext } from "./context.js";
import { phaseAllows } from "./phase-capabilities.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import { moveCardObject, type CardMovementResult } from "../card-movement.js";
import { assertLifePointCosts } from "../effects/pay-life-points.js";
import { assertCardActivationAvailable } from "./card-name-card-activation-usage.js";
import { assertEffectTurnUsageAvailable } from "./effect-turn-usage.js";

interface SpellActivationFailure {
  readonly available: false;
  readonly code: GameRuleErrorCode;
  readonly message: string;
}

export interface SpellActivationContext {
  readonly available: true;
  readonly triggerEvent?: import("../../domain/timing-window.js").TimingEventReference;
  readonly player: PlayerState;
  readonly card: CardInstance;
  readonly source: "hand" | "set_spell_trap" | "set_field_spell";
  readonly destinationZone: "spell_trap_zone" | "field_zone";
  readonly preparedState: PlayingGameState;
  readonly sourceCard: CardInstance;
  readonly fieldReplacementMovement?: CardMovementResult;
  readonly sourceMovement?: CardMovementResult;
  readonly definition: SpellCardDefinition | MonsterCardDefinition;
  readonly effect: SpellEffect;
  readonly targetCandidatesById: ReadonlyMap<number, readonly CardInState[]>;
  readonly cardSelectionCandidatesById: ReadonlyMap<number, readonly CardInState[]>;
}

export type SpellActivationAvailability =
  | SpellActivationContext
  | SpellActivationFailure;

export function getSpellActivationAvailability(
  context: RuleContext,
  duel: PlayingDuelState,
  playerId: PlayerId,
  cardInstanceId: string,
  spellTrapZoneIndex: number,
  requestedSourceZone?: "hand" | "spell_trap_zone" | "field_zone",
  effectId?: number,
): SpellActivationAvailability {
  const state = duel.state;
  if (state.players[playerId].currentInfluences.some(({ operation }) =>
    operation.type === "prohibit_activation" && operation.cardType === "spell"))
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "An effect prohibits spell card activation");
  const player = state.players[playerId];
  if (state.triggerTiming !== undefined && (state.triggerTiming.layer !== "hidden_optional" ||
      state.triggerTiming.pendingTriggerSelection !== undefined)) {
    return unavailable("ACTION_NOT_ALLOWED_IN_PHASE", "Spell responses require SEGOC 7");
  }
  const handIndex = player.hand.findIndex(candidate => candidate.instanceId === cardInstanceId);
  const handCard = player.hand[handIndex];
  if (handCard && entryProhibited(context, state, handCard.definitionId))
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "A declaration prevents field entry");
  const fieldCard = player.fieldZone?.instanceId === cardInstanceId &&
    player.fieldZone.presentation === "face_down" ? player.fieldZone : undefined;
  const handDefinition = handCard === undefined ? undefined : context.cardsById.get(handCard.definitionId);
  const requestedFieldSource = requestedSourceZone === "field_zone" ||
    (requestedSourceZone === "hand" && handCard !== undefined &&
      handDefinition?.cardType === "spell" && handDefinition.spellType === "field");
  const maximumSpellTrapZoneIndex = context.ruleset.zones.spellTrap.slots - 1;
  if (requestedFieldSource && spellTrapZoneIndex !== 0) {
    return unavailable("ZONE_INDEX_OUT_OF_RANGE", "Field-zone index must be 0");
  }
  if (!requestedFieldSource && (
    !Number.isInteger(spellTrapZoneIndex) ||
    spellTrapZoneIndex < 0 ||
    spellTrapZoneIndex > maximumSpellTrapZoneIndex
  )) {
    return unavailable(
      "ZONE_INDEX_OUT_OF_RANGE",
      `Spell/trap-zone index must be between 0 and ${maximumSpellTrapZoneIndex}: ${spellTrapZoneIndex}`,
    );
  }

  const setCard = player.spellTrapZone[spellTrapZoneIndex];
  const matchingSetCard = setCard?.instanceId === cardInstanceId && setCard.presentation === "face_down"
    ? setCard : undefined;
  const card = requestedSourceZone === "field_zone" ? fieldCard
    : requestedSourceZone === "spell_trap_zone" ? matchingSetCard
    : requestedSourceZone === "hand" ? handCard : handCard ?? matchingSetCard;
  if (card === undefined) {
    return unavailable(
      "CARD_NOT_IN_HAND",
      `Card instance is neither in player ${playerId}'s hand nor set in the selected zone: ${cardInstanceId}`,
    );
  }
  const definition = context.cardsById.get(card.definitionId);
  if (definition === undefined) {
    return unavailable(
      "UNKNOWN_CARD_DEFINITION",
      `Unknown card definition: ${card.definitionId}`,
    );
  }
  if (definition.cardType !== "spell" && (definition.cardType !== "monster" || !isPendulumMonster(definition) ||
      !handCard || !isPendulumSlot(spellTrapZoneIndex))) {
    return unavailable("CARD_NOT_SPELL", `Card cannot be activated as a spell here: ${card.definitionId}`);
  }
  const pendulum = definition.cardType === "monster";
  const isFieldSpell = !pendulum && definition.spellType === "field";
  if (isFieldSpell && requestedSourceZone !== "hand" && requestedSourceZone !== "field_zone") {
    return unavailable("CARD_NOT_IN_HAND", "A Field Spell must be activated from hand or its Field Zone");
  }
  if (!isFieldSpell && requestedSourceZone === "field_zone") {
    return unavailable("CARD_NOT_SPELL", "Only a Field Spell can be activated from the Field Zone");
  }
  if (!pendulum && definition.spellType !== "continuous" && definition.spellType !== "field" && definition.spellType !== "equip" &&
      spellTrapCardActivationEffect(definition.effects) === undefined) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "This Spell has no card activation effect");
  }
  // During the opponent's turn the setter's most recent turn ended one turn ago.
  const lastOwnTurn = state.turnNumber - (playerId === state.activePlayerId ? 0 : 1);
  const setAt = (isFieldSpell ? fieldCard : matchingSetCard)?.setAtTurnNumber;
  if ((setAt === undefined || setAt >= lastOwnTurn) &&
      ([0, 1] as const).some(id => hasContinuousInfluence(context, state, id,
        op => op.type === "require_spell_set_until_next_own_turn"))) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "A Spell must be Set until the setter's next turn");
  }
  const sourceLocation = handCard === undefined ? undefined : {
    objectId: cardObjectIdOf(handCard), playerId, zone: "hand" as const,
    zoneIndex: handIndex,
  };
  const condition = "activationCondition" in definition ? definition.activationCondition : undefined;
  const conditionSource = sourceLocation ?? (isFieldSpell ? undefined : {
    objectId: cardObjectIdOf(card), zone: "spell_trap_zone" as const, zoneIndex: spellTrapZoneIndex,
  });
  if (!meetsActivationCondition(context, duel, playerId, condition, conditionSource)) {
    if (condition?.type === "no_other_cards_on_field") {
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "Another card is on the field");
    }
    if (condition?.type === "own_face_up_equip_spell_exists") {
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "The required face-up Equip Spell is absent from your Spell & Trap Zone");
    }
    if (condition?.type === "own_face_up_monsters_all_present") {
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "Missing required face-up monsters in your Monster Zone");
    }
    if (condition?.type === "own_face_up_monster_exists") {
      return unavailable("EFFECT_CANNOT_BE_APPLIED", condition.minimum === undefined
        ? "The required face-up monster is absent from your Monster Zone"
        : "Too few matching face-up monsters in your Monster Zone");
    }
    if (condition?.type === "opponent_monster_zone_full") {
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "The opponent's Monster Zone is not full");
    }
    if (condition?.type === "zone_card_count" || condition?.type === "zone_empty") {
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "The card activation zone count condition is not met");
    }
    return unavailable("EFFECT_CANNOT_BE_APPLIED", condition?.type === "life_points" || condition?.type === "life_point_deficit"
      ? "The card activation life points condition is not met"
      : "The card activation history condition is not met");
  }
  const choice = "chooseActivation" in definition && definition.chooseActivation === true;
  const member = spellTrapCardActivationEffect(pendulum ? [] : definition.effects, effectId);
  if (choice !== (effectId !== undefined) || (choice && !member))
    return unavailable("EFFECT_SELECTION_MISMATCH", "Expected a legal Spell activation option");
  if (member && immediateTributeWindow(context, state, playerId, definition, member.effectId) === null)
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "No immediate Tribute Summon available");
  // The ATK threshold was checked before chain assembly. Only applicability remains live.
  const response = "summonResponse" in definition ? definition.summonResponse : undefined;
  const triggerEvent = response && member && declarationCardResponseEligibility(context, duel, playerId, card,
    member.effectId, { type: "summon_success", summoningPlayer: "self" }, response)?.matchedEvents[0];
  if (response && !triggerEvent)
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "No eligible Special Summon response");
  if (!damageStepAllowsEffectActivation(state, member, { definition, activationKind: "card_activation" })) {
    return unavailable("ACTION_NOT_ALLOWED_IN_PHASE", "Spell activation is not permitted in the Damage Step");
  }
  if (member && "activationOaths" in member && !meetsActivationOaths(context, duel, playerId, member.activationOaths ?? []))
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "Activation oath excludes a prior actual action this turn");
  const effect = pendulum ? pendulumActivationEffect : spellEffectForActivation(definition, effectId);
  try {
    assertLifePointCosts(player.lifePoints, effect.cost);
    assertCardActivationAvailable(state, playerId, definition);
    assertEffectTurnUsageAvailable(state, card, definition, effect, playerId);
  } catch (error) {
    if (error instanceof GameRuleError) return unavailable(error.code, error.message);
    throw error;
  }
  if (spellActivationSpeed(definition) === 1) {
    if (!phaseAllows(state.phase, "activate_spell") || playerId !== state.activePlayerId ||
        state.quickTiming !== undefined || state.triggerTiming !== undefined ||
        (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle")) {
      return unavailable(
        "ACTION_NOT_ALLOWED_IN_PHASE",
        "Spell Speed 1 Spells require the turn player's ordinary Main Phase",
      );
    }
  } else {
    if (state.chainLifecycle?.status === "chain_resolving") {
      return unavailable("ACTION_NOT_ALLOWED_IN_PHASE", "Spells cannot be activated during Chain resolution");
    }
    if (handCard !== undefined && playerId !== state.activePlayerId) {
      return unavailable("ACTION_NOT_ALLOWED_IN_PHASE", "Quick-Play Spells cannot be activated from hand during the opponent's turn");
    }
    if (handCard === undefined &&
        (setCard?.setAtTurnNumber === undefined || setCard.setAtTurnNumber >= state.turnNumber)) {
      return unavailable("ACTION_NOT_ALLOWED_IN_PHASE", "A Quick-Play Spell cannot be activated in the turn it was set");
    }
    const latestSpeed = state.chainLifecycle?.status === "chain_building"
      ? state.chainLifecycle.chains.at(-1)?.spellSpeed
      : undefined;
    if (latestSpeed !== undefined && latestSpeed > 2) {
      return unavailable("ACTION_NOT_ALLOWED_IN_PHASE", "Quick-Play Spell speed cannot respond to the current Chain");
    }
  }
  if (!isFieldSpell && handCard !== undefined && player.spellTrapZone[spellTrapZoneIndex] !== null) {
    return unavailable(
      "SPELL_TRAP_ZONE_OCCUPIED",
      `Player ${playerId}'s spell/trap zone ${spellTrapZoneIndex} is occupied`,
    );
  }

  const destinationZone = isFieldSpell ? "field_zone" as const : "spell_trap_zone" as const;
  const oldField = isFieldSpell && handCard !== undefined ? player.fieldZone : null;
  const fieldReplacementMovement = oldField === null || oldField === undefined ? undefined : moveCardObject(
    state.players,
    { objectId: cardObjectIdOf(oldField), playerId, zone: "field_zone", zoneIndex: 0 },
    { playerId: oldField.ownerId, zone: "graveyard",
      zoneIndex: state.players[oldField.ownerId].graveyard.length },
  );
  const playersAfterReplacement = fieldReplacementMovement?.players ?? state.players;
  const sourceMovement = sourceLocation === undefined ? undefined : isFieldSpell ? moveCardObject(
    playersAfterReplacement,
    sourceLocation,
    { playerId, zone: "field_zone", zoneIndex: 0, presentation: "face_up" },
  ) : moveCardObject(playersAfterReplacement, sourceLocation, {
    playerId, zone: "spell_trap_zone", zoneIndex: spellTrapZoneIndex, presentation: "face_up",
  });
  const movedOrFlippedCard = sourceMovement?.movement.toObject.card ?? (() => {
    const setSource = isFieldSpell ? fieldCard : setCard;
    if (setSource === null || setSource === undefined) {
      throw new Error("Set spell activation source invariant violated");
    }
    const { setAtTurnNumber: _setAtTurnNumber, ...withoutSetTurn } = setSource;
    return { ...withoutSetTurn, presentation: "face_up" as const };
  })();
  const preparedZoneCard = pendulum
    ? { ...movedOrFlippedCard, pendulumZone: "pending" as const }
    : definition.spellType === "continuous" || definition.spellType === "field"
    ? { ...movedOrFlippedCard, continuousCardActivation: "pending" as const,
        ...(definition.effects.some(e => "activationType" in e && e.activationType === "phase_trigger" &&
          e.phaseCondition.phase === "standby") &&
          { standbyPhasesSinceActivation: 0 }),
        ...(definition.activationCounters && { counters: { ...definition.activationCounters } }) }
    : definition.spellType !== "equip" && definition.destroyAfterOpponentTurns
    ? { ...movedOrFlippedCard, opponentTurnsRemaining: definition.destroyAfterOpponentTurns }
    : movedOrFlippedCard;
  const sourceCard: CardInstance = {
    instanceId: preparedZoneCard.instanceId,
    zoneVersion: preparedZoneCard.zoneVersion,
    definitionId: preparedZoneCard.definitionId,
    ownerId: preparedZoneCard.ownerId,
  };
  const preparedState: PlayingGameState = sourceMovement === undefined
    ? {
        ...state,
        players: {
          ...state.players,
          [playerId]: {
            ...player,
            ...(isFieldSpell ? { fieldZone: preparedZoneCard } : {
              spellTrapZone: player.spellTrapZone.map((slot, index) =>
                index === spellTrapZoneIndex ? preparedZoneCard : slot),
            }),
          },
        },
      }
    : { ...state, players: {
        ...sourceMovement.players,
        [playerId]: {
          ...sourceMovement.players[playerId],
          ...(isFieldSpell ? { fieldZone: preparedZoneCard } : {
            spellTrapZone: sourceMovement.players[playerId].spellTrapZone.map((slot, index) =>
              index === spellTrapZoneIndex ? preparedZoneCard : slot),
          }),
        },
      } };

  // Qualification is checked before payment. Paid branches also need a remaining solution.
  if (!materialRequirementsMet(context, preparedState, playerId, effect, sourceCard))
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "No complete material summon is available");
  const targetCandidatesById = new Map<number, readonly CardInState[]>();
  const cardSelectionCandidatesById = new Map<number, readonly CardInState[]>();
  if (!declaredMillRequirementsAreMet(preparedState, effect, playerId)) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "The Deck does not meet the send-to-grave requirements");
  }
  if (!declaredDrawRequirementsAreMet(preparedState, effect, playerId)) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "The effect's deck cost and declared draws exceed the available cards");
  }
  if (lacksCounterRequirements(context, preparedState, playerId, effect, sourceCard))
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "Counter requirements are not met");
  if (!matchingDestructionRequirementsAreMet(context, preparedState, effect, playerId)) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "The destroy action has no card it can currently affect");
  }
  const positionFailure = massPositionFailure(context, preparedState, playerId, effect);
  if (positionFailure) return unavailable("EFFECT_CANNOT_BE_APPLIED", positionFailure);
  if (hasOnlyZeroLifePointActions(context, preparedState, playerId, effect, sourceCard)) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "No positive LP amount");
  }
  for (const action of [...effect.activation, ...resolutionActionsOf(effect)]) {
    if (action.actionType === "apply_player_influence" && !action.requires &&
        !canApplySummonGrant(preparedState, playerId, action))
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "An additional summon cannot be granted");
    if (action.actionType === "exchange_control" && !action.requires && !canExchange(context, preparedState))
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "Both players need an exchangeable monster");
    if (action.actionType === "return_to_owner_hand" && action.source.type === "matching" && !action.requires &&
        !matchingReturnCandidates(context, preparedState, playerId, action.source.filter, sourceCard).length) {
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "No matching card can be returned");
    }
    if (action.actionType === "selection" && action.selection.type === "target") {
      const candidates = getTargetCandidates(
        context, preparedState, playerId, action.selection, sourceCard, effect, undefined, "before_cost",
      );
      if (candidates.length < action.selection.target.count.minimum ||
          !meetsTargetDistribution(action.selection.target, candidates, playerId)) {
        return unavailable(
          "EFFECT_CANNOT_BE_APPLIED",
          `Target ID ${action.selection.target.targetID} has no legal target group`,
        );
      }
      targetCandidatesById.set(action.selection.target.targetID, candidates);
      continue;
    }
    if (action.actionType === "selection" && action.selection.type === "choose_cards") {
      if (confirmsHand(action.selection) ||
          typeof action.selection.resolutionShortfall === "object" || ("requires" in action && action.requires)) continue;
      const window = action.selection.candidateWindow;
      if (window?.type === "fixed_deck_top" && preparedState.players[playerId].deck.length < window.count)
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "Not enough cards to inspect the top of the Deck");
      const candidates = compatibleCardSelectionCandidates(
        context, preparedState, playerId, effect, action.selection, { card: sourceCard },
      );
      if (!action.selection.optional && !canSelectCards(context, action.selection, candidates)) {
        return unavailable(
          "EFFECT_CANNOT_BE_APPLIED",
          `Selection ID ${action.selection.selectionID} requires ${action.selection.count} legal card(s)`,
        );
      }
      cardSelectionCandidatesById.set(action.selection.selectionID, candidates);
      continue;
    }

    if (action.actionType === "send_to_grave" && action.source.type === "deck_top" &&
        action.source.player.type === "relative_player") {
      const affectedPlayerId = action.source.player.relativePlayer === "self"
        ? playerId : getOpponentPlayerId(playerId);
      if (preparedState.players[affectedPlayerId].deck.length < action.source.count) {
        return unavailable(
          "EFFECT_CANNOT_BE_APPLIED",
          `Player ${affectedPlayerId} does not have ${action.source.count} card(s) to send`,
        );
      }
      continue;
    }
  }

  return {
    available: true,
    ...(triggerEvent && { triggerEvent }),
    player,
    card,
    source: handCard === undefined ? (isFieldSpell ? "set_field_spell" : "set_spell_trap") : "hand",
    destinationZone,
    preparedState,
    sourceCard,
    ...(fieldReplacementMovement === undefined ? {} : { fieldReplacementMovement }),
    ...(sourceMovement === undefined ? {} : { sourceMovement }),
    definition,
    effect,
    targetCandidatesById,
    cardSelectionCandidatesById,
  };
}

export function spellActivationSpeed(definition: SpellActivationContext["definition"]): 1 | 2 {
  return definition.cardType === "spell" && spellTypeOf(definition) === "quick_play" ? 2 : 1;
}

export function validateSpellActivation(
  context: RuleContext,
  duel: PlayingDuelState,
  playerId: PlayerId,
  cardInstanceId: string,
  spellTrapZoneIndex: number,
  requestedSourceZone?: "hand" | "spell_trap_zone" | "field_zone",
  effectId?: number,
): SpellActivationContext {
  const availability = getSpellActivationAvailability(
    context,
    duel,
    playerId,
    cardInstanceId,
    spellTrapZoneIndex,
    requestedSourceZone, effectId,
  );
  if (!availability.available) {
    throw new GameRuleError(availability.code, availability.message);
  }
  return availability;
}

function unavailable(
  code: GameRuleErrorCode,
  message: string,
): SpellActivationFailure {
  return { available: false, code, message };
}
