import { leveledMonster } from "../materials/level.js";
import { monsterZoneDefinition, retainsTrapType } from "../../domain/monster-properties.js";
import { conflictsWithSummonPresence } from "../rules/summon-presence.js";
import { deckSummonSources, entryProhibited } from "../rules/continuous-influence.js";
import { conflictsWithFaceUpName } from "../rules/unique-face-up-name.js";
import { specialSummonsProhibited } from "../rules/continuous-influence.js";
import { liveMonsterStatInputs, fusionStatModifiers, summonStatModifiers, type MonsterStatModifier } from "../../domain/monster-stat.js";
import { getMonsterCardDefinition, replacePlayer } from "../rules/shared.js";
import { monsterAt, withMonsterAt, emptyMainMonsterIndices, linkedExtraDeckIndices, extraDeckSummonIndices, isMonsterZoneIndex } from "../../domain/monster-zones.js";
import { controlsFaceUpCard } from "../rules/face-up-card.js";
import { isEventTriggerMonsterEffect, resolutionActionsOf, type MonsterCardEffect,
  type ResolutionAction, type SpecialSummonAction } from "../../domain/card.js";
import { getPlayerActionPermission, type PlayerActionPermission } from "../player-influences.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import { deckAccess, NO_DECK_ACCESS } from "../../domain/deck-access.js";
import { getOpponentPlayerId, type PlayingGameState } from "../../domain/state.js";
import type { CardInState } from "../../domain/card-filter.js";
import type { DomainEventDraft, EventCause, OperationResult } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import {
  type XyzAttachment,
  cardMovedEvent,
  locateCardObject,
  moveCardObject, moveCardObjects,
} from "../card-movement.js";
import { cardEventReference, createEventGroup, createOperationResult } from "../timeline.js";
import type { RuleContext } from "../rules/context.js";
import type { SpecialSummonParameters } from "./special-summon-input.js";

/** Failure to revive the source does not prevent a mandatory GY trigger. */
export function isMandatorySourceRevival(effect: MonsterCardEffect): boolean {
  return isEventTriggerMonsterEffect(effect) && !effect.optional &&
    effect.activationLocation === "graveyard" &&
    resolutionActionsOf(effect).some(action => action.actionType === "special_summon" &&
      action.source.type === "effect_source");
}

type SummonMethod = "link_summon" | "special_summon" | "fusion_summon" | "ritual_summon" | "synchro_summon" | "xyz_summon";
type RitualSource = Pick<Extract<ResolutionAction, { actionType: "ritual_summon" }>, "ritualMonsterSource">;
type SummonConditions = RitualSource & { readonly effectSourceId?: number | undefined; readonly handProcedure?: true; readonly contactProcedure?: true } & Partial<Pick<SpecialSummonAction,
  "simultaneousFromDeck" | "simultaneousFromHand" | "simultaneousFromGraveyard" | "steps" | "source" |
  "ignoreNormalSummonableMonsterConditions" | "ignoreFusionRevivalConditions" | "ignoreRitualRevivalConditions">>;

export type SpecialSummonEligibility =
  | { readonly allowed: true; readonly target: CardInState & {
      readonly zone: "graveyard" | "banished" | "hand" | "deck" | "extra_deck" | "spell_trap_zone";
    } }
  | { readonly allowed: false; readonly reason:
      "source_missing" | "unknown_definition" | "not_monster" | "unsupported_source" |
      "method_not_allowed" | "continuous_influence_not_allowed" | "revival_not_allowed" | "no_available_zone"; readonly permission?: PlayerActionPermission }
  | { readonly allowed: false; readonly reason: "player_influence_not_allowed"; readonly permission: PlayerActionPermission };

export function summonPositions<T extends SpecialSummonParameters["position"]>(
  context: RuleContext, target: CardInState, positions: readonly T[],
): readonly T[] {
  const definition = context.cardsById.get(target.card.definitionId);
  return definition?.cardType === "monster" && definition.monsterTraits.includes("link")
    ? positions.filter(position => position === "attack") : positions;
}

