import { trapSetTurnEligible } from "../trap-set-turn.js";
import { getSpecialSummonEligibility } from "../effects/special-summon.js";
import { canApplySummonGrant } from "./additional-summon.js";
import { entryProhibited } from "./continuous-influence.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import { moveCardObject, type CardMovementResult } from "../card-movement.js";
import { responseSourceAvailable } from "../responded-source.js";
import { matchingReturnCandidates } from "../effects/return-to-owner.js";
import { massPositionFailure } from "../effects/mass-position-eligibility.js";
import { hasOnlyZeroLifePointActions } from "../effects/life-point-amount.js";
import { assertLifePointCosts } from "../effects/pay-life-points.js";
import { damageStepAllowsEffectActivation } from "../damage-effect-eligibility.js";
import { lacksCounterRequirements } from "../effects/counter-requirements.js";
import { matchingDestructionRequirementsAreMet } from "../effects/matching-destruction-eligibility.js";
import { triggeringAttackerReference } from "../trigger-event-binding.js";
import { declarationCardResponseEligibility } from "../declaration-card-response.js";
import type { ActivationOath } from "../../domain/activation-oath.js";
import type { PlayingDuelState } from "../../domain/duel-state.js";
import { meetsActivationCondition, meetsLifePointsCondition } from "../activation-condition.js";
import { meetsActivationOaths } from "../activation-oaths.js";
import {
  spellTrapCardActivationEffect,
  continuousTrapEffectById,
  resolutionActionsOf,
  trapEffectForActivation,
  type ContinuousTrapIndependentEffect,
  type SpellEffect,
  type TrapCardDefinition,
} from "../../domain/card.js";
import { matchesAttempt, waitingForSummonResponse } from "./summon-eligibility.js";
import { matchesResponse } from "../condition-response.js";
import { declaredDrawRequirementsAreMet, declaredMillRequirementsAreMet } from "../effects/draw-requirements.js";
import type { CardInState } from "../../domain/card-filter.js";
import type { CardInstance, PlayerId, PlayerState, PlayingGameState, SpellTrapInstance } from "../../domain/state.js";
import { getOpponentPlayerId } from "../../domain/state.js";
import { GameRuleError, type GameRuleErrorCode } from "../errors.js";
import { confirmsHand, canSelectCards } from "../effects/card-selection.js";
import { compatibleCardSelectionCandidates } from "../effects/linked-card-selection.js";
import { getTargetCandidates, meetsTargetDistribution } from "../effects/target.js";
import type { RuleContext } from "./context.js";
import { assertCardActivationAvailable } from "./card-name-card-activation-usage.js";
import { assertEffectTurnUsageAvailable } from "./effect-turn-usage.js";

interface TrapActivationFailure {
  readonly available: false;
  readonly code: GameRuleErrorCode;
  readonly message: string;
}

export interface TrapActivationContext {
  readonly available: true;
  readonly activationOaths: readonly ActivationOath[];
  readonly player: PlayerState;
  readonly definition: TrapCardDefinition;
  readonly effect: SpellEffect | ContinuousTrapIndependentEffect;
  readonly sourceCard: CardInstance;
  readonly sourceZoneIndex: number;
  readonly sourceMovement?: CardMovementResult;
  readonly preparedState: PlayingGameState;
  readonly targetCandidatesById: ReadonlyMap<number, readonly CardInState[]>;
  readonly cardSelectionCandidatesById: ReadonlyMap<number, readonly CardInState[]>;
  readonly carriedEffectId?: number;
  readonly declarationAttacker?: import("../../domain/card-object.js").CardObjectId;
  readonly declarationEligibility?: import("../../domain/trigger.js").TriggerEligibility;
}

export type TrapActivationAvailability = TrapActivationContext | TrapActivationFailure;