/** Material procedures check space per set. Other summons use the current field. */
export function getSpecialSummonSourceEligibility(
  context: RuleContext,
  state: PlayingGameState,
  receivingPlayerId: 0 | 1,
  target: CardInState,
  summonMethod: SummonMethod,
  conditions: SummonConditions = {},
): SpecialSummonEligibility {
  const located = locateCardObject(state.players, {
    objectId: cardObjectIdOf(target.card), playerId: target.playerId,
    zone: target.zone, zoneIndex: target.zoneIndex,
  });
  if (located === undefined) return { allowed: false, reason: "source_missing" };
  const raw = context.cardsById.get(located.card.definitionId);
  const trapMonster = target.zone === "spell_trap_zone" && retainsTrapType(raw) &&
    conditions.source?.type === "effect_source";
  const definition = trapMonster || (conditions.source?.type === "effect_source" && target.zone === "graveyard" &&
      raw?.cardType === "trap" && !retainsTrapType(raw))
    ? monsterZoneDefinition(raw) : raw;
  if (definition === undefined) return { allowed: false, reason: "unknown_definition" };
  if (definition.cardType !== "monster") return { allowed: false, reason: "not_monster" };
  if (entryProhibited(context, state, located.card.definitionId))
    return { allowed: false, reason: "continuous_influence_not_allowed" };
  if (conflictsWithFaceUpName(context, state, located.card, receivingPlayerId))
    return { allowed: false, reason: "method_not_allowed" };
  if (!isSpecialSummonSource(target)) return { allowed: false, reason: "unsupported_source" };
  if (target.zone === "spell_trap_zone") {
    const slot = state.players[target.playerId].spellTrapZone[located.zoneIndex];
    const pendulum = slot?.presentation === "face_up" && slot.pendulumZone &&
      (conditions.source?.type === "target" || conditions.source?.type === "effect_source" && slot.pendulumZone === "resolved");
    const equipment = conditions.source?.type === "effect_source" &&
      state.equipRelations?.some(r => r.sourceEffectId && isSameCardObject(r.source, located.card));
    if (!pendulum && !equipment && !(trapMonster && slot?.presentation === "face_up")) return { allowed: false, reason: "unsupported_source" };
  }
  const current: typeof target = { ...target, card: located.card, zoneIndex: located.zoneIndex,
    ...(target.zone === "extra_deck" ? { extraDeckPresentation: located.extraDeckPresentation } : {}),
    ...(target.zone === "banished" ? {
      banishedPresentation: state.players[target.playerId].banishedCards[located.zoneIndex]!.presentation,
    } : {}),
  };
  if ((target.zone === "extra_deck" && (target.extraDeckPresentation === undefined || !current.extraDeckPresentation)) ||
      (target.zone === "banished" && target.banishedPresentation === undefined)) {
    return { allowed: false, reason: "unsupported_source" };
  }
  const link = definition.monsterTraits.includes("link");
  if (link && summonMethod === "special_summon" && current.zone === "graveyard") {
    if (located.card.properlySummonedBy !== "link_summon")
      return { allowed: false, reason: "revival_not_allowed" };
    if (conditions.steps && !summonPositions(context, current, conditions.steps[1].options).length)
      return { allowed: false, reason: "method_not_allowed" };
  } else if (link !== (summonMethod === "link_summon") ||
      (current.zone === "extra_deck" && current.extraDeckPresentation === "face_up" &&
        !definition.monsterTraits.includes("pendulum")))
    return { allowed: false, reason: "method_not_allowed" };
  const synchro = definition.monsterTraits.includes("synchro");
  const xyz = definition.monsterTraits.includes("xyz");
  if (summonMethod === "link_summon" || summonMethod === "synchro_summon" || summonMethod === "xyz_summon") {
    const recipe = summonMethod === "link_summon" ? definition.linkMaterials :
      summonMethod === "xyz_summon" ? xyz && definition.xyzMaterials : synchro && definition.synchroMaterials;
    if (!recipe || current.zone !== "extra_deck" ||
        current.extraDeckPresentation !== "face_down" || current.playerId !== receivingPlayerId ||
        located.card.ownerId !== receivingPlayerId || located.card.properlySummonedBy !== undefined ||
        conditions.steps || conditions.ignoreNormalSummonableMonsterConditions ||
        conditions.ignoreFusionRevivalConditions || conditions.ignoreRitualRevivalConditions)
      return { allowed: false, reason: "method_not_allowed" };
  } else if (synchro || xyz) {
    if (summonMethod !== "special_summon") return { allowed: false, reason: "method_not_allowed" };
    if ((current.zone === "graveyard" || current.zone === "banished" || current.zone === "spell_trap_zone") &&
        (synchro && located.card.properlySummonedBy !== "synchro_summon" ||
          xyz && (located.card.properlySummonedBy !== "xyz_summon" ||
            current.zone === "banished" && current.banishedPresentation !== "face_up")))
      return { allowed: false, reason: "revival_not_allowed" };
  }
  const ritual = definition.monsterTraits.includes("ritual");
  if (summonMethod === "ritual_summon") {
    const permittedSource = current.zone === "hand" ||
      (current.zone === "graveyard" && conditions.ritualMonsterSource === "hand_or_graveyard");
    if (!ritual || !permittedSource || current.playerId !== receivingPlayerId ||
        conditions.ignoreNormalSummonableMonsterConditions || conditions.ignoreFusionRevivalConditions ||
        conditions.ignoreRitualRevivalConditions) return { allowed: false, reason: "method_not_allowed" };
  } else if (ritual) {
    if (summonMethod !== "special_summon" || (current.zone !== "graveyard" && current.zone !== "banished"))
      return { allowed: false, reason: "method_not_allowed" };
    if (located.card.properlySummonedBy !== "ritual_summon")
      return { allowed: false, reason: "revival_not_allowed" };
  }
  if (target.zone === "extra_deck" &&
      definition.extraDeckSpecialSummonRestriction === "fusion_summon_only" &&
      summonMethod !== "fusion_summon") return { allowed: false, reason: "method_not_allowed" };
  if (current.zone === "extra_deck" && definition.extraDeckSpecialSummonRestriction === "send_field_fusion_materials" &&
      (!conditions.contactProcedure || summonMethod !== "special_summon" || current.extraDeckPresentation !== "face_down" ||
        current.playerId !== receivingPlayerId || current.card.ownerId !== receivingPlayerId || current.card.properlySummonedBy))
    return { allowed: false, reason: "method_not_allowed" };
  const fusionRevival = (current.zone === "graveyard" || current.zone === "banished") &&
    definition.monsterTraits.includes("fusion");
  if (fusionRevival && located.card.properlySummonedBy !== "fusion_summon" && located.card.properlySummonedBy !== "contact_summon") {
    return { allowed: false, reason: "revival_not_allowed" };
  }
  const restriction = definition.specialSummonRestriction;
  if (typeof restriction === "object" && restriction.type === "by_card_effect_only" &&
      restriction.cardId !== conditions.effectSourceId) return { allowed: false, reason: "method_not_allowed" };
  if (restriction === "synchro_summon_only" && summonMethod !== "synchro_summon")
    return { allowed: false, reason: "method_not_allowed" };
  if (restriction === "hand_procedure_only" &&
      (!conditions.handProcedure || current.zone !== "hand" || summonMethod !== "special_summon"))
    return { allowed: false, reason: "method_not_allowed" };
  const revival = summonMethod === "special_summon" && (current.zone === "graveyard" ||
    (current.zone === "banished" && current.banishedPresentation === "face_up"));
  if (restriction === "ritual_summon_only" && summonMethod !== "ritual_summon" &&
      !(revival && ritual && conditions.ignoreRitualRevivalConditions)) {
    return { allowed: false, reason: "method_not_allowed" };
  }
  if (restriction === "fusion_summon_only" && summonMethod !== "fusion_summon" &&
      !(revival && fusionRevival && conditions.ignoreFusionRevivalConditions)) {
    return { allowed: false, reason: "method_not_allowed" };
  }
  const blocked = restriction === "cannot_special_summon" ||
    (typeof restriction === "object" && (
      (restriction.type === "not_from_graveyard" && current.zone === "graveyard") ||
      (restriction.type === "not_from_deck" && current.zone === "deck") ||
      (restriction.type === "requires_face_up_card" && !controlsFaceUpCard(state.players[receivingPlayerId], restriction.cardId))));
  const ignoresRestriction = !ritual && summonMethod === "special_summon" && conditions.ignoreNormalSummonableMonsterConditions;
  if (blocked && !ignoresRestriction) {
    return { allowed: false, reason: "method_not_allowed" };
  }
  // Each participant summons onto their own field, even when the opponent activated the effect.
  // Card owner and source player must not determine the affected player.
  const performingPlayerId = receivingPlayerId;
  const permission = getPlayerActionPermission(state, { performingPlayerId,
    actionType: "special_summon", fromZone: current.zone, product: definition, fusionSummon: summonMethod === "fusion_summon",
    ...(summonMethod === "link_summon" && definition.linkArrows && { linkSummonRating: definition.linkArrows.length }) });
  if (!permission.allowed) return { allowed: false, reason: "player_influence_not_allowed", permission };
  const orderedStep = conditions.steps && !conditions.simultaneousFromDeck && !conditions.simultaneousFromHand &&
    !conditions.simultaneousFromGraveyard;
  if ((summonMethod === "link_summon" || orderedStep) && conflictsWithSummonPresence(context, state, receivingPlayerId, definition))
    return { allowed: false, reason: "continuous_influence_not_allowed" };
  if (specialSummonsProhibited(context, state)) return { allowed: false, reason: "continuous_influence_not_allowed" };
  return { allowed: true, target: current };
}

export function getSpecialSummonEligibility(
  context: RuleContext,
  state: PlayingGameState,
  receivingPlayerId: 0 | 1,
  target: CardInState,
  summonMethod: SummonMethod,
  conditions: SummonConditions = {},
) {
  const result = getSpecialSummonSourceEligibility(context, state, receivingPlayerId, target,
    summonMethod, conditions);
  if (!result.allowed) return result;
  const player = state.players[receivingPlayerId];
  const zoneIndices = summonMethod === "link_summon" ? linkedExtraDeckIndices(state.players, receivingPlayerId, context.cardsById, { card: result.target.card })
    : result.target.zone === "extra_deck"
    ? extraDeckSummonIndices(player, state.players[getOpponentPlayerId(receivingPlayerId)], result.target.extraDeckPresentation!)
    : emptyMainMonsterIndices(player);
  return zoneIndices.length ? { ...result, zoneIndices }
    : { allowed: false, reason: "no_available_zone" } as const;
}

export function specialSummonIsApplicable(
  context: RuleContext,
  state: PlayingGameState,
  receivingPlayerId: 0 | 1,
  target: CardInState,
  summonMethod: "special_summon" | "fusion_summon",
  conditions: SummonConditions = {},
): boolean {
  return getSpecialSummonEligibility(context, state, receivingPlayerId, target, summonMethod,
    conditions).allowed;
}