export function continuousTrapQuickEligible(context: RuleContext, state: PlayingGameState,
  playerId: PlayerId, effect: Extract<ContinuousTrapIndependentEffect, { activationType: "quick" }>,
  source: CardInstance): boolean {
  if (effect.activationCondition && !meetsLifePointsCondition(state, playerId, effect.activationCondition)) return false;
  if (state.pendingSummon && waitingForSummonResponse(state))
    return !!effect.summonNegation &&
      matchesAttempt(context, effect.summonNegation, state.pendingSummon, playerId, state.activePlayerId);
  if (!effect.activationEligibility) return !effect.summonNegation;
  return responseSourceAvailable(state, effect) &&
    matchesResponse(context.cardsById, state, playerId, effect.activationEligibility.matchers, source);
}

export function getTrapActivationAvailability(
  context: RuleContext,
  duel: PlayingDuelState,
  playerId: PlayerId,
  cardInstanceId: string,
  effectId?: number,
): TrapActivationAvailability {
  const state = duel.state;
  if (state.players[playerId].currentInfluences.some(({ operation }) =>
    operation.type === "prohibit_activation" && operation.cardType === "trap"))
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "An effect prohibits trap card activation");
  if (state.triggerTiming !== undefined && (state.triggerTiming.layer !== "hidden_optional" ||
      state.triggerTiming.pendingTriggerSelection !== undefined)) {
    return unavailable("ACTION_NOT_ALLOWED_IN_PHASE", "Trap responses require SEGOC 7");
  }
  if (state.chainLifecycle?.status === "chain_resolving") {
    return unavailable("ACTION_NOT_ALLOWED_IN_PHASE", "Traps cannot be activated during Chain resolution");
  }
  if (playerId !== state.priorityPlayerId) return unavailable("NOT_ACTIVE_PLAYER", "Player does not hold response priority");
  const latestSpeed = state.chainLifecycle?.status === "chain_building"
    ? state.chainLifecycle.chains.at(-1)?.spellSpeed : undefined;
  const player = state.players[playerId];
  const setIndex = player.spellTrapZone.findIndex((card) =>
    card?.instanceId === cardInstanceId && card.presentation === "face_down"
  );
  const setCard = player.spellTrapZone[setIndex];
  const handIndex = setCard ? -1 : player.hand.findIndex(card => card.instanceId === cardInstanceId);
  const handCard = player.hand[handIndex];
  if (handCard && entryProhibited(context, state, handCard.definitionId))
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "A declaration prevents field entry");
  const origin = setCard ?? handCard;
  if (!origin) {
    return unavailable("CARD_NOT_IN_HAND", "Trap is neither set nor in the activating player's hand");
  }
  const definition = context.cardsById.get(origin.definitionId);
  if (definition === undefined) {
    return unavailable("UNKNOWN_CARD_DEFINITION", `Unknown card definition: ${origin.definitionId}`);
  }
  if (definition.cardType !== "trap") {
    return unavailable("CARD_NOT_SPELL", `Card is not a supported Trap: ${origin.definitionId}`);
  }
  if (handCard) {
    if (definition.trapType !== "normal" || !definition.handActivationCondition)
      return unavailable("CARD_NOT_IN_HAND", "This Trap must be set before activation");
    if (!meetsActivationCondition(context, duel, playerId, definition.handActivationCondition))
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "Trap hand activation condition is not met");
  }
  const sourceZoneIndex = handCard ? player.spellTrapZone.indexOf(null) : setIndex;
  if (sourceZoneIndex < 0) return unavailable("SPELL_TRAP_ZONE_OCCUPIED", "No free Spell/Trap Zone");
  const spellSpeed = trapActivationSpeed(definition);
  if (latestSpeed !== undefined && spellSpeed < latestSpeed) {
    return unavailable("ACTION_NOT_ALLOWED_IN_PHASE", "Trap speed cannot respond to the current Chain");
  }
  const activationEffect = spellTrapCardActivationEffect(definition.effects);
  if (activationEffect === undefined && definition.trapType !== "continuous") {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "This Trap has no card activation effect");
  }
  if (!meetsActivationCondition(context, duel, playerId, definition.activationCondition)) {
    if (definition.trapType === "counter") {
      if (definition.activationCondition?.type === "own_face_up_monster_exists") {
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "This Counter Trap requires a matching face-up monster on your field");
      }
      if (definition.activationCondition?.type === "damage_step") {
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "This Counter Trap requires the Damage Step");
      }
      if (definition.activationCondition?.type === "own_face_up_same_level_pair") {
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "This Counter Trap requires two face-up monsters of the same Level on your field");
      }
      return unavailable("EFFECT_CANNOT_BE_APPLIED", definition.activationCondition?.type === "battle_phase"
        ? "This Counter Trap requires the Battle Phase"
        : "The activating player's graveyard must contain no monsters");
    }
    switch (definition.activationCondition?.type) {
      case "own_face_up_race_atk":
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "This Trap requires a face-up monster of the specified race and minimum ATK on your field");
      case "chain_distinct_card_names":
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "This Trap requires enough Chain Links with distinct card names");
      case "opponent_turn":
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "This Trap requires the opponent's turn");
      case "all_of":
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "Not all Trap activation conditions are met");
      case "battle_phase_end":
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "This Trap requires the end of the Battle Phase");
      case "main_phase":
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "This Trap requires a Main Phase");
      case "self_main_phase":
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "This Trap requires the activating player's Main Phase");
      case "life_points":
      case "life_point_deficit":
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "The card activation life points condition is not met");
      default:
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "The card activation zone count condition is not met");
    }
  }
  const carriedEffect = effectId === undefined || activationEffect?.effectId === effectId ? undefined : continuousTrapEffectById(definition, effectId);
  if (effectId !== undefined && activationEffect?.effectId !== effectId && (carriedEffect === undefined ||
      !("mayActivateWithCard" in carriedEffect) || carriedEffect.mayActivateWithCard !== true)) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "This effect cannot be activated with the Trap card");
  }
  if (carriedEffect?.activationType === "quick" && !continuousTrapQuickEligible(context, state, playerId, carriedEffect, origin))
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "Carried Trap effect conditions are not met");
  if (waitingForSummonResponse(state) && state.pendingSummon) {
    const branch = definition.trapType === "counter" && definition.effects[0].summonNegation;
    if (!(carriedEffect?.activationType === "quick" && carriedEffect.summonNegation) &&
        (!branch || !matchesAttempt(context, branch, state.pendingSummon, playerId, state.activePlayerId)))
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "Trap cannot negate this Summon");
  } else if (definition.trapType === "counter" && definition.effects[0].activationEligibility.type === "summon_response") {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "Trap requires a pending Summon procedure");
  } else if (activationEffect !== undefined && "activationEligibility" in activationEffect &&
      activationEffect.activationEligibility?.type === "condition_response" &&
      (!responseSourceAvailable(state, activationEffect) ||
       !matchesResponse(context.cardsById, state, playerId,
         activationEffect.activationEligibility.matchers, origin))) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "Trap requires a matching current Chain Link");
  }
  if (activationEffect && "activationOaths" in activationEffect &&
      !meetsActivationOaths(context, duel, playerId, activationEffect.activationOaths ?? []))
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "Activation oath excludes a prior actual action this turn");
  const declarationResponse = activationEffect !== undefined && "activationEligibility" in activationEffect &&
    (activationEffect.activationEligibility?.type === "event_response" || activationEffect.activationEligibility?.type === "summon_success");
  const declarationEligibility = declarationResponse
    ? declarationCardResponseEligibility(context, duel, playerId, origin, activationEffect.effectId,
      activationEffect.activationEligibility?.type === "summon_success" ? activationEffect.activationEligibility : undefined) : undefined;
  if (declarationResponse && !declarationEligibility) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "Trap requires its current event and response priority");
  }
  const activatedMembers = [activationEffect, carriedEffect].filter(member => member !== undefined);
  if ((state.battleStep === "damage" || definition.trapType === "normal") && (activatedMembers.length === 0 ||
      !activatedMembers.every(member => damageStepAllowsEffectActivation(state, member, { definition, activationKind: "card_activation" })))) {
    return unavailable("ACTION_NOT_ALLOWED_IN_PHASE", "Trap activation is not permitted at this timing");
  }
  const effect = carriedEffect ?? trapEffectForActivation(definition);
  try {
    assertLifePointCosts(player.lifePoints, effect.cost);
    assertCardActivationAvailable(state, playerId, definition);
    assertEffectTurnUsageAvailable(state, origin, definition, effect, playerId);
  } catch (error) {
    if (error instanceof GameRuleError) return unavailable(error.code, error.message);
    throw error;
  }
  if (setCard && (!trapSetTurnEligible(definition, setCard.setAtTurnNumber, state.turnNumber) ||
      (setCard.setAtTurnNumber === state.turnNumber && definition.trapType === "normal" &&
        !meetsActivationCondition(context, duel, playerId, definition.setTurnActivationCondition)))) {
    return unavailable("ACTION_NOT_ALLOWED_IN_PHASE", "A Trap cannot be activated in the turn it was set");
  }
  const sourceMovement = handCard ? moveCardObject(state.players,
    { objectId: cardObjectIdOf(handCard), playerId, zone: "hand", zoneIndex: handIndex },
    { playerId, zone: "spell_trap_zone", zoneIndex: sourceZoneIndex, presentation: "face_up" },
  ) : undefined;
  const { setAtTurnNumber: _setAtTurnNumber, ...withoutSetTurn }: SpellTrapInstance =
    sourceMovement?.movement.toObject.card ?? origin;
  const faceUpCard = { ...withoutSetTurn, presentation: "face_up" as const };
  const preparedZoneCard = definition.trapType === "continuous"
    ? { ...faceUpCard, continuousCardActivation: "pending" as const,
        ...(definition.activationCounters && { counters: { ...definition.activationCounters } }) }
    : faceUpCard;
  const sourceCard: CardInstance = {
    instanceId: preparedZoneCard.instanceId,
    zoneVersion: preparedZoneCard.zoneVersion,
    definitionId: preparedZoneCard.definitionId,
    ownerId: preparedZoneCard.ownerId,
  };
  const preparedState: PlayingGameState = {
    ...state,
    players: sourceMovement?.players ?? {
      ...state.players,
      [playerId]: {
        ...player,
        spellTrapZone: player.spellTrapZone.map((slot, index) =>
          index === sourceZoneIndex ? preparedZoneCard : slot
        ),
      },
    },
  };
  const declaration = declarationEligibility?.matchedEvents[0];
  const declarationAttacker = declaration && declarationResponse && activationEffect.activationEligibility?.type === "event_response"
    ? triggeringAttackerReference(duel.timeline, declaration).card : undefined;
  const targetCandidatesById = new Map<number, readonly CardInState[]>();
  const cardSelectionCandidatesById = new Map<number, readonly CardInState[]>();
  if (!declaredMillRequirementsAreMet(preparedState, effect, playerId)) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "The Deck does not meet the send-to-grave requirements");
  }
  if (!declaredDrawRequirementsAreMet(preparedState, effect, playerId)) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "Trap effect draws exceed the available cards");
  }
  if (lacksCounterRequirements(context, preparedState, playerId, effect, sourceCard))
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "Counter requirements are not met");
  if (!matchingDestructionRequirementsAreMet(context, preparedState, effect, playerId)) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "The destroy action has no card it can currently affect");
  }
  const positionFailure = massPositionFailure(context, preparedState, playerId, effect);
  if (positionFailure) return unavailable("EFFECT_CANNOT_BE_APPLIED", positionFailure);
  if (hasOnlyZeroLifePointActions(context, preparedState, playerId, effect, sourceCard, declarationAttacker)) {
    return unavailable("EFFECT_CANNOT_BE_APPLIED", "No positive LP amount");
  }
  for (const action of [...effect.activation, ...resolutionActionsOf(effect)]) {
    if (action.actionType === "special_summon" && action.source.type === "effect_source" &&
        definition.trapType === "continuous" && definition.normalMonsterForm && !action.requires &&
        !getSpecialSummonEligibility(context, preparedState, playerId,
          { card: sourceCard, playerId, zone: "spell_trap_zone", zoneIndex: sourceZoneIndex },
          action.summonMethod ?? "special_summon", action).allowed)
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "This Trap cannot be Special Summoned");
    if (action.actionType === "apply_player_influence" && !action.requires &&
        !canApplySummonGrant(preparedState, playerId, action))
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "An additional summon cannot be granted");
    if (action.actionType === "return_to_owner_hand" && action.source.type === "matching" && !action.requires &&
        !matchingReturnCandidates(context, preparedState, playerId, action.source.filter, sourceCard).length) {
      return unavailable("EFFECT_CANNOT_BE_APPLIED", "No matching card can be returned");
    }
    if (action.actionType === "selection" && action.selection.type === "target") {
      const candidates = getTargetCandidates(context, preparedState, playerId, action.selection, sourceCard, effect, declarationAttacker, "before_cost");
      if (candidates.length < action.selection.target.count.minimum ||
          !meetsTargetDistribution(action.selection.target, candidates, playerId)) {
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "Trap effect does not have enough legal targets");
      }
      targetCandidatesById.set(action.selection.target.targetID, candidates);
    } else if (action.actionType === "selection" && action.selection.type === "choose_cards") {
      if (confirmsHand(action.selection) ||
          typeof action.selection.resolutionShortfall === "object" || ("requires" in action && action.requires)) continue;
      const candidates = compatibleCardSelectionCandidates(
        context, preparedState, playerId, effect, action.selection, { card: sourceCard },
      );
      if (!canSelectCards(context, action.selection, candidates)) {
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "Trap effect does not have enough selectable cards");
      }
      cardSelectionCandidatesById.set(action.selection.selectionID, candidates);
    } else if (action.actionType === "send_to_grave" && action.source.type === "deck_top" &&
        action.source.player.type === "relative_player") {
      const affectedPlayerId = action.source.player.relativePlayer === "self"
        ? playerId : getOpponentPlayerId(playerId);
      if (preparedState.players[affectedPlayerId].deck.length < action.source.count) {
        return unavailable("EFFECT_CANNOT_BE_APPLIED", "Trap effect requires the declared deck card count at activation");
      }
    }
  }
  return {
    ...(declarationAttacker === undefined ? {} : { declarationAttacker }),
    ...(declarationEligibility === undefined ? {} : { declarationEligibility }),
    available: true, activationOaths: activationEffect && "activationOaths" in activationEffect ? activationEffect.activationOaths ?? [] : [], player, definition, effect, sourceCard, sourceZoneIndex, preparedState,
    targetCandidatesById, cardSelectionCandidatesById,
    ...(sourceMovement && { sourceMovement }),
    ...(carriedEffect === undefined ? {} : { carriedEffectId: carriedEffect.effectId }),
  };
}

export function validateTrapActivation(
  context: RuleContext,
  duel: PlayingDuelState,
  playerId: PlayerId,
  cardInstanceId: string,
  effectId?: number,
): TrapActivationContext {
  const availability = getTrapActivationAvailability(context, duel, playerId, cardInstanceId, effectId);
  if (!availability.available) throw new GameRuleError(availability.code, availability.message);
  return availability;
}

function unavailable(code: GameRuleErrorCode, message: string): TrapActivationFailure {
  return { available: false, code, message };
}

export function trapActivationSpeed(definition: TrapCardDefinition): 2 | 3 {
  return definition.trapType === "counter" ? 3 : 2;
}