function summonNegation(cause: EventCause, turnNumber: number) {
  if (!("source" in cause) || cause.source !== "effect_resolution") throw Error("Missing summon negation source");
  return { definitionId: cause.sourceCard.definitionId, activationEvent: cause.activationEvent,
    lifetime: "while_face_up" as const, turnNumber };
}

// The mark belongs to the new field object and shares the summon timing.
function summonSuccess(summons: Extract<DomainEventDraft, { type: "monster_special_summoned" }>[],
  negation: ReturnType<typeof summonNegation> | undefined) {
  return createEventGroup(negation ? [...summons, ...summons.map(({ card, cause }) => ({
    type: "monster_negation" as const, cause, card, negation, change: "applied" as const,
  }))] : summons);
}

type EffectSummon = SpecialSummonParameters & {
  summonStats?: { change: NonNullable<SpecialSummonAction["statChange"]>; activation: MonsterStatModifier["activation"];
    actionPath: readonly [number, number] };
  levelGain?: number | undefined;
  banishOnLeave?: true | undefined;
  asGeminiSummoned?: true | undefined;
  negateEffects?: true | undefined;
  cannotAttack?: SpecialSummonAction["cannotAttack"];
  destroyAtEndPhase?: true | undefined;
  sameNameFusionMaterial?: boolean;
  fusionStats?: { count: number; gainOriginalAtk: boolean; activation: MonsterStatModifier["activation"];
    actionPath: readonly [number, number] };
};

type UnmodifiedSummon = Omit<SpecialSummonParameters, "summonMethod" | keyof SummonConditions> & {
  readonly ignoreNormalSummonableMonsterConditions?: never;
  readonly ignoreFusionRevivalConditions?: never;
  readonly ignoreRitualRevivalConditions?: never;
};

export function specialSummonWithMovementEvent(
  context: RuleContext,
  state: PlayingGameState,
  ...[parameters, cause, movementCause]:
    | [EffectSummon | (UnmodifiedSummon & RitualSource & { readonly summonMethod: "ritual_summon" }), EventCause, "effect_resolution"]
    | [UnmodifiedSummon & { readonly summonMethod: "xyz_summon"; readonly attachment: XyzAttachment },
        Extract<EventCause, { inputType: "xyz_summon" }>, "summon_procedure"]
    | [UnmodifiedSummon & { readonly summonMethod: "link_summon"; readonly position: "attack" }, Extract<EventCause, { inputType: "link_summon" }>, "summon_procedure"]
    | [UnmodifiedSummon & { readonly summonMethod: "synchro_summon" }, Extract<EventCause, { inputType: "synchro_summon" }>, "summon_procedure"]
    | [UnmodifiedSummon & { readonly summonMethod?: "special_summon"; readonly levelGain?: number }, EventCause, "summon_procedure"]
): OperationResult<PlayingGameState> {
  const { receivingPlayerId, zoneIndex, position, summonMethod = "special_summon" } = parameters;
  if ((summonMethod === "link_summon" || summonMethod === "synchro_summon" || summonMethod === "xyz_summon") && (movementCause !== "summon_procedure" ||
      !("inputType" in cause) || cause.inputType !== summonMethod ||
      cause.playerId !== receivingPlayerId || cause.turnNumber !== state.turnNumber ||
      !isSameCardObject(cause.target, parameters.target.card)))
    throw new GameRuleError("SPECIAL_SUMMON_METHOD_NOT_ALLOWED", "Extra Deck summon requires its own procedure");
  const contact = movementCause === "summon_procedure" && "inputType" in cause && cause.inputType === "contact_summon";
  const eligibility = getSpecialSummonEligibility(context, state, receivingPlayerId, parameters.target, summonMethod,
    movementCause === "effect_resolution" ? { ...parameters,
      effectSourceId: "source" in cause && cause.source === "effect_resolution" ? cause.sourceCard.definitionId : undefined,
    } : contact ? { contactProcedure: true } :
      "inputType" in cause && cause.inputType === "special_summon_monster" ? { handProcedure: true } : undefined);
  if (!eligibility.allowed) {
    const codes = {
      source_missing: parameters.target.zone === "graveyard"
        ? "SPECIAL_SUMMON_TARGET_NOT_IN_GRAVEYARD" : "SPECIAL_SUMMON_CARD_NOT_IN_SOURCE",
      unknown_definition: "UNKNOWN_CARD_DEFINITION",
      not_monster: "CARD_NOT_MONSTER",
      unsupported_source: "SPECIAL_SUMMON_SOURCE_NOT_SUPPORTED",
      method_not_allowed: "SPECIAL_SUMMON_METHOD_NOT_ALLOWED",
      revival_not_allowed: "SPECIAL_SUMMON_REVIVAL_NOT_ALLOWED",
      no_available_zone: "MONSTER_ZONE_OCCUPIED",
      continuous_influence_not_allowed: "SPECIAL_SUMMON_PLAYER_PROHIBITED",
      player_influence_not_allowed: "SPECIAL_SUMMON_PLAYER_PROHIBITED",
    } as const;
    throw new GameRuleError(codes[eligibility.reason], `Special Summon is not allowed: ${eligibility.reason}`);
  }
  const target = eligibility.target;
  if (!summonPositions(context, target, [position]).length)
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Link Monsters require attack position");
  const sourceCard = target.card;
  const slots = context.ruleset.zones.monster.slots;
  if (!isMonsterZoneIndex(slots, zoneIndex)) {
    throw new GameRuleError("ZONE_INDEX_OUT_OF_RANGE", `Invalid monster-zone index: ${zoneIndex}`);
  }
  if (!eligibility.zoneIndices.includes(zoneIndex)) {
    throw new GameRuleError("MONSTER_ZONE_OCCUPIED", `Monster zone ${zoneIndex} unavailable for this summon`);
  }

  const movement = moveCardObject(
    state.players,
    {
      objectId: cardObjectIdOf(sourceCard), playerId: target.playerId,
      zone: target.zone, zoneIndex: target.zoneIndex,
    },
    { playerId: receivingPlayerId, zone: "monster_zone", zoneIndex, specialSummoned: true, specialSummonedFrom: target.zone, position,
      ...(parameters.summonMethod === "xyz_summon" && { attachment: parameters.attachment }),
      ...(contact ? { properlySummonedBy: "contact_summon" as const } : summonMethod === "special_summon" ? {} : { properlySummonedBy: summonMethod }) },
  );

  const player = movement.players[receivingPlayerId];
  const host = monsterAt(player, zoneIndex)!;
  let statModifiers: MonsterStatModifier[] | undefined;
  if ("summonStats" in parameters && parameters.summonStats) {
    const { change, activation, actionPath } = parameters.summonStats;
    statModifiers = summonStatModifiers(getMonsterCardDefinition(context, host), change, activation,
      actionPath, liveMonsterStatInputs(context.cardsById, host, movement.players, receivingPlayerId));
  } else if ("fusionStats" in parameters && parameters.fusionStats) {
    const { count, gainOriginalAtk, activation, actionPath } = parameters.fusionStats;
    const modifiers = fusionStatModifiers(getMonsterCardDefinition(context, host), count, gainOriginalAtk, activation,
      actionPath, liveMonsterStatInputs(context.cardsById, host, movement.players, receivingPlayerId));
    if (modifiers.length) statModifiers = modifiers;
  }
  const negation = "negateEffects" in parameters && parameters.negateEffects ? summonNegation(cause, state.turnNumber) : undefined;
  const sources = target.zone === "deck" ? deckSummonSources(context, state) : undefined;
  const geminiSummoned = "asGeminiSummoned" in parameters && parameters.asGeminiSummoned &&
    getMonsterCardDefinition(context, host).monsterTraits.includes("gemini");
  const levelGain = "levelGain" in parameters && parameters.levelGain;
  const banishOnLeave = "banishOnLeave" in parameters && parameters.banishOnLeave;
  const cannotAttack = "cannotAttack" in parameters && parameters.cannotAttack;
  const destroyAtEndPhase = "destroyAtEndPhase" in parameters && parameters.destroyAtEndPhase;
  const sameName = "sameNameFusionMaterial" in parameters && parameters.sameNameFusionMaterial &&
    getMonsterCardDefinition(context, host).zeroOpponentAtkWithSameNameFusionMaterial;
  const value: PlayingGameState = {
    ...state,
    players: sources || summonMethod === "link_summon" || geminiSummoned || levelGain || negation || statModifiers || sameName || banishOnLeave || cannotAttack || destroyAtEndPhase
      ? replacePlayer(movement.players, withMonsterAt(player, zoneIndex,
        { ...host, ...(summonMethod === "link_summon" && "inputType" in cause && cause.inputType === "link_summon" && {
          linkSummonedFrom: "extra_deck", linkSummonTurnNumber: state.turnNumber, linkSummonMaterials: cause.materials,
        }),
        ...(sources && { deckSummonSources: sources }),
        ...(geminiSummoned && { geminiSummoned: true }),
        ...(levelGain && { levelGain }), ...(negation && { targetNegation: negation }), ...(banishOnLeave && { banishOnLeave }),
        ...(cannotAttack && { cannotAttack }), ...(destroyAtEndPhase && { endPhaseDestruction: 0 }),
        ...(statModifiers && { statModifiers }), ...(sameName && { sameNameFusionMaterial: true }) })) : movement.players,
    summonedMonsterIdsThisTurn: [
      ...state.summonedMonsterIdsThisTurn,
      sourceCard.instanceId,
    ],
  };
  return createOperationResult(value, [
    createEventGroup([cardMovedEvent({
      movement: movement.movement,
      cause,
      method: "move",
      movementCause,
      ...(target.zone === "banished" && target.banishedPresentation !== undefined
        ? { fromPresentation: target.banishedPresentation }
        : target.zone === "extra_deck" && target.extraDeckPresentation !== undefined
          ? { fromPresentation: target.extraDeckPresentation } : {}),
    })]),
    summonSuccess([{
      type: "monster_special_summoned",
      ...(movementCause === "summon_procedure" && target.zone === "hand" && { procedureTurnNumber: state.turnNumber }),
      ...(statModifiers && { statModifiers }),
      cause,
      card: cardEventReference(movement.movement.toObject.card),
      ...(sources && { deckSummonSources: sources }),
      sourcePlayerId: target.playerId,
      sourceZone: target.zone,
      playerId: receivingPlayerId,
      zoneIndex,
      position,
      summonMethod,
    }], negation),
  ], target.zone === "deck"
    ? deckAccess("randomized", [target.playerId])
    : NO_DECK_ACCESS);
}

function isSpecialSummonSource(
  target: CardInState,
): target is CardInState & { readonly zone: "graveyard" | "banished" | "hand" | "deck" | "extra_deck" | "spell_trap_zone" } {
  return target.zone === "spell_trap_zone" || target.zone === "graveyard" || target.zone === "banished" ||
    target.zone === "hand" || target.zone === "deck" || target.zone === "extra_deck";
}

// All eligibility decisions precede movement. Publish one movement group and
// one success group so effects can inspect exactly the monsters summoned together.
export function summonGroup(state: PlayingGameState, playerId: 0 | 1, placements: readonly SpecialSummonParameters[],
  cause: EventCause, source: { context: RuleContext; action: SpecialSummonAction; batch: string } | "pendulum_summon" | { context: RuleContext },
  additionalPendulum?: true): OperationResult<PlayingGameState> {
  const moved = moveCardObjects(state.players, placements.map(placement => {
    const { target, zoneIndex, position, receivingPlayerId } = placement;
    return {
      source: { playerId: target.playerId, zone: target.zone, zoneIndex: target.zoneIndex, objectId: cardObjectIdOf(target.card) },
      destination: () => ({ playerId: receivingPlayerId, zone: "monster_zone", zoneIndex, position,
        specialSummoned: true, specialSummonedFrom: sourceZone(placement) }),
    };
  }));
  let player = moved.players[playerId];
  const deckPlayers = placements.filter(p => p.target.zone === "deck").map(p => p.target.playerId);
  function sourceZone({ target }: SpecialSummonParameters) {
    if (target.zone !== "hand" && target.zone !== "extra_deck" && target.zone !== "deck" &&
        target.zone !== "graveyard") throw Error("Invalid batch summon origin");
    return target.zone;
  }
  const sources = deckPlayers.length && typeof source === "object" ? deckSummonSources(source.context, state) : undefined;
  const negation = typeof source === "object" && "action" in source && source.action.negateEffects ? summonNegation(cause, state.turnNumber) : undefined;
  if (typeof source === "object" && "action" in source) {
    const { action, batch } = source;
    const levelGain = action.simultaneousFromGraveyard?.levelGain;
    const together = action.simultaneousFromDeck?.destroyTogetherThisTurn ?? action.simultaneousFromGraveyard?.destroyTogetherThisTurn;
    for (const { zoneIndex } of placements) {
      const host = monsterAt(player, zoneIndex)!;
      player = withMonsterAt(player, zoneIndex, { ...host, ...(negation && { targetNegation: negation }),
        ...(levelGain && leveledMonster(source.context, host) && { levelGain }),
        ...(action.asGeminiSummoned && getMonsterCardDefinition(source.context, host).monsterTraits.includes("gemini") &&
          { geminiSummoned: true }),
        ...(action.banishOnLeave && { banishOnLeave: true }), ...(action.cannotAttack && { cannotAttack: action.cannotAttack }),
        ...(action.simultaneousFromHand?.returnToDeckThisTurn && { endPhaseDeckBatch: batch }),
        ...((together || action.destroyAtEndPhase) && { endPhaseDestruction: 0 }), ...(together && { endPhaseBatch: batch }),
        ...(together === "destroy_and_damage_self_by_atk" && { endPhaseDamagePlayer: playerId }) });
    }
  }
  if (sources) for (const { target, zoneIndex } of placements) {
    if (target.zone === "deck") player = withMonsterAt(player, zoneIndex,
      { ...monsterAt(player, zoneIndex)!, deckSummonSources: sources });
  }
  return createOperationResult({ ...state, players: replacePlayer(moved.players, player),
    summonedMonsterIdsThisTurn: [...state.summonedMonsterIdsThisTurn, ...placements.map(p => p.target.card.instanceId)] }, [
    createEventGroup(moved.movements.map(movement => cardMovedEvent({ movement, cause, method: "move",
      movementCause: source === "pendulum_summon" ? "summon_procedure" : "effect_resolution" }))),
    summonSuccess(moved.movements.map(({ toObject }, i) => ({
      type: "monster_special_summoned" as const, cause, card: cardEventReference(toObject.card),
      ...(source === "pendulum_summon" && { procedureTurnNumber: state.turnNumber, ...(additionalPendulum && { additionalPendulum }) }),
      ...(sources && placements[i]!.target.zone === "deck" && { deckSummonSources: sources }),
      sourcePlayerId: placements[i]!.target.playerId, sourceZone: sourceZone(placements[i]!), playerId: placements[i]!.receivingPlayerId,
      zoneIndex: toObject.zoneIndex, position: placements[i]!.position, summonMethod: "special_summon" as const,
    })), negation),
  ], deckPlayers.length ? deckAccess("randomized", deckPlayers) : NO_DECK_ACCESS);
}

export function summonTokens(context: RuleContext, state: PlayingGameState, playerId: 0 | 1,
  definitionId: number, placement: { position: "attack" | "face_up_defense"; noTributeSummonOnCreationTurn?: true | undefined;
    statModifiers?: MonsterStatModifier[] }, zones: readonly number[],
  cause: EventCause, batch: string): OperationResult<PlayingGameState> {
  const definition = context.cardsById.get(definitionId);
  if (definition?.cardType !== "monster" || !definition.token) throw Error("Expected token definition");
  let player = state.players[playerId];
  const events = zones.map((zoneIndex, index) => {
    const card = { instanceId: `token-${batch}-${index}`, zoneVersion: 0, definitionId: definition.id, ownerId: playerId };
    const stats = placement.statModifiers ? { statModifiers: placement.statModifiers } : {};
    player = withMonsterAt(player, zoneIndex, { ...card, position: placement.position, specialSummoned: true, specialSummonedFrom: "token", token: true, ...stats,
      ...(placement.noTributeSummonOnCreationTurn && { noTributeSummonOnCreationTurn: true }) });
    return { type: "monster_special_summoned" as const, cause, card: cardEventReference(card),
      sourcePlayerId: playerId, sourceZone: "token" as const, playerId, zoneIndex,
      position: placement.position, ...stats, summonMethod: "special_summon" as const };
  });
  return createOperationResult({ ...state, players: replacePlayer(state.players, player),
    summonedMonsterIdsThisTurn: [...state.summonedMonsterIdsThisTurn, ...events.map(e => e.card.instanceId)] },
    [createEventGroup(events)], NO_DECK_ACCESS);
}
