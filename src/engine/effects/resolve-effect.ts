import { fieldTributeCandidates, fieldTributeResult } from "./field-tribute.js";
import { temporaryBanishOffer } from "./temporary-banish-during-effect.js";
import { reservedByDepartedSource, returnBanishedMonsters } from "../rules/return-banished-monsters.js";
import { fixedXyz } from "./fixed-xyz.js";
import type { TriggerEligibility } from "../../domain/trigger.js";
import { declaredDeckIndex } from "../rules/name-declaration.js";
import { sharesOriginalName } from "../../domain/original-name.js";
import { retainsTrapType } from "../../domain/monster-properties.js";
import { opposingColumn } from "./opposing-column.js";
import { fieldCardCount } from "../activation-condition.js";
import { filterCards } from "../card-filter.js";
import { instantiateCardFilter } from "../../domain/card-filter.js";
import { blocksOtherEffect, blocksResolution, blocksDeclaredImmunity, blocksSpellTrapResolution } from "./spell-trap-immunity.js";
import { redirectTarget } from "./redirect-target.js";
import { canApplySummonGrant } from "../rules/additional-summon.js";
import { revealedFusionOptions, revealRecipes } from "./reveal-fusion-recipe.js";
import { sameHistoryIdentity } from "../history-binding.js";
import { entryProhibited, hasFieldProtection } from "../rules/continuous-influence.js";
import { currentLevel, leveledMonster, levelSum } from "../materials/level.js";
import { setFieldFromHand } from "../rules/set-field-spell.js";
import { placeSpellTrapFromZone } from "../rules/set-spell-trap.js";
import { getPlayerActionPermission } from "../player-influences.js";
import { graveyardBanishProhibited, specialSummonsProhibited } from "../rules/continuous-influence.js";
import { namesakePlacements } from "./namesake-summon.js";
import { eligibleSummons, type summonBatch } from "../summon-success.js";
import { destroyForMissingControlZone, gainControl } from "../rules/temporary-control.js";
import { exchangeControl } from "./exchange-control.js";
import { batchSurvivesPresence, settlePresence } from "./presence.js";
import { flipChoiceResolver } from "./flip-choice.js";
import { negateSummon } from "../rules/summon-response.js";
import { isCounterReplacement } from "../../domain/card-counters.js";
import { tokenStatModifiers, summonStatModifiers, liveStatDropShortfall } from "../../domain/monster-stat.js";
import { collectAfterMoves } from "./continuous-counter-placement.js";
import { freezeStatAmounts } from "../../domain/stat-result.js";
import { removeCounters } from "./remove-all-counters.js";
import { placeCounter } from "./place-counter.js";
import { satisfiesDependency, usesSkippedSelection } from "./resolution-dependency.js";
import { chooseCountRangeCombinations } from "../available-actions/combinations.js";
import { isSubstituteDestruction } from "../../domain/timeline.js";
import { currentAttacker } from "../rules/attack-assessment.js";
import { isSuccessFact } from "./success-fact.js";
import { modifyMonsterStat, withoutNegatedStats } from "./modify-monster-stat.js";
import { matchesDestroyTargetLocation, matchesReturnTargetBinding } from "../card-filter.js";
import type { FusionAction, FusionBlocker } from "../materials/fusion.js";
import { fusionTargets, useFusionMaterials } from "./hand-fusion.js";
import { graveyardSpellCount, resolveCardCount, resolveLifePointAmount } from "./life-point-amount.js";
import { equippedMonster } from "../../domain/equip.js";
import { directSource, locateFieldSource, locateRespondedSource } from "../responded-source.js";
import { hasRitualSolution, ritualSolutions, releaseRitualMaterials, selectRitualSolution } from "./ritual-summon.js";
import { equipMonster } from "./equip-to-self.js";
import { settleEquipment } from "../equip.js";
import { discardAllHands, discardRandomHandCard } from "./discard.js";
import { locateReturningSource } from "./source-return-planning.js";
import { observeAttackState } from "../rules/attack-eligibility.js";
import type { PlayerInfluenceOperation, PlayerInfluenceState } from "../../domain/influence.js";
import { applyPlayerInfluence } from "../player-influences.js";
import { nextRandomInteger } from "../../domain/random-state.js";
import type { EffectResolutionResult } from "../../domain/effect-resolution-result.js";
import { isNegatedCardActivationSource } from "../../domain/chain.js";
import { protectsCard, protectsResponseTarget } from "./negation-protection.js";
import { negateRespondedActivation } from "./negate-activation.js";
import type { ChainReference } from "../../domain/chain.js";
import { negateRespondedEffect } from "./negate-effect.js";
import { type ResolutionAction, materialSummonOf, isMandatorySetDestruction, resolutionActionsOf, type SpellTrapIndependentEffect, type ActivatedMonsterEffect, type SpellEffect, type TrapIndependentEffect } from "../../domain/card.js";
import type { ResolutionEffectAction } from "../../domain/input.js";
import { getOpponentPlayerId, type FinishedGameState, type PlayerId, type PlayerState, type PlayingGameState } from "../../domain/state.js";
import { revivableSynchroMaterials } from "./synchro-material-revival.js";
import type { DomainEventDraft, EventCause, EventGroupDraft, TimingPointDraft } from "../../domain/timeline.js";
import { matchingDestructionCandidates } from "./matching-destruction-eligibility.js";
import { GameRuleError } from "../errors.js";
import { cardEventReference, createEventGroup } from "../timeline.js";
import type { RuleContext } from "../rules/context.js";
import { ReplacementRequired, destructionResolver, type counterReplacementResolver } from "./counter-replacement.js";
import { damagePlayerWithEvent, destroyedAttackTotal, effectDamageRecipient } from "./damage.js";
import { drawCards, drawCardsByPlayer } from "../draw.js";
import { mapDestination, mapEffectSourceSpecialSummonInput, mapSelectedCardSpecialSummonInput, mapSpecialSummonInput } from "./special-summon-input.js";
import { monsterSlots, withMonsterAt, locateMonsterObject, emptyMainMonsterIndices, mainMonsterSlotCount } from "../../domain/monster-zones.js";
import { summonTokens, summonGroup, summonPositions, getSpecialSummonEligibility, specialSummonWithMovementEvent } from "./special-summon.js";
import { emptyPendulumSlots } from "../pendulum-zone.js";
import { cardMovedEvent, moveCardObject, locateCardObject, xyzCleanupEvents } from "../card-movement.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import { perZoneOptions, resolvePerZoneChoice } from "./per-zone-choice.js";
import { orderInspectedCards } from "../deck-shuffle.js";
import { canSelectCards, matchesSelectionGroup, cardChooser, inspectedDeckOptions, distinctSelectionNames, handEffectSource, isHandGraveyardPair, resolveCardSelectionWithEvents, type EffectCardSelectionReference } from "./card-selection.js";
import { compareWithTarget, compatibleCardSelectionCandidates, boundedCardSelectionCandidates } from "./linked-card-selection.js";
import { addSelectedCardsToHand, eligibleHandSelections } from "./add-to-hand.js";
import { isFixedTrapBanishTarget, isMandatoryMovementTarget, isMandatoryGraveyardRecovery, meetsRequiredTargetPosition, meetsRequiredTargetStat, meetsTargetDistribution, type EffectTargetsById } from "./target.js";
import { banishCards } from "./banish.js";
import { replaceFieldAndTransfer } from "./field-transfer.js";
import type { DeckAccessResult } from "../../domain/deck-access.js";
import { DeckAccessAccumulator } from "../deck-access.js";
import { redirectsDeckSend } from "./deck-payment.js";
import { deckSurplus, sendDeckTopCardsToGrave } from "./send-deck-top-to-grave.js";
import { sendSelectedCardsToOwnerGraveyard } from "./send-selected-to-grave.js";
import { setMassBattlePosition, setEffectSourceBattlePosition, setTargetBattlePosition } from "./set-battle-position.js";
import { recoverLifePointsWithEvent } from "./recover-life-points.js";
import { boundDrawCount, handRefillCounts, requiredDrawShortfallsForSegment } from "./draw-requirements.js";
import { getMonsterCardDefinition, finishGame } from "../rules/shared.js";
import { returnMatchingCardsToHand, returnSelectedToDeck, returnTargetToOwner } from "./return-to-owner.js";
import { returnEffectSourceToOwnerHand } from "./return-effect-source-to-owner-hand.js";

export type SpecialSummonOutcome =
  | { readonly status: "applied" }
  | {
      readonly status: "not_applied";
      readonly reason: "target_missing" | "source_missing" | "no_available_zone" | "summon_not_allowed" | "declined";
    };

export type BanishOutcome =
  | { readonly status: "applied"; readonly count: number }
  | { readonly status: "not_applied"; readonly reason: "targets_missing" | "no_eligible_cards" };

interface EffectResolutionBase {
  /** Private observation for the optional trigger on the last opposing damage. */
  readonly opponentAtDamage?: PlayerState;
  readonly specialSummonOutcomes: readonly SpecialSummonOutcome[];
  readonly banishOutcomes: readonly BanishOutcome[];
  readonly segmentEventGroups: readonly (readonly EventGroupDraft[])[];
}

export type EffectResolution = EffectResolutionBase & (
  | { readonly status: "playing"; readonly state: PlayingGameState }
  | { readonly status: "finished"; readonly state: FinishedGameState }
);

// Private transition evidence, never serialized in the duel.
export type SummonScenes = Map<string, {
  before: PlayingGameState["players"];
  after: PlayingGameState["players"];
}>;

type EffectArguments = [
  context: RuleContext,
  state: PlayingGameState,
  effect: SpellEffect | ActivatedMonsterEffect | SpellTrapIndependentEffect | TrapIndependentEffect,
  perspectivePlayerId: PlayerId,
  targetsById: EffectTargetsById,
  selections: readonly ResolutionEffectAction[],
  cause?: EventCause,
  effectSource?: EffectCardSelectionReference & { readonly destroyedMonster?: TriggerEligibility["destroyedMonster"]; readonly declaredNameId?: number; readonly declaredAttribute?: import("../../domain/monster-attribute.js").MonsterAttribute; readonly battleMonster?: EffectCardSelectionReference["card"]; readonly battlePair?: ReturnType<typeof import("../battle-participant.js").battlePairAt> },
  currentChain?: ChainReference,
  triggeringAttacker?: EffectCardSelectionReference,
  triggeringBattleOpponent?: EffectCardSelectionReference,
  triggeringDamage?: number,
  summons?: ReturnType<typeof summonBatch>,
  history?: readonly TimingPointDraft[],
  scenes?: SummonScenes,
  replace?: ReturnType<typeof counterReplacementResolver>,
];
type FusionChoice = { status: "fusion"; state: PlayingGameState; action: FusionAction; blocked: FusionBlocker; hasFollowUp: boolean };
type Choice = {
  chooser?: PlayerId;
  inspectedDeckCards?: PlayerState["deck"];
  revealedDeckCards?: PlayerState["deck"];
  confirmedHand?: { playerId: PlayerId; cards: PlayerState["hand"] };
  exchangeSources?: readonly { playerId: PlayerId; zoneIndex: number }[];
  status: "choice";
  state?: PlayingGameState;
  options: readonly (readonly ResolutionEffectAction[])[];
  /** Each generated option is already a complete continuation of this prefix. */
  terminal?: boolean;
};

export function dependsOnDestructionCount(actions: readonly ResolutionAction[]) {
  return actions.some(a => a.actionType === "optional_draw_per_destruction" ||
    a.actionType === "selection" && a.selection.type === "choose_cards" && a.selection.destroyedFewerThan);
}

export function resolveEffect(...args: EffectArguments): EffectResolution {
  const result = runEffect(false, ...args);
  if (result.status === "choice" || result.status === "fusion") throw new Error("Unexpected preview during resolution");
  return result;
}

/** Evaluate an input prefix on immutable state. No draft events or state escape the preview. */
export function nextEffectChoices(...args: EffectArguments): Choice["options"] | undefined {
  return previewEffectChoice(...args)?.options;
}

/** The per-step snapshot is private to authority-side choice projection. */
export function previewEffectChoice(...args: EffectArguments): Choice | undefined {
  const result = nextResolutionStep(...args);
  if (result?.status === "fusion") throw Error("Material Fusion requires getDecisionForPlayer");
  return result;
}

export function nextResolutionStep(...args: EffectArguments): Choice | FusionChoice | undefined {
  try {
    const result = runEffect(true, ...args);
    return result.status === "choice" || result.status === "fusion" ? result : undefined;
  } catch (error) {
    // A replacement decision ends this input prefix. Its answer determines the next choices.
    if (error instanceof ReplacementRequired) return;
    throw error;
  }
}

function successfulMovement(context: RuleContext, definitionId?: number): Extract<EffectResolutionResult, { succeeded: true }> {
  if (definitionId === undefined) return { succeeded: true };
  const definition = context.cardsById.get(definitionId);
  if (!definition) throw new Error("Moved card definition is missing");
  return definition.cardType === "monster" && definition.atk !== "?"
    ? { succeeded: true, movedCardAtk: definition.atk } : { succeeded: true };
}

function runEffect(preview: boolean, ...[context, state, effect, perspectivePlayerId, targetsById, selections,
  cause = { inputType: "activate_spell", playerId: perspectivePlayerId }, effectSource, currentChain,
  triggeringAttacker, triggeringBattleOpponent, triggeringDamage, summons, history, scenes, replace]: EffectArguments): EffectResolution | Choice | FusionChoice {
  if (state.pendingSummon && currentChain?.chainNumber === 1) {
    if (!("summonNegation" in effect) || !effect.summonNegation)
      throw Error("Missing Summon response declaration");
    if (selections.length) throw new GameRuleError("INVALID_EFFECT_SELECTION", "No Summon negation choices");
    const result = negateSummon(context, state, cause, effect.summonNegation, replace);
    return { status: "playing", state: result.state, specialSummonOutcomes: [], banishOutcomes: [],
      segmentEventGroups: [result.groups] };
  }
  const life = state.chainLifecycle;
  const continuation = life?.status === "chain_resolving" && life.sequenceId === currentChain?.sequenceId &&
    life.currentChainNumber === currentChain.chainNumber ? life.chains[life.currentChainNumber - 1]?.continuation : undefined;
  const payments = continuation?.paidCards;
  let resolvedState = state;
  context = { ...context, fieldSpellTrapImmunity: card => hasFieldProtection(context, resolvedState, card, "spell_trap_effects"),
    opponentMonsterTargeting(card) {
      const host = locateMonsterObject(resolvedState.players, card);
      if (!host || host.playerId === perspectivePlayerId) return undefined;
      for (const targets of targetsById.values())
        if (targets.some(target => isSameCardObject(target.card, card))) return "targeted";
      return "untargeted";
    } };
  const hasDeclaredImmunity = (target: Pick<EffectCardSelectionReference, "card" | "zone">) => {
    const host = target.zone === "monster_zone" && locateMonsterObject(resolvedState.players, target.card);
    return host && blocksDeclaredImmunity(context, host.monster, cause);
  };
  // Bind the object created by the summon, including its new zone version.
  const recordSummonedMonster = (groups: readonly EventGroupDraft[], linkDestruction?: boolean) => {
    const fact = groups.flatMap(g => g.events).find(e => e.type === "monster_special_summoned");
    if (!fact) throw new Error("Missing special summon result");
    if (linkDestruction && effectSource?.zone === "spell_trap_zone")
      resolvedState = { ...resolvedState, destructionLinks: [...resolvedState.destructionLinks ?? [],
        { source: cardObjectIdOf(effectSource.card), monster: cardObjectIdOf(fact.card) }] };
    return fact;
  };
  const { orderLimits, settleNames, choose } = flipChoiceResolver(context, preview);
  let selectionIndex = 0;
  const actions = resolutionActionsOf(effect);
  const deferChoices = dependsOnDestructionCount(actions);
  const applyDestruction = destructionResolver(context, preview && !deferChoices, perspectivePlayerId, replace);
  const destroy: typeof applyDestruction = !deferChoices ? applyDestruction : (...args) => {
    try {
      return applyDestruction(...args);
    } catch (error) {
      if (error instanceof ReplacementRequired && selectionIndex !== selections.length)
        throw new GameRuleError("INVALID_EFFECT_SELECTION", "Cannot choose before the destruction replacement");
      throw error;
    }
  };
  const specialSummonOutcomes: SpecialSummonOutcome[] = [];
  const banishOutcomes: BanishOutcome[] = [];
  const cardSelectionsById = new Map<number, readonly EffectCardSelectionReference[]>();
  const skippedSelections = new Set<number>();
  const playerSelectionsById = new Map<number, PlayerId>();
  const numberSelectionsById = new Map<number, number>();
  const resolutionResults = new Map<string, EffectResolutionResult>();
  const segmentEventGroups: EventGroupDraft[][] = [];
  const requiredPosition = "phaseCondition" in effect && "sourcePosition" in effect.phaseCondition &&
    effect.phaseCondition.sourcePositionTiming !== "activation"
    ? effect.phaseCondition.sourcePosition : undefined;
  if (requiredPosition || "requireFaceUpAtResolution" in effect && effect.requireFaceUpAtResolution) {
    const source = effectSource && locateFieldSource(state, effectSource.card);
    if (source?.zone !== "monster_zone" || !("position" in source.card) ||
        source.card.position === "face_down_defense" || requiredPosition && source.card.position !== requiredPosition) {
      return { status: "playing", state, specialSummonOutcomes, banishOutcomes,
        segmentEventGroups: effect.resolution.map(() => []) };
    }
  }
  const beforeEffect: EventGroupDraft[] = [];
  const returns: { instanceId: string; cause: EventCause }[] = [];
  if ("source" in cause && cause.source === "effect_resolution") {
    for (const chooser of [state.activePlayerId, getOpponentPlayerId(state.activePlayerId)]) {
      const offer = temporaryBanishOffer(context, resolvedState, chooser, cause.sourceCard, history);
      if (!offer) continue;
      const { candidates, selectionID } = offer;
      if (preview && selectionIndex === selections.length) return { status: "choice", state: resolvedState, chooser,
        options: [[], ...candidates.map(({ card }) => [card.instanceId])].map(cardInstanceIds =>
          [{ type: "choose_cards", selectionID, cardInstanceIds }]) };
      const answer = selections[selectionIndex++];
      if (answer?.type !== "choose_cards" || answer.selectionID !== selectionID || answer.cardInstanceIds.length > 1)
        throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected temporary banishment decision");
      if (!answer.cardInstanceIds.length) continue;
      const target = candidates.find(({ card }) => card.instanceId === answer.cardInstanceIds[0]);
      if (!target) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Ineligible temporary banishment");
      const removed = banishCards(resolvedState.players, [{ card: target.card, sourcePlayerId: chooser,
        sourceZone: "monster_zone", sourceZoneIndex: target.zoneIndex, presentation: "face_up",
        returnImmediately: true, banishReason: "effect_resolution" }], chooser, offer.cause);
      const groups = [...removed.eventGroups];
      resolvedState = collectAfterMoves(context, settleEquipment({ ...resolvedState, players: removed.value },
        groups, context, resolvedState), groups);
      beforeEffect.push(...groups);
      returns.push({ instanceId: target.card.instanceId, cause: offer.cause });
    }
  }
  const chooseReturnZone = () => {
    if (preview && selectionIndex === selections.length) return undefined;
    const choice = selections[selectionIndex++];
    if (choice?.type !== "choose_zone" || choice.zone !== "monster_zone")
      throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected immediate return zone");
    return choice.zoneIndex;
  };
  const deckAccesses = new DeckAccessAccumulator();
  const recordDeckAccess = (result: { readonly deckAccess?: DeckAccessResult }) => {
    deckAccesses.record(result.deckAccess);
  };
  // Keep producer identity independent of how facts are later grouped.
  const materialProcedure = !!materialSummonOf(effect);
  const trackActions = effect.resolution.some(s => s.simultaneousActions) || actions.length > 1 && (materialProcedure || actions.some(a => a.actionType === "fusion_summon_revealed_name")) ||
    actions.some(a => a.actionType === "damage" && typeof a.amount !== "number" && a.amount.type === "stat_result");
  const selectsPlayers = actions.some(a => a.actionType === "selection" && a.selection.type === "choose_player");
  const trackDiscards = actions.filter(a => a.actionType === "random_hand_discard").length > 1;
  const trackDestruction = actions.filter(a => a.actionType === "destroy").length > 1;
  let opponentAtDamage: PlayerState | undefined;
  let lethalDamage = false;
  for (const [segmentIndex, segment] of effect.resolution.entries()) {
    const eventGroups: EventGroupDraft[] = segmentIndex === 0 ? beforeEffect : [];
    if (segment.ifNumber && numberSelectionsById.get(segment.ifNumber.selectionID) !== segment.ifNumber.value) {
      context.replay?.set(eventGroups, resolvedState);
      segmentEventGroups.push(eventGroups);
      continue;
    }
    const simultaneousFacts: DomainEventDraft[] = [];
    const paths: (readonly [number, number] | null)[] = [];
    const runs: { actionIndex: number; count: number }[] = [];
    const simultaneousTail: EventGroupDraft[] = [];
    let beforeMoves = resolvedState;
    const flushSimultaneous = () => {
      const start = eventGroups.length;
      const excess = settleNames(resolvedState, simultaneousFacts);
      if (excess) resolvedState = { ...resolvedState, players: excess.value };
      if (simultaneousFacts.length > 0) eventGroups.push({
        ...createEventGroup(orderLimits(resolvedState, simultaneousFacts.splice(0))), actionPaths: paths.splice(0),
        simultaneous: { segmentIndex, runs: runs.splice(0) },
      });
      if (excess) eventGroups.push(...excess.eventGroups);
      eventGroups.push(...simultaneousTail.splice(0));
      lethalDamage = resolvedState.players[0].lifePoints === 0 || resolvedState.players[1].lifePoints === 0;
      resolvedState = collectAfterMoves(context, settleEquipment(resolvedState, eventGroups, context, beforeMoves), eventGroups, start);
      beforeMoves = resolvedState;
      const observed = observeAttackState(resolvedState, cause);
      resolvedState = observed.value;
      eventGroups.push(...observed.eventGroups);
    };
    let groupStart = 0;
    const establishInfluence = (recipient: PlayerId, operation: PlayerInfluenceOperation, actionIndex: number,
      duration?: PlayerInfluenceState["lifetime"]["type"]) => {
      if (!currentChain || !("source" in cause) || cause.source !== "effect_resolution")
        throw new Error("Player influence requires its exact resolution Chain");
      const result = applyPlayerInfluence(resolvedState, recipient, operation, {
        type: "effect_resolution", activation: currentChain, activatingPlayerId: perspectivePlayerId,
        sourceCard: cause.sourceCard, actionPath: [segmentIndex, actionIndex],
      }, cause, duration);
      resolvedState = result.value;
      eventGroups.push(...result.eventGroups);
    };
    const flushDecks = () => {
      const flushed = deckAccesses.flush(resolvedState, cause);
      resolvedState = flushed.value;
      eventGroups.push(...flushed.eventGroups);
      // This shuffle completes the preceding deck access before the current operation.
      groupStart = eventGroups.length;
    };
    for (let actionIndex = 0; actionIndex < segment.actions.length; actionIndex += 1) {
    // Finish every member of the lethal group before handing the link back for completion.
    if (lethalDamage && (segment.simultaneousActions === undefined ||
        actionIndex <= segment.simultaneousActions[0] || actionIndex > segment.simultaneousActions[1])) break;
    const action = segment.actions[actionIndex]!;
    const shortfalls = requiredDrawShortfallsForSegment(
      resolvedState,
      segment.actions.slice(actionIndex),
      perspectivePlayerId,
      resolutionResults,
    );
    if (shortfalls.length > 0) {
      if (simultaneousFacts.length || simultaneousTail.length) flushSimultaneous();
      const result = shortfalls.length === 2
        ? { outcome: "draw" as const, reason: "deck_out" as const }
        : {
            outcome: "win" as const,
            winnerId: getOpponentPlayerId(shortfalls[0]!),
            loserId: shortfalls[0]!,
            reason: "deck_out" as const,
          };
      const finished = finishGame(resolvedState, resolvedState.players, result, cause);
      eventGroups.push(...finished.eventGroups);
      context.replay?.set(eventGroups, resolvedState);
      segmentEventGroups.push(eventGroups);
      return {
        status: "finished",
        state: finished.value,
        specialSummonOutcomes,
        banishOutcomes,
        segmentEventGroups,
      };
    }
    const required = action.requires && resolutionResults.get(action.requires.resultID);
    const limit = action.actionType === "selection" && action.selection.type === "choose_cards"
      ? action.selection.destroyedFewerThan : undefined;
    const batch = limit && resolutionResults.get(limit.resultID);
    // A Trap Monster changes zone version when summoned, but remains the source card.
    const missingTrap = action.actionType === "selection" && action.selection.type === "choose_cards" &&
      action.selection.requireOtherContinuousTrap && !filterCards(context, resolvedState, {
        perspectivePlayerId,
        anyOf: (["monster_zone", "spell_trap_zone"] as const).map(zone => ({ allOf: [
          { type: "location", relativePlayer: "self", zone, negated: false },
          { type: "face_up_card", negated: false },
          { type: "trap_type", trapType: "continuous", negated: false },
        ] })),
      }, "face_up_field").some(c => c.card.instanceId !== effectSource?.card.instanceId);
    const missingOpponent = action.actionType === "fusion_summon_with_materials" && action.requireOpponentMonster &&
      !monsterSlots(resolvedState.players[getOpponentPlayerId(perspectivePlayerId)]).some(Boolean);
    const skippedChoice = missingOpponent || missingTrap || usesSkippedSelection(action, skippedSelections) ||
      limit && (!batch || (batch.succeeded ? batch.destroyedCount ?? 0 : 0) >= limit.count);
    if (skippedChoice || action.requires && !satisfiesDependency(action.requires, required, effectSource?.card.definitionId)) {
      if (action.actionType === "selection" && "selectionID" in action.selection)
        skippedSelections.add(action.selection.selectionID);
      if (actionIndex === segment.simultaneousActions?.[1]) flushSimultaneous();
      continue;
    }
    const shared = segment.simultaneousActions !== undefined &&
      actionIndex >= segment.simultaneousActions[0] && actionIndex <= segment.simultaneousActions[1];
    groupStart = eventGroups.length;
    const producer = (event: DomainEventDraft) =>
      "source" in event.cause && event.cause.source === "rule" ? null : [segmentIndex, actionIndex] as const;
    const prepareMaterial = (groups: EventGroupDraft[], released: PlayingGameState) => {
      const preparation = trackActions ? groups.map(g => ({ ...g, actionPaths: g.events.map(producer) })) : groups;
      const materialGroups = [...eventGroups.splice(0), ...preparation];
      context.replay?.set(materialGroups, released);
      segmentEventGroups.push(materialGroups);
      groupStart = 0;
    };
    const beforeAction = resolvedState.players;
    switch (action.actionType) {
      case "confirm_cards": {
        const confirmed = filterCards(context, resolvedState, instantiateCardFilter(action.filter, perspectivePlayerId));
        const events: DomainEventDraft[] = [];
        for (const playerId of [0, 1] as const) {
          for (const zone of ["hand", "graveyard"] as const) {
            const cards = confirmed.filter(c => c.playerId === playerId && c.zone === zone)
              .map(c => cardEventReference(c.card));
            if (cards.length) events.push({ type: "cards_revealed", cause, playerId, zone, cards });
          }
        }
        if (events.length) eventGroups.push(createEventGroup(events));
        resolutionResults.set(action.resultID, confirmed.length
          ? { succeeded: true, confirmedCount: confirmed.length } : { succeeded: false });
        break;
      }
      case "discard_all_hands": {
        const { players, events, discardCounts } = discardAllHands(resolvedState.players, cause);
        resolvedState = { ...resolvedState, players };
        if (events.length) eventGroups.push(createEventGroup(events));
        resolutionResults.set(action.resultID, events.length ? { succeeded: true, discardCounts } : { succeeded: false });
        break;
      }
      case "draw_to_hand_size":
      case "draw_per_discard":
      case "optional_draw_per_destruction": {
        let counts = action.actionType === "draw_to_hand_size"
          ? handRefillCounts(resolvedState.players, perspectivePlayerId, action)
          : required?.succeeded ? required.discardCounts : undefined;
        if (action.actionType === "optional_draw_per_destruction") {
          if (!required?.succeeded || !required.destroyedByController) throw Error("Missing destruction counts");
          const accepted = { 0: 0, 1: 0 };
          const { selectionID } = action;
          for (const chooser of [perspectivePlayerId, getOpponentPlayerId(perspectivePlayerId)]) {
            const count = required.destroyedByController[chooser];
            if (!count || resolvedState.players[chooser].deck.length < count) continue;
            if (preview && selectionIndex === selections.length) return { status: "choice", state: resolvedState, chooser,
              options: [0, count].map(value => [{ type: "choose_number", selectionID, value }]) };
            const answer = selections[selectionIndex++];
            if (answer?.type !== "choose_number" || answer.selectionID !== selectionID ||
                (answer.value !== 0 && answer.value !== count))
              throw new GameRuleError("INVALID_EFFECT_SELECTION", "Draw the full destruction count or decline");
            accepted[chooser] = answer.value;
          }
          counts = accepted;
        }
        if (!counts) throw Error("Missing draw counts");
        if (!counts[0] && !counts[1]) break;
        flushDecks();
        const result = drawCardsByPlayer(resolvedState.players, counts, cause, "effect_resolution");
        resolvedState = { ...resolvedState, players: result.value };
        eventGroups.push(...result.eventGroups);
        recordDeckAccess(result);
        break;
      }
      case "roll_die": {
        const step = nextRandomInteger(resolvedState.randomState, 6);
        const face = step.value + 1;
        resolvedState = { ...resolvedState, randomState: step.randomState };
        resolutionResults.set(action.resultID, { succeeded: true, dieFace: face });
        eventGroups.push(createEventGroup([{ type: "die_rolled", cause, playerId: perspectivePlayerId, face }]));
        break;
      }
      case "random_hand_discard": {
        if (!effectSource) throw new Error("Random discard requires the frozen effect source");
        const discarded = discardRandomHandCard(resolvedState, perspectivePlayerId, cause, action.relativePlayer);
        resolvedState = discarded.value;
        eventGroups.push(...discarded.eventGroups);
        resolutionResults.set(action.resultID, discarded.result);
        break;
      }
      case "end_battle_phase":
        // Finish the whole chain before leaving its original Battle Step.
        if (resolvedState.battleStep === "battle" && !resolvedState.pendingBattleEnd &&
            "source" in cause && cause.source === "effect_resolution")
          resolvedState = { ...resolvedState, pendingBattleEnd: cause };
        break;
      case "negate_attack": {
        const attack = resolvedState.attackContext;
        if (!attack || attack.eligibilityLost) break;
        if (action.targetID !== undefined) {
          const attacker = currentAttacker(attack, resolvedState.players);
          if (!attacker || !targetsById.get(action.targetID)?.some(target => isSameCardObject(target.card, attacker)) ||
              blocksOtherEffect(attacker, cause) || blocksDeclaredImmunity(context, attacker, cause)) break;
        }
        // Preserve the declaration until the whole response chain has finished.
        resolvedState = { ...resolvedState, attackContext: { ...attack, eligibilityLost: true } };
        eventGroups.push(createEventGroup([{
          type: "attack_eligibility_lost", declaration: attack.declaration, attacker: attack.attacker,
          reason: "attack_negated", cause,
        }]));
        break;
      }
      case "negate_activation":
      case "negate_effect": {
        if (protectsResponseTarget(context, resolvedState, currentChain)) {
          if (action.actionType === "negate_activation" && action.resultID !== undefined)
            resolutionResults.set(action.resultID, { succeeded: false });
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause,
            actionType: action.actionType, reason: "no_eligible_cards" }]));
          break;
        }
        if (action.actionType === "negate_effect") {
          const negation = negateRespondedEffect(resolvedState, currentChain, cause);
          resolvedState = negation.value;
          eventGroups.push(...negation.eventGroups);
          break;
        }
        if (action.requireNextDecrease) {
          const next = segment.actions[actionIndex + 1];
          if (!effectSource || next?.actionType !== "modify_monster_stat") throw Error("Missing negation guard");
          // The following stat action emits the single failure fact for the pair.
          if (liveStatDropShortfall(context.cardsById, resolvedState.players, effectSource.card, next, "resolution",
            resolvedState.battleContinuation)) break;
        }
        const negation = negateRespondedActivation(resolvedState, currentChain, cause);
        resolvedState = negation.value;
        if ("activationType" in effect && effect.activationType === "quick" && effectSource?.zone === "monster_zone" &&
            effect.cost.some(cost => cost.actionType === "tribute" && cost.card.type === "effect_source")) {
          // The cost is the first move from the frozen source. A later return to the GY is a new object.
          const paid = resolvedState.players[effectSource.card.ownerId].graveyard.find(card =>
            card.instanceId === effectSource.card.instanceId && card.zoneVersion === effectSource.card.zoneVersion + 1);
          if (paid) resolvedState = { ...resolvedState, tributeNegationsThisTurn: [
            ...resolvedState.tributeNegationsThisTurn ?? [], { sourceObjectId: cardObjectIdOf(paid), effectId: effect.effectId },
          ] };
        }
        if (action.resultID !== undefined) resolutionResults.set(action.resultID, negation.result);
        eventGroups.push(negation.negated);
        (shared ? simultaneousTail : eventGroups).push(...negation.consequences);
        break;
      }
      case "redirect_single_target_to_self": {
        const redirected = redirectTarget(context, resolvedState, currentChain);
        if (redirected) resolvedState = redirected;
        else eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause,
          actionType: "monster_effect", reason: "condition_not_met" }]));
        break;
      }
      case "recover_life_points": {
        const playerId = action.targetPlayer.relativePlayer === "self"
          ? perspectivePlayerId : getOpponentPlayerId(perspectivePlayerId);
        const amount = resolveLifePointAmount(context, resolvedState, perspectivePlayerId, action.amount,
          triggeringAttacker?.card, effectSource?.card, required?.succeeded ? required : undefined);
        if (!amount) break;
        if (action.atEndPhase) {
          resolvedState = { ...resolvedState, endPhaseRecoveries: [...resolvedState.endPhaseRecoveries ?? [],
            { playerId, amount, optional: action.atEndPhase === "optional" }] };
          break;
        }
        const result = recoverLifePointsWithEvent(resolvedState.players, playerId, amount, cause);
        resolvedState = { ...resolvedState, players: result.value };
        eventGroups.push(...result.eventGroups);
        break;
      }
      case "destroy": {
        if (action.source.type === "responded_effect_source" || action.source.type === "equipped_monster" || action.source.type === "effect_source") {
          const source = action.source.type === "responded_effect_source"
            ? directSource(resolvedState, currentChain)
            : action.source.type === "effect_source" ? effectSource?.card
            : effectSource && equippedMonster(resolvedState, effectSource.card);
          const located = source && (action.source.type === "responded_effect_source"
            ? locateRespondedSource(resolvedState, source) : locateFieldSource(resolvedState, source));
          if (!located || (action.source.type === "equipped_monster" &&
              (located.zone !== "monster_zone" || !("position" in located.card) || located.card.position === "face_down_defense"))) {
            eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: "destroy", reason: "source_missing" }]));
          } else {
            const destroyed = destroy(resolvedState, [located], cause);
            resolvedState = { ...resolvedState, players: destroyed.value };
            eventGroups.push(...destroyed.eventGroups);
          }
          break;
        }
        if (action.source.type === "negated_activation_source") {
          const result = resolutionResults.get(action.source.resultID);
          const source = result?.succeeded ? result.negatedActivation?.source : undefined;
          const located = source === undefined ? undefined : ([0, 1] as const)
            .map(playerId => locateCardObject(resolvedState.players, { objectId: cardObjectIdOf(source.card),
              playerId, zone: source.zone, zoneIndex: source.zoneIndex })).find(card => card !== undefined);
          if (located === undefined) {
            eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: "destroy", reason: "source_missing" }]));
          } else if (located.zone !== "hand" && located.zone !== "monster_zone" && located.zone !== "spell_trap_zone" && located.zone !== "field_zone") {
            eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: "destroy", reason: "source_location_mismatch" }]));
          } else {
            const destroyed = destroy(resolvedState, [located], cause);
            resolvedState = { ...resolvedState, players: destroyed.value };
            eventGroups.push(...destroyed.eventGroups);
          }
          break;
        }
        if (action.source.type === "triggering_battle_opponent") {
          const located = locateReturningSource(resolvedState.players, triggeringBattleOpponent, "current_monster_zone");
          if (located === undefined) {
            eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: "destroy", reason: "source_missing" }]));
          } else {
            const result = destroy(resolvedState, [{ card: located.card,
              playerId: located.playerId, zone: located.zone, zoneIndex: located.zoneIndex }], cause);
            resolvedState = { ...resolvedState, players: result.value };
            eventGroups.push(...result.eventGroups);
          }
          break;
        }
        if (action.source.type === "target") {
          const targetId = action.source.targetID;
          const declared = effect.activation.find(a => a.selection.target.targetID === targetId)?.selection.target;
          const targets = targetsById.get(targetId);
          const requireSet = declared && isMandatorySetDestruction(effect, declared);
          if (!targets && declared && (requireSet || isMandatoryMovementTarget(effect, declared))) {
            eventGroups.push(createEventGroup([{
              type: "effect_not_applied", cause, actionType: "destroy", reason: "no_eligible_cards",
            }]));
            break;
          }
          if (!declared || !targets || targets.length < declared.count.minimum ||
              targets.length > declared.count.maximum || !meetsTargetDistribution(declared, targets, perspectivePlayerId) ||
              new Set(targets.map(t => t.card.instanceId)).size !== targets.length ||
              targets.some(t => !matchesDestroyTargetLocation(declared.filter, perspectivePlayerId, t) ||
                (declared.exclude && effectSource && isSameCardObject(t.card, effectSource.card)) ||
                (action.requiredTargetPosition === "defense" && t.zone !== "monster_zone"))) {
            throw new GameRuleError("INVALID_EFFECT_TARGET", `Invalid destroy target group: ${targetId}`);
          }
          // Locate the entire group against one pre-destruction state, even when a target moved slots.
          const present = targets.flatMap(target => {
            if (isNegatedCardActivationSource(resolvedState.chainLifecycle, target.card)) return [];
            let located = target.zone === "monster_zone"
              ? locateReturningSource(resolvedState.players, target, "current_monster_zone")
              : locateCardObject(resolvedState.players, {
                  objectId: cardObjectIdOf(target.card), playerId: target.playerId,
                  zone: target.zone, zoneIndex: target.zoneIndex,
                });
            // A Trap Monster remains the targeted Trap across either change of form.
            // Exactly one zone change excludes leaving the field and returning.
            if (!located && (target.zone === "spell_trap_zone" || target.zone === "monster_zone")) {
              const printed = context.cardsById.get(target.card.definitionId);
              if (retainsTrapType(printed)) {
                located = locateCardObject(resolvedState.players, {
                  objectId: { instanceId: target.card.instanceId, zoneVersion: target.card.zoneVersion + 1 },
                  playerId: target.playerId, zone: target.zone === "monster_zone" ? "spell_trap_zone" : "monster_zone",
                  zoneIndex: target.zoneIndex,
                });
              }
            }
            if (requireSet && located && (!("presentation" in located.card) || located.card.presentation !== "face_down"))
              return [];
            return located ? [located] : [];
          });
          const eligible = present.filter(({ card, playerId }) =>
            (!action.requiredTargetController ||
              action.requiredTargetController === (playerId === perspectivePlayerId ? "self" : "opponent")) &&
            meetsRequiredTargetPosition(card, action.requiredTargetPosition) &&
            meetsRequiredTargetStat(context, resolvedState, effectSource?.card, card, action.requiredTargetStat));
          if (!eligible.length) {
            eventGroups.push(createEventGroup([{
              type: "effect_not_applied", cause, actionType: "destroy", targetId,
              reason: present.length ? "no_eligible_cards" : targets.length > 1 ? "targets_missing" : "target_missing",
            }]));
            break;
          }
          const result = destroy(resolvedState, eligible, cause, targetId);
          resolvedState = { ...resolvedState, players: result.value };
          eventGroups.push(...result.eventGroups);
          break;
        }
        const matches = action.source.type === "selection"
          ? (cardSelectionsById.get(action.source.selectionID) ?? []).flatMap(selected => {
              const located = locateCardObject(resolvedState.players, {
                objectId: cardObjectIdOf(selected.card), playerId: selected.playerId,
                zone: selected.zone, zoneIndex: selected.zoneIndex,
              });
              return located && !isNegatedCardActivationSource(resolvedState.chainLifecycle, located.card)
                ? [located] : [];
            })
          : action.source.type === "triggering_summons"
            ? eligibleSummons(context, resolvedState.players, perspectivePlayerId, summons!)
            : matchingDestructionCandidates(context, resolvedState, action, perspectivePlayerId);
        if (matches.length === 0) {
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause,
            actionType: "destroy", reason: "no_eligible_cards" }]));
          break;
        }
        const result = destroy(resolvedState, matches, cause, undefined, action.destination.zone);
        resolvedState = {
          ...resolvedState,
          players: result.value,
        };
        eventGroups.push(...result.eventGroups);
        break;
      }
      case "damage": {
        const amount = resolveLifePointAmount(context, resolvedState, perspectivePlayerId, action.amount,
          triggeringAttacker?.card, effectSource?.card, required?.succeeded ? required : undefined, triggeringDamage, triggeringBattleOpponent?.card);
        if (!amount) break;
        const recipient = effectDamageRecipient(context, resolvedState, perspectivePlayerId, action.targetPlayer.relativePlayer);
        if (recipient === undefined) break;
        if (recipient.playerId !== perspectivePlayerId) opponentAtDamage = resolvedState.players[recipient.playerId];
        const result = damagePlayerWithEvent(resolvedState.players, recipient.playerId, "self", amount, cause, "effect", recipient.redirectedBy);
        resolvedState = {
          ...resolvedState,
          players: result.value,
        };
        lethalDamage = result.value[0].lifePoints === 0 || result.value[1].lifePoints === 0;
        eventGroups.push(...result.eventGroups);
        break;
      }
      case "draw": {
        flushDecks();
        const drawingPlayerId = action.source.player.relativePlayer === "self"
          ? perspectivePlayerId
          : getOpponentPlayerId(perspectivePlayerId);
        const result = drawCards(
          resolvedState.players,
          drawingPlayerId,
          boundDrawCount(action.source.count),
          cause,
          "effect_resolution",
        );
        resolvedState = {
          ...resolvedState,
          players: result.value,
        };
        eventGroups.push(...result.eventGroups);
        recordDeckAccess(result);
        break;
      }
      case "send_to_grave": {
        flushDecks();
        if (action.source.type === "all_face_up_monsters") {
          const eligible = fieldTributeCandidates(context, resolvedState).filter(t => !blocksResolution(context, t.card, cause));
          const result = sendSelectedCardsToOwnerGraveyard(resolvedState.players, eligible, cause, "tribute", false, context);
          resolvedState = { ...resolvedState, players: result.value };
          eventGroups.push(...result.eventGroups);
          if (action.resultID) resolutionResults.set(action.resultID, fieldTributeResult(context, result.eventGroups.flatMap(g => g.events)));
          break;
        }
        if (action.source.type === "selection" || action.source.type === "target" ||
            action.source.type === "other_own_field_cards" || action.source.type === "effect_source") {
          let selectedCards: readonly EffectCardSelectionReference[];
          if (action.source.type === "effect_source") {
            selectedCards = effectSource ? [effectSource] : [];
          } else if (action.source.type === "other_own_field_cards") {
            const source = effectSource?.card ?? ("sourceCard" in cause ? cause.sourceCard : undefined);
            if (!source) throw new Error("Sending other field cards requires an effect source");
            selectedCards = filterCards(context, resolvedState, {
              perspectivePlayerId,
              anyOf: (["monster_zone", "spell_trap_zone", "field_zone"] as const).map(zone => ({
                allOf: [{ type: "location", relativePlayer: "self", zone, negated: false }],
              })),
            }).filter(c => !isSameCardObject(c.card, source));
          } else {
            const bound = action.source.type === "target"
              ? targetsById.get(action.source.targetID)
              : cardSelectionsById.get(action.source.selectionID);
            if (bound === undefined) {
              if (action.source.type === "target")
                throw new GameRuleError("INVALID_EFFECT_TARGET", `Missing target group ${action.source.targetID}`);
              throw new GameRuleError("EFFECT_SELECTION_MISMATCH",
                `No resolved card choice exists for selection ${action.source.selectionID}`);
            }
            selectedCards = action.source.type === "selection" && action.source.project === "opposing_column"
              ? opposingColumn(resolvedState, bound) : bound;
          }
          const eligible = selectedCards.filter(t =>
            (action.source.type !== "target" || !isNegatedCardActivationSource(resolvedState.chainLifecycle, t.card)) &&
            !hasDeclaredImmunity(t));
          const result = sendSelectedCardsToOwnerGraveyard(
            resolvedState.players, eligible, cause, "method" in action ? action.method : undefined,
            selectedCards.some(c => c.zone === "deck") && redirectsDeckSend(context, resolvedState) && "deck", context,
          );
          resolvedState = { ...resolvedState, players: result.value };
          eventGroups.push(...result.eventGroups);
          if (action.source.type === "effect_source" && !result.movedCount)
            eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: "send_to_grave",
              reason: "source_missing" }]));
          if (action.source.type === "target" && !result.movedCount)
            eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: "send_to_grave",
              targetId: action.source.targetID, reason: selectedCards.length > 1 ? "targets_missing" : "target_missing" }]));
          const succeeded = selectedCards.length > 0 &&
            ("method" in action && action.method === "tribute" ? result.movedCount : result.sentCards.length) === selectedCards.length;
          if (action.resultID !== undefined) {
            const actualCard = result.sentCards.length === 1 ? result.sentCards[0] : undefined;
            // Validate a single actual send even when another selected card was redirected.
            const sent = successfulMovement(context, actualCard?.definitionId);
            resolutionResults.set(action.resultID, succeeded && actualCard
              ? { ...sent, sentFrom: cardObjectIdOf(selectedCards[0]!.card) }
              : { succeeded });
          }
          break;
        }
        const source = action.source;
        const player = source.type === "deck_top" ? source.player : undefined;
        const affectedPlayerId = player?.type === "player_selection"
          ? playerSelectionsById.get(player.selectionID)
          : player?.relativePlayer === "opponent" ? getOpponentPlayerId(perspectivePlayerId) : perspectivePlayerId;
        if (affectedPlayerId === undefined) break;
        const count = source.type === "own_deck_surplus"
          ? deckSurplus(resolvedState.players, affectedPlayerId) : source.count;
        const redirected = redirectsDeckSend(context, resolvedState);
        const result = sendDeckTopCardsToGrave(resolvedState.players, affectedPlayerId, count, cause, redirected);
        if (action.resultID !== undefined) {
          const succeeded = !redirected && result.value[affectedPlayerId].deck.length < resolvedState.players[affectedPlayerId].deck.length;
          resolutionResults.set(action.resultID, { succeeded });
        }
        resolvedState = { ...resolvedState, players: result.value };
        eventGroups.push(...result.eventGroups);
        recordDeckAccess(result);
        break;
      }
      case "selection": {
        if (action.selection.type === "choose_number") {
          const boundedPlayerId = action.selection.maximumBound === undefined
            ? undefined
            : action.selection.maximumBound.relativePlayer === "self"
              ? perspectivePlayerId : getOpponentPlayerId(perspectivePlayerId);
          const filter = action.selection.alternativesIfFaceUp;
          const limit = filter && !filterCards(context, resolvedState,
            instantiateCardFilter(filter, perspectivePlayerId), "face_up_field").length
            ? action.selection.minimum : action.selection.maximum;
          const maximum = boundedPlayerId === undefined ? limit
            : Math.min(limit, resolvedState.players[boundedPlayerId].deck.length);
          const input = selections[selectionIndex];
          const { selectionID, minimum } = action.selection;
          const threshold = action.selection.branchesByFaceUpCount;
          let available: number[] | undefined;
          if (threshold) {
            const count = filterCards(context, resolvedState,
              instantiateCardFilter(threshold, perspectivePlayerId), "face_up_field").length;
            // A missing lower option must not suppress a higher one. Use the same live
            // pools as the branch itself, after all preceding actions have resolved.
            available = [0];
            for (const branch of effect.resolution) {
              const gate = branch.ifNumber;
              if (gate?.selectionID !== selectionID || !gate.value || gate.value > Math.min(maximum, count)) continue;
              const first = branch.actions[0];
              if (first?.actionType === "selection" && first.selection.type === "choose_cards" &&
                  compatibleCardSelectionCandidates(context, resolvedState, perspectivePlayerId, effect, first.selection,
                    effectSource, numberSelectionsById, "resolution").length < first.selection.count) continue;
              if (first?.actionType === "destroy" && first.source.type === "matching" &&
                  !matchingDestructionCandidates(context, resolvedState, first, perspectivePlayerId).length) continue;
              if (!available.includes(gate.value)) available.push(gate.value);
            }
            if (available.length === 1) break;
          }
          if (preview && !input && maximum >= minimum) return { status: "choice",
            options: (available ?? Array.from({ length: maximum - minimum + 1 }, (_, i) => minimum + i))
              .map(value => [{ type: "choose_number", selectionID, value }]) };
          const matchesStep = input?.type === "choose_number" && input.selectionID === selectionID;
          if (maximum < minimum && !matchesStep) {
            // An unavailable number bounds its dependent deck window to zero cards.
            numberSelectionsById.set(action.selection.selectionID, 0);
            eventGroups.push(createEventGroup([{
              type: "effect_not_applied", cause, actionType: "selection",
              targetId: action.selection.selectionID, reason: "no_eligible_cards",
            }]));
            break;
          }
          if (!matchesStep || input.value < action.selection.minimum || input.value > maximum ||
              (available && !available.includes(input.value))) {
            throw new GameRuleError("EFFECT_SELECTION_MISMATCH",
              `Invalid number choice for selection ${action.selection.selectionID}`);
          }
          selectionIndex += 1;
          numberSelectionsById.set(action.selection.selectionID, input.value);
          eventGroups.push(createEventGroup([{
            type: "number_selected", cause, selectionId: action.selection.selectionID,
            selectingPlayerId: perspectivePlayerId, value: input.value,
          }]));
          break;
        }
        if (action.selection.type === "choose_player") {
          const minimumDeckCount = action.selection.condition.count;
          const candidates = action.selection.relativePlayers.flatMap((relativePlayer) => {
            const playerId = relativePlayer === "self" ? perspectivePlayerId
              : getOpponentPlayerId(perspectivePlayerId);
            return resolvedState.players[playerId].deck.length >= minimumDeckCount
              ? [playerId] : [];
          });
          const input = selections[selectionIndex];
          const { selectionID } = action.selection;
          if (preview && !input && candidates.length) return { status: "choice",
            options: candidates.map(playerId => [{ type: "choose_player", selectionID, playerId }]) };
          const matchesStep = input?.type === "choose_player" && input.selectionID === selectionID;
          if (candidates.length === 0 && !matchesStep) {
            eventGroups.push(createEventGroup([{
              type: "effect_not_applied", cause, actionType: "selection",
              targetId: action.selection.selectionID, reason: "no_eligible_players",
            }]));
            break;
          }
          if (!matchesStep || !candidates.includes(input.playerId)) {
            throw new GameRuleError("EFFECT_SELECTION_MISMATCH",
              `Invalid player choice for selection ${action.selection.selectionID}`);
          }
          selectionIndex += 1;
          playerSelectionsById.set(action.selection.selectionID, input.playerId);
          eventGroups.push(createEventGroup([{
            type: "player_selected", cause, selectionId: action.selection.selectionID,
            selectingPlayerId: perspectivePlayerId, selectedPlayerId: input.playerId,
          }]));
          break;
        }
        if (action.selection.type !== "choose_cards") {
          throw new Error(`Unsupported resolution selection: ${action.selection.type}`);
        }
        const input = selections[selectionIndex];
        const boundResult = action.selection.numericBound === undefined ? undefined
          : resolutionResults.get(action.selection.numericBound.value.resultID);
        const boundAttack = boundResult?.succeeded ? boundResult.movedCardAtk : undefined;
        let pool = action.selection.numericBound !== undefined
          ? boundAttack === undefined ? [] : boundedCardSelectionCandidates(context, resolvedState, perspectivePlayerId,
              action.selection, boundAttack, effectSource, numberSelectionsById, effect)
          : compatibleCardSelectionCandidates(context, resolvedState, perspectivePlayerId, effect, action.selection,
              effectSource, numberSelectionsById, "resolution");
        if (action.selection.levelSumFromBanishID !== undefined) {
          const result = resolutionResults.get(action.selection.levelSumFromBanishID);
          const sum = result?.succeeded ? result.banishedLevelSum : undefined;
          pool = sum === undefined ? [] : pool.filter(c => leveledMonster(context, c.card)?.level === sum);
        }
        if (action.selection.excludeDestroyedNamesFrom !== undefined) {
          const result = resolutionResults.get(action.selection.excludeDestroyedNamesFrom);
          const excluded = result?.succeeded ? result.destroyedCardIds : undefined;
          pool = excluded ? pool.filter(c => !excluded.has(c.card.definitionId)) : [];
        }
        const comparison = action.selection.compareTarget;
        let candidates = comparison ? compareWithTarget(context, resolvedState, action.selection,
          targetsById.get(comparison.targetID)?.[0], pool) : pool;
        if (action.selection.highestLevel) {
          const leveled = candidates.flatMap(candidate => {
            const definition = leveledMonster(context, candidate.card);
            return definition ? [{ candidate, level: currentLevel(candidate.card, definition.level) }] : [];
          });
          const highest = Math.max(...leveled.map(entry => entry.level));
          candidates = leveled.filter(entry => entry.level === highest).map(entry => entry.candidate);
        }
        const choice = action.selection;
        const { selectionID, optional, maximumBound, maximumDistinctRevival } = choice;
        const handGraveyardPair = actions.flatMap(a => a.actionType === "special_summon" && a.simultaneousFromHandAndGraveyard &&
          a.source.type === "selection" && a.source.selectionID === selectionID ? [a.simultaneousFromHandAndGraveyard] : [])[0];
        const xyzState = handGraveyardPair?.xyzSelectionID !== undefined ? resolvedState : undefined;
        // Retain the minimum on an empty pool to follow the mandatory shortfall path.
        const { countFromCostID } = action.selection;
        const count = countFromCostID !== undefined
          ? payments?.filter(p => p.costID === countFromCostID).length ?? 0
          : maximumDistinctRevival && candidates.length
          ? Math.min(distinctSelectionNames(context, candidates), emptyMainMonsterIndices(resolvedState.players[perspectivePlayerId]).length)
          : action.selection.count;
        if (countFromCostID !== undefined && !count) throw Error("Missing card payment for resolution selection");
        const opponent = getOpponentPlayerId(perspectivePlayerId);
        const chooser = cardChooser(action.selection, perspectivePlayerId);
        if (action.selection.candidateWindow?.type === "one_per_zone_random_hand") {
          if (preview && !input) return { status: "choice", state: resolvedState, chooser,
            options: perZoneOptions(candidates, selectionID) };
          const choice = resolvePerZoneChoice(candidates, selectionID, input, selections[selectionIndex + 1],
            resolvedState.randomState);
          selectionIndex += 2;
          resolvedState = { ...resolvedState, randomState: choice.randomState };
          if (!choice.input.cardInstanceIds.length) {
            cardSelectionsById.set(selectionID, []);
            break;
          }
          const result = resolveCardSelectionWithEvents(context, resolvedState, perspectivePlayerId,
            { ...action.selection, count: 1 }, choice.input, cause, effectSource, numberSelectionsById, candidates, count);
          cardSelectionsById.set(selectionID, result.value);
          eventGroups.push(...result.eventGroups);
          break;
        }
        const window = action.selection.candidateWindow;
        const inspect = window?.type === "fixed_deck_top" && window.reorderRemaining;
        if (inspect && resolvedState.players[perspectivePlayerId].deck.length < window.count) {
          cardSelectionsById.set(selectionID, []);
          break;
        }
        const handOwner = window?.type === "confirmed_opponent_hand" ? opponent
          : window?.type === "confirmed_self_hand" ? perspectivePlayerId : undefined;
        const confirmedHand = handOwner === undefined ? undefined
          : { playerId: handOwner, cards: resolvedState.players[handOwner].hand };
        const resolutionShortfall = action.selection.resolutionShortfall ?? (confirmedHand ? "no_selection" : undefined);
        if (confirmedHand?.cards.length) eventGroups.push(createEventGroup([{
          type: "cards_revealed", cause, playerId: confirmedHand.playerId, zone: "hand",
          cards: confirmedHand.cards.map(card => cardEventReference(card)),
        }]));
        let maximum = !maximumBound ? count : maximumBound.type === "constant" ? maximumBound.value
          : resolveCardCount(context, resolvedState, perspectivePlayerId, maximumBound, effectSource?.card);
        // A batch needs one main zone per selected monster, plus any included source.
        for (const consumer of actions) {
          if (consumer.actionType !== "special_summon" || consumer.source.type !== "selection" ||
              consumer.source.selectionID !== selectionID || !(consumer.simultaneousFromDeck ||
                consumer.simultaneousFromHand || consumer.simultaneousFromHandAndGraveyard ||
                consumer.simultaneousFromGraveyard)) continue;
          const slots = emptyMainMonsterIndices(resolvedState.players[perspectivePlayerId]).length;
          maximum = Math.min(maximum, Math.max(0, slots - (consumer.simultaneousFromDeck?.includeSourceFromHand ? 1 : 0)));
        }
        if (count === 0 && (!maximum || !candidates.length) && !inspect) {
          cardSelectionsById.set(selectionID, []);
          break;
        }
        const shortfall = !canSelectCards(context, action.selection, candidates, count, maximum);
        if (shortfall && typeof resolutionShortfall === "object") {
          // No player decision is due. Consumers of the missing selection must not run.
          skippedSelections.add(selectionID);
          flushDecks();
          const hand = resolvedState.players[perspectivePlayerId].hand;
          const sent = sendSelectedCardsToOwnerGraveyard(resolvedState.players, hand.map((card, zoneIndex) =>
            ({ card, zoneIndex, zone: "hand", playerId: perspectivePlayerId })), cause);
          resolvedState = { ...resolvedState, players: sent.value };
          eventGroups.push(...sent.eventGroups);
          break;
        }
        if (preview && !input) {
          const groups = chooseCountRangeCombinations(candidates, count, maximum)
            .filter(group => !handGraveyardPair || isHandGraveyardPair(context, perspectivePlayerId, group, xyzState))
            .filter(group => matchesSelectionGroup(context, choice, group))
            .map(group => group.map(c => c.card.instanceId));
          if ((optional && count > 0) || (resolutionShortfall === "no_selection" && shortfall)) groups.push([]);
          if (inspect && groups.length) {
            const inspectedDeckCards = resolvedState.players[perspectivePlayerId].deck.slice(0, window.count);
            return { status: "choice", state: resolvedState, chooser, inspectedDeckCards,
              options: inspectedDeckOptions(selectionID, groups, inspectedDeckCards) };
          }
          if (groups.length) return { status: "choice", state: resolvedState, chooser,
            ...(confirmedHand && { confirmedHand }),
            ...(action.selection.revealCandidates && action.selection.candidateWindow?.type === "fixed_deck_top" &&
              candidates.length > 0 && { revealedDeckCards: candidates.map(c => c.card) }),
            options: groups.map(cardInstanceIds =>
              [{ type: "choose_cards", selectionID, cardInstanceIds }]) };
        }
        // A later independent choice can still supply input after a mandatory shortfall.
        if (!action.selection.optional && shortfall &&
            (input === undefined || (input.type === "choose_cards" && input.zoneVersions !== undefined) ||
              (resolutionShortfall === undefined &&
                (input.type !== "choose_cards" || input.selectionID !== action.selection.selectionID)))) {
          const failedSelectionId = action.selection.selectionID;
          cardSelectionsById.set(failedSelectionId, []);
          const downstreamBanishReportsFailure = segment.actions.some((candidateAction) => {
            if (candidateAction.actionType !== "banish") return false;
            const candidateTargets = candidateAction.source;
            return candidateTargets.type === "selection" && "selectionID" in candidateTargets &&
              candidateTargets.selectionID === failedSelectionId;
          });
          if (!downstreamBanishReportsFailure) {
            eventGroups.push(createEventGroup([{
              type: "effect_not_applied", cause, actionType: "selection",
              targetId: failedSelectionId, reason: "no_eligible_cards",
            }]));
          }
          break;
        }
        if (input?.type !== "choose_cards" || input.zoneVersions) {
          throw new GameRuleError(
            "EFFECT_SELECTION_MISMATCH",
            `Missing card choice input for selection ${action.selection.selectionID}`,
          );
        }
        if (inspect) {
          resolvedState = orderInspectedCards(resolvedState, perspectivePlayerId, window.count,
            input.cardInstanceIds, input.remainingDeckOrder);
        } else if (input.remainingDeckOrder) {
          throw new GameRuleError("INVALID_EFFECT_SELECTION", "No inspected cards to order");
        }
        if (input.selectionID === action.selection.selectionID && ((count === 0 && matchesSelectionGroup(context, choice, [])) || action.selection.optional ||
            (resolutionShortfall === "no_selection" &&
             shortfall)) && input.cardInstanceIds.length === 0) {
          selectionIndex += 1;
          cardSelectionsById.set(action.selection.selectionID, []);
          break;
        }
        const result = resolveCardSelectionWithEvents(
          context,
          resolvedState,
          perspectivePlayerId,
          { ...action.selection, count },
          input,
          cause,
          effectSource,
          numberSelectionsById,
          candidates,
          maximum,
        );
        if (handGraveyardPair && !isHandGraveyardPair(context, perspectivePlayerId, result.value, xyzState))
          throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected one monster of the same level from hand and graveyard each");
        selectionIndex += 1;
        cardSelectionsById.set(action.selection.selectionID, result.value);
        eventGroups.push(...result.eventGroups);
        recordDeckAccess(result);
        break;
      }
      case "replace_field_and_transfer_counters": {
        const selected = cardSelectionsById.get(action.source.selectionID)?.[0];
        if (!selected || !effectSource) break;
        const result = replaceFieldAndTransfer(context, resolvedState, perspectivePlayerId, effectSource.card,
          selected, action.counterType, cause);
        if (result) {
          resolvedState = result.value;
          eventGroups.push(...result.eventGroups);
          recordDeckAccess(result);
        }
        break;
      }
      case "place_in_pendulum_zone":
      case "place_in_source_pendulum_zone": {
        const selected = action.actionType === "place_in_pendulum_zone"
          ? targetsById.get(action.source.targetID)?.[0] : cardSelectionsById.get(action.source.selectionID)?.[0];
        if (!selected) break;
        const zones = emptyPendulumSlots(resolvedState.players[perspectivePlayerId].spellTrapZone);
        let zoneIndex: number;
        const from = { objectId: cardObjectIdOf(selected.card), playerId: selected.playerId,
          zone: selected.zone, zoneIndex: selected.zoneIndex };
        if (action.actionType === "place_in_pendulum_zone") {
          const found = locateMonsterObject(resolvedState.players, selected.card);
          if (!found || found.monster.position === "face_down_defense" || !zones.length) break;
          from.playerId = found.playerId;
          from.zoneIndex = found.zoneIndex;
          if (preview && selectionIndex === selections.length) return { status: "choice",
            options: zones.map(zoneIndex => [{ type: "choose_zone", zone: "spell_trap_zone", zoneIndex }]) };
          const choice = selections[selectionIndex++];
          if (choice?.type !== "choose_zone" || choice.zone !== "spell_trap_zone" || !zones.includes(choice.zoneIndex))
            throw new GameRuleError("INVALID_EFFECT_SELECTION", "Choose an empty Pendulum Zone");
          zoneIndex = choice.zoneIndex;
        } else {
          if (effectSource?.zone !== "spell_trap_zone" || !zones.includes(effectSource.zoneIndex)) break;
          zoneIndex = effectSource.zoneIndex;
        }
        if (!locateCardObject(resolvedState.players, from)) break;
        const { players, movement, cleanups } = moveCardObject(resolvedState.players, from, {
          playerId: perspectivePlayerId, zone: "spell_trap_zone", zoneIndex, presentation: "face_up", pendulumZone: "resolved",
        });
        resolvedState = { ...resolvedState, players };
        eventGroups.push(createEventGroup([cardMovedEvent({ movement, cause, method: "move",
          movementCause: "effect_resolution", disclosure: { type: "public" } }), ...xyzCleanupEvents(cleanups)]));
        if (selected.zone === "deck")
          deckAccesses.record({ accesses: [{ mode: "randomized", playerId: selected.playerId }] });
        break;
      }
      case "add_to_hand": {
        const selectedCards = cardSelectionsById.get(action.source.selectionID);
        if (selectedCards === undefined) {
          throw new GameRuleError(
            "EFFECT_SELECTION_MISMATCH",
            `No resolved card choice exists for selection ${action.source.selectionID}`,
          );
        }
        // A separate action between selection and movement can restore a restriction.
        const eligible = eligibleHandSelections(context, resolvedState, selectedCards, effectSource?.card);
        if (!eligible.length) break;
        const window = getCardSelectionDefinition(effect, action.source.selectionID).candidateWindow;
        const ordered = window?.type === "fixed_deck_top" && window.reorderRemaining;
        const disclosure = getSelectionDisclosure(effect, action.source.selectionID, perspectivePlayerId);
        if (ordered && disclosure.type === "public") eventGroups.push(createEventGroup([{
          type: "cards_revealed", cause, playerId: perspectivePlayerId, zone: "deck",
          cards: eligible.map(c => cardEventReference(c.card)),
        }]));
        const receivingPlayerId = action.destination.relativePlayer === "self"
          ? perspectivePlayerId : getOpponentPlayerId(perspectivePlayerId);
        const result = addSelectedCardsToHand(
          context, resolvedState.players,
          receivingPlayerId,
          eligible,
          cause,
          disclosure, ordered ? "ordered" : "randomized",
        );
        resolvedState = { ...resolvedState, players: result.value };
        eventGroups.push(...result.eventGroups);
        recordDeckAccess(result);
        if (action.prohibitAddedCardEffectsUntilTurnEnd) {
          const definitionIds = result.eventGroups.flatMap(group => group.events.flatMap(event =>
            event.type === "card_moved" && event.toObject.zone === "hand" ? [event.card.definitionId] : []));
          if (definitionIds.length) establishInfluence(receivingPlayerId, {
            type: "prohibit_added_card_effect_activation", definitionIds,
            disclosure: getCardSelectionDefinition(effect, action.source.selectionID).disclosure,
          }, actionIndex);
        }
        break;
      }
      case "return_to_owner_graveyard":
      case "return_to_owner_deck":
      case "return_to_owner_hand": {
        if (action.source.type === "target") {
          const targetId = action.source.targetID;
          const targets = targetsById.get(targetId);
          const declaration = effect.activation.find(a => a.selection.target.targetID === targetId)?.selection.target;
          if (!targets && declaration && action.actionType === "return_to_owner_hand" &&
              isMandatoryGraveyardRecovery(effect, declaration)) {
            eventGroups.push(createEventGroup([{
              type: "effect_not_applied", cause, actionType: action.actionType, reason: "no_eligible_cards",
            }]));
            break;
          }
          if (!declaration || !targets || targets.length < declaration.count.minimum ||
              targets.length > declaration.count.maximum || !meetsTargetDistribution(declaration, targets, perspectivePlayerId) ||
              new Set(targets.map(t => t.card.instanceId)).size !== targets.length ||
              targets.some(t => !matchesReturnTargetBinding(context, declaration.filter, perspectivePlayerId, t))) {
            throw new GameRuleError("INVALID_EFFECT_TARGET", `Invalid return target group: ${targetId}`);
          }
          if (action.actionType === "return_to_owner_graveyard") {
            const remaining = targets.filter(target => {
              const located = locateCardObject(resolvedState.players, {
                objectId: cardObjectIdOf(target.card), playerId: target.playerId,
                zone: target.zone, zoneIndex: target.zoneIndex,
              });
              return located && located.banishedPresentation === target.banishedPresentation;
            });
            const result = sendSelectedCardsToOwnerGraveyard(resolvedState.players, remaining, cause);
            resolvedState = { ...resolvedState, players: result.value };
            if (result.movedCount === 0) {
              eventGroups.push(createEventGroup([{
                type: "effect_not_applied", cause, actionType: action.actionType, targetId, reason: "targets_missing",
              }]));
            } else eventGroups.push(...result.eventGroups);
            break;
          }
          // Field-wide top placement stays bound to the original side. A monster
          // target alone follows its object through a change of control.
          const placement = action.actionType === "return_to_owner_deck" ? action.destination.placement : undefined;
          const fieldTop = placement === "top" && ["monster_zone", "spell_trap_zone", "field_zone"].every(zone =>
            declaration.filter.anyOf.some(({ allOf }) => allOf.some(c => c.type === "location" && !c.negated &&
              c.relativePlayer === "opponent" && c.zone === zone)));
          const requiredController = action.actionType === "return_to_owner_hand" ? action.requiredTargetController : undefined;
          const returned = returnTargetToOwner(context, resolvedState.players, targets, targetId, cause, action.actionType,
            placement, fieldTop ? "original_controller" : "any_controller",
            action.actionType === "return_to_owner_deck" ? { requireAll: action.source.requireAll }
              : { requiredTargetPosition: action.requiredTargetPosition, requiredControllerId: requiredController === undefined
                ? undefined : requiredController === "self" ? perspectivePlayerId : getOpponentPlayerId(perspectivePlayerId) });
          resolvedState = { ...resolvedState, players: returned.value };
          eventGroups.push(...returned.eventGroups);
          recordDeckAccess(returned);
          break;
        }
        if (action.actionType === "return_to_owner_deck") {
          const selected = action.source.type === "selection"
            ? cardSelectionsById.get(action.source.selectionID) ?? []
            : effectSource ? [effectSource] : [];
          const returned = returnSelectedToDeck(context, resolvedState.players, selected, cause, action.destination.placement);
          resolvedState = { ...resolvedState, players: returned.value };
          eventGroups.push(...returned.eventGroups);
          recordDeckAccess(returned);
          break;
        }
        if (action.actionType !== "return_to_owner_hand") throw new GameRuleError("INVALID_EFFECT_TARGET", "Return requires a target");
        if (action.source.type === "matching") {
          const result = returnMatchingCardsToHand(context, resolvedState, perspectivePlayerId, action.source.filter, cause, effectSource?.card);
          resolvedState = { ...resolvedState, players: result.value };
          eventGroups.push(...result.eventGroups);
          break;
        }
        const result = returnEffectSourceToOwnerHand(
          resolvedState.players, action.source.type === "triggering_attacker" ? triggeringAttacker :
            action.source.type === "triggering_battle_opponent" ? triggeringBattleOpponent : effectSource,
          cause, action.source.type !== "effect_source" ? "current_monster_zone" : action.sourceRequirement, context,
        );
        resolvedState = { ...resolvedState, players: result.value };
        eventGroups.push(...result.eventGroups);
        break;
      }
      case "return_banished_by_source": {
        flushDecks();
        if (!effectSource) break;
        const ids = reservedByDepartedSource(resolvedState, effectSource.card);
        const returned = returnBanishedMonsters(context, resolvedState, cause, { ids, chooseZone: () => undefined });
        resolvedState = returned.value;
        eventGroups.push(...returned.eventGroups);
        break;
      }
      case "banish": {
        const blocked = graveyardBanishProhibited(context, resolvedState, perspectivePlayerId);
        if (action.resultID) resolutionResults.set(action.resultID, { succeeded: false });
        const applyBanish = (result: ReturnType<typeof banishCards>, count: number) => {
          resolvedState = { ...resolvedState, players: result.value };
          recordDeckAccess(result);
          banishOutcomes.push({ status: "applied", count });
          // Only actual moves in the original group supply Levels or an acquired declaration.
          for (const group of result.eventGroups) {
            eventGroups.push(group);
            if (!action.resultID && !action.acquireNameAndEffectsUntilEndPhase) continue;
            const moved = group.events.flatMap(e =>
              e.type === "card_moved" && e.toObject.zone === "banished" ? [e.card] : []);
            if (action.resultID && moved.length) {
              const sum = levelSum(context, moved);
              resolutionResults.set(action.resultID, { succeeded: true, ...(sum !== undefined && { banishedLevelSum: sum }) });
            }
            if (!action.acquireNameAndEffectsUntilEndPhase || count !== 1 || !effectSource) continue;
            const acquiredDefinitionId = moved[0]?.definitionId;
            const found = locateMonsterObject(resolvedState.players, effectSource.card);
            if (!found || found.monster.position === "face_down_defense" || acquiredDefinitionId === undefined ||
                context.cardsById.get(acquiredDefinitionId)?.cardType !== "monster") continue;
            const { playerId, zoneIndex, monster } = found;
            const players = { ...resolvedState.players };
            players[playerId] = withMonsterAt(players[playerId], zoneIndex, { ...monster, acquiredDefinitionId });
            resolvedState = { ...resolvedState, players };
            eventGroups[eventGroups.length - 1] = createEventGroup([...group.events, {
              type: "monster_acquisition", cause, card: cardEventReference(monster), acquiredDefinitionId, change: "applied",
            }]);
          }
          if (!action.thenBanishSameNameFrom) return;

          // A token that disappeared did not enter the banished collection.
          const banished = result.eventGroups.flatMap(group => group.events.flatMap(event =>
            event.type === "card_moved" && event.toObject.zone === "banished"
              ? [context.cardsById.get(event.card.definitionId)!] : []));
          if (!banished.length) return;
          const opponent = getOpponentPlayerId(perspectivePlayerId);
          const copies = (["hand", "deck"] as const).flatMap(sourceZone =>
            result.value[opponent][sourceZone].flatMap((card, sourceZoneIndex) => {
              const candidate = context.cardsById.get(card.definitionId)!;
              const matches = banished.some(source => source.ruleName || candidate.ruleName
                ? sharesOriginalName(source, candidate) : source.name === candidate.name);
              return matches
                ? [{ card, sourcePlayerId: opponent, sourceZone, sourceZoneIndex,
                    presentation: "face_up" as const, banishReason: "effect_resolution" as const }] : [];
            }));
          deckAccesses.record({ accesses: [{ mode: "randomized", playerId: opponent }] });
          if (!copies.length) return;
          const followup = banishCards(result.value, copies, perspectivePlayerId, cause);
          resolvedState = { ...resolvedState, players: followup.value };
          eventGroups.push(...followup.eventGroups);
          banishOutcomes.push({ status: "applied", count: copies.length });
        };
        if (action.source.type === "selection" || action.source.type === "opponent_field_surplus") {
          const { selectionID } = action.source;
          let selectedCards: readonly EffectCardSelectionReference[] | undefined;
          if (action.source.type === "opponent_field_surplus") {
            // The opponent performs this instruction. Immunity does not filter their cards.
            const chooser = getOpponentPlayerId(perspectivePlayerId);
            const surplus = fieldCardCount(resolvedState.players[chooser]) -
              fieldCardCount(resolvedState.players[perspectivePlayerId]);
            const pool = filterCards(context, resolvedState, {
              perspectivePlayerId: chooser,
              anyOf: (["monster_zone", "spell_trap_zone", "field_zone"] as const).map(zone => ({
                allOf: [{ type: "location", relativePlayer: "self", zone, negated: false }],
              })),
            }).filter(({ card }) => action.presentation !== "face_down" || !("token" in card && card.token));
            const count = Math.min(surplus, pool.length);
            selectedCards = [];
            if (count > 0) {
              if (preview && selectionIndex === selections.length)
                return { status: "choice", state: resolvedState, chooser,
                  options: chooseCountRangeCombinations(pool, count, count).map(cards =>
                    [{ type: "choose_cards", selectionID, cardInstanceIds: cards.map(c => c.card.instanceId) }]) };
              const answer = selections[selectionIndex++];
              if (answer?.type !== "choose_cards" || answer.selectionID !== selectionID ||
                  answer.cardInstanceIds.length !== count || answer.zoneVersions || answer.remainingDeckOrder)
                throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected a field surplus choice");
              selectedCards = pool.filter(c => answer.cardInstanceIds.includes(c.card.instanceId));
              if (selectedCards.length !== count)
                throw new GameRuleError("INVALID_EFFECT_SELECTION", "Invalid field surplus cards");
            }
          } else {
            selectedCards = cardSelectionsById.get(selectionID)?.filter(c =>
              (!blocked || c.zone !== "graveyard") && !hasDeclaredImmunity(c));
          }
          if (selectedCards === undefined) {
            throw new GameRuleError(
              "EFFECT_SELECTION_MISMATCH",
              `No resolved card choice exists for selection ${action.source.selectionID}`,
            );
          }
          if (selectedCards.length === 0) {
            banishOutcomes.push({ status: "not_applied", reason: "no_eligible_cards" });
            eventGroups.push(createEventGroup([{
              type: "effect_not_applied",
              cause,
              actionType: "banish",
              reason: "no_eligible_cards",
            }]));
            break;
          }
          const result = banishCards(
            resolvedState.players,
            selectedCards.map((target) => ({
              card: target.card,
              sourcePlayerId: target.playerId,
              sourceZone: target.zone as "deck" | "extra_deck" | "hand" | "graveyard" |
                "monster_zone" | "spell_trap_zone" | "field_zone",
              sourceZoneIndex: target.zoneIndex,
              presentation: action.presentation,
              banishReason: "effect_resolution" as const,
            })),
            perspectivePlayerId,
            cause,
            action.source.type === "selection" && getCardSelectionDefinition(effect, selectionID).candidateWindow?.type === "deck_top"
              ? "ordered" : "randomized",
          );
          applyBanish(result, selectedCards.length);
          break;
        }
        const targetId = action.source.type === "target" ? action.source.targetID : undefined;
        const targets = action.source.type === "triggering_summons"
          ? eligibleSummons(context, resolvedState.players, perspectivePlayerId, summons!)
          : targetId === undefined ? (effectSource?.zone === "monster_zone" ? [effectSource] : [])
          : targetsById.get(targetId) ?? ("optional" in effect && !effect.optional &&
          effect.activation.some(a => a.selection.target.targetID === targetId &&
            isFixedTrapBanishTarget(effect, a.selection.target)) ? [] : undefined);
        if (targets === undefined) {
          throw new GameRuleError(
            "INVALID_EFFECT_TARGET",
            `No resolved targets exist for target ID ${targetId}`,
          );
        }
        const pairZone = action.source.type !== "target" ? undefined
          : action.source.withGraveyardSource ? "graveyard" : action.source.withMonsterSource ? "monster_zone" : undefined;
        const group = pairZone && effectSource?.zone === pairZone ? [...targets, effectSource] : targets;
        const locatedTargets = group.flatMap((target) => {
          if (!(target.zone === "graveyard" || target.zone === "monster_zone" ||
              target.zone === "spell_trap_zone" || target.zone === "field_zone") ||
              isNegatedCardActivationSource(resolvedState.chainLifecycle, target.card)) return [];
          const located = locateCardObject(resolvedState.players, {
            objectId: cardObjectIdOf(target.card), playerId: target.playerId,
            zone: target.zone, zoneIndex: target.zoneIndex,
          });
          return located === undefined ? [] : [located];
        });
        const remainingTargets = locatedTargets.filter(c =>
          (action.source.type !== "effect_source" || !action.source.requireFaceUp ||
            ("position" in c.card && c.card.position !== "face_down_defense")) &&
          (!blocked || c.zone !== "graveyard") && !blocksResolution(context, c.card, cause));
        const missingTargets = action.source.type === "target" && action.source.requireAll &&
          locatedTargets.length !== group.length;
        const incomplete = missingTargets || pairZone && (effectSource?.zone !== pairZone || targets.length === 0 ||
          locatedTargets.length !== targets.length + 1 || locatedTargets.some(t => t.zone !== pairZone) ||
          new Set(locatedTargets.map(t => t.card.instanceId)).size !== locatedTargets.length);
        if (incomplete || remainingTargets.length === 0) {
          const reason = incomplete || !locatedTargets.length ? "targets_missing" : "no_eligible_cards";
          banishOutcomes.push({ status: "not_applied", reason });
          eventGroups.push(createEventGroup([{
            type: "effect_not_applied",
            cause,
            actionType: "banish",
            ...(targetId !== undefined && { targetId }),
            reason,
          }]));
          break;
        }
        const result = banishCards(
          resolvedState.players,
          remainingTargets.map((target) => ({
            ...(action.reserveZoneUntilReturn === true && effectSource && { reserveFor: { source: cardObjectIdOf(effectSource.card) } }),
            ...(action.reserveZoneUntilReturn === "next_self_standby" && { reserveFor: { standbyPlayerId: perspectivePlayerId } }),
            ...(action.returnImmediately && { returnImmediately: true }),
            ...(action.returnAtBattlePhaseEnd && { returnAtBattlePhaseEnd: true }),
            ...(action.returnAtEndPhase && { returnAtEndPhase: true }),
            card: target.card,
            sourcePlayerId: target.playerId,
            sourceZone: target.zone as "graveyard" | "monster_zone" | "spell_trap_zone" |
              "field_zone",
            sourceZoneIndex: target.zoneIndex,
            // Temporary banishment preserves the target's visibility at resolution.
            presentation: (action.returnAtEndPhase || action.returnAtBattlePhaseEnd || action.returnImmediately || action.reserveZoneUntilReturn) && "position" in target.card && target.card.position === "face_down_defense"
              ? "face_down" : action.presentation,
            banishReason: "effect_resolution",
          })),
          perspectivePlayerId,
          cause,
        );
        applyBanish(result, remainingTargets.length);
        if (action.returnImmediately) {
          const returned = returnBanishedMonsters(context, resolvedState, cause, {
            ids: new Set(remainingTargets.map(target => target.card.instanceId)),
            chooseZone: chooseReturnZone,
          });
          if (returned.options.length) return {
            status: "choice", state: returned.value, chooser: returned.options[0]!.playerId,
            options: returned.options.map(({ zoneIndex }) => [{ type: "choose_zone", zone: "monster_zone", zoneIndex }]),
          };
          resolvedState = returned.value;
          eventGroups.push(...returned.eventGroups);
        }
        if (action.source.type === "effect_source" && action.presentation === "face_up" && "activationType" in effect) {
          const original = remainingTargets[0]!.card;
          const moved = result.value[original.ownerId].banishedCards.find(c => c.card.instanceId === original.instanceId);
          if (moved) resolvedState = { ...resolvedState, selfBanishments: [...resolvedState.selfBanishments ?? [], {
            sourceObjectId: cardObjectIdOf(moved.card), effectId: effect.effectId, playerId: perspectivePlayerId,
            turnNumber: resolvedState.turnNumber,
            remainingPhases: context.ruleset.turn.phases.slice(context.ruleset.turn.phases.indexOf(resolvedState.phase) + 1),
          }] };
        }
        break;
      }
      case "apply_player_influence": {
        flushDecks();
        const recipient = action.targetPlayer.relativePlayer === "self" ? perspectivePlayerId : getOpponentPlayerId(perspectivePlayerId);
        if (!canApplySummonGrant(resolvedState, perspectivePlayerId, action)) break;
        if (action.operation.type === "prohibit_declared_name_normal_summon") {
          if (effectSource?.declaredNameId === undefined) throw Error("Missing activation name declaration");
          establishInfluence(recipient, { ...action.operation, declaredNameId: effectSource.declaredNameId },
            actionIndex, action.lifetime.type);
        } else establishInfluence(recipient, action.operation, actionIndex, action.lifetime.type);
        break;
      }
      case "summon_namesakes": {
        const step = namesakePlacements(context, resolvedState, perspectivePlayerId, action.groups,
          effectSource?.summonedMonster, selections.slice(selectionIndex), preview);
        if (step.status === "choice") return step;
        selectionIndex += step.consumed;
        if (!step.placements.length) {
          specialSummonOutcomes.push({ status: "not_applied", reason: "summon_not_allowed" });
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: "special_summon",
            reason: "no_eligible_cards" }]));
          break;
        }
        const result = summonGroup(resolvedState, perspectivePlayerId, step.placements, cause, { context });
        resolvedState = result.value;
        eventGroups.push(...result.eventGroups);
        recordDeckAccess(result);
        specialSummonOutcomes.push({ status: "applied" });
        break;
      }
      case "summon_token":
      case "summon_token_pair": {
        const count = action.actionType === "summon_token" ? 1 : 2;
        const recipient = action.actionType === "summon_token" && action.relativePlayer === "opponent"
          ? getOpponentPlayerId(perspectivePlayerId) : perspectivePlayerId;
        const resultRef = action.actionType === "summon_token" && action.atkAndDef.type === "tribute_result"
          ? action.atkAndDef : undefined;
        const released = resultRef && resolutionResults.get(resultRef.resultID);
        if (resultRef && !released?.succeeded) break;
        const slots = new Set(emptyMainMonsterIndices(resolvedState.players[recipient]));
        const reason = specialSummonsProhibited(context, resolvedState) || !getPlayerActionPermission(resolvedState, {
          performingPlayerId: perspectivePlayerId, actionType: "special_summon", fromZone: "token",
        }).allowed ? "summon_not_allowed"
          : slots.size < count ? "no_available_zone" : undefined;
        if (reason) {
          specialSummonOutcomes.push({ status: "not_applied", reason });
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: "special_summon", reason }]));
          break;
        }
        const zones: number[] = [];
        while (zones.length < count) {
          if (preview && selectionIndex === selections.length)
            return { status: "choice", options: [...slots].map(zoneIndex => [
              { type: "choose_zone" as const, zone: "monster_zone" as const, zoneIndex },
            ]) };
          const choice = selections[selectionIndex++];
          if (choice?.type !== "choose_zone" || choice.zone !== "monster_zone" || !slots.delete(choice.zoneIndex))
            throw new GameRuleError("MONSTER_ZONE_OCCUPIED", "Invalid token zone");
          zones.push(choice.zoneIndex);
        }
        let placement;
        if (action.actionType === "summon_token") {
          if (preview && selectionIndex === selections.length)
            return { status: "choice", options: (["attack", "face_up_defense"] as const).map(position =>
              [{ type: "choose_position", position }]) };
          const choice = selections[selectionIndex++];
          if (choice?.type !== "choose_position")
            throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Expected token position");
          if (!currentChain) throw Error("Missing token Chain");
          const definition = context.cardsById.get(action.definitionId);
          if (definition?.cardType !== "monster" || !definition.token) throw Error("Expected a token");
          const path = [segmentIndex, actionIndex] as const;
          if (released?.succeeded && released.statAmounts)
            placement = { position: choice.position, statModifiers: tokenStatModifiers(definition, released.statAmounts, currentChain, path) };
          else {
            if (triggeringDamage === undefined) throw Error("Missing triggering damage");
            placement = { position: choice.position, statModifiers: summonStatModifiers(definition,
              { axis: "both", operation: "set_current", amount: triggeringDamage }, currentChain, path) };
          }
        } else placement = action;
        const result = summonTokens(context, resolvedState, recipient, action.definitionId, placement, zones, cause,
          [state.completedActionCount, segmentIndex, actionIndex].join("-"));
        resolvedState = result.value;
        eventGroups.push(...result.eventGroups);
        specialSummonOutcomes.push({ status: "applied" });
        break;
      }
      case "special_summon": {
        if (action.lowerTargetLevel) {
          const { targetID, amount } = action.lowerTargetLevel;
          const original = targetsById.get(targetID)?.[0];
          const live = original && locateMonsterObject(resolvedState.players, original.card);
          const definition = live && leveledMonster(context, live.monster);
          if (!live || live.monster.position === "face_down_defense" || !definition ||
              currentLevel(live.monster, definition.level) <= amount) {
            if (action.resultID !== undefined) resolutionResults.set(action.resultID, { succeeded: false });
            specialSummonOutcomes.push({ status: "not_applied", reason: "target_missing" });
            eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: "special_summon",
              targetId: targetID, reason: "target_missing" }]));
            break;
          }
          const { playerId, zoneIndex, monster } = live;
          const { levelGain = 0, ...other } = monster;
          const players = { ...resolvedState.players };
          players[playerId] = withMonsterAt(players[playerId], zoneIndex,
            levelGain === amount ? other : { ...other, levelGain: levelGain - amount });
          resolvedState = { ...resolvedState, players };
        }
        if (action.simultaneousFromHandAndGraveyard || action.simultaneousFromHand || action.simultaneousFromDeck || action.simultaneousFromGraveyard) {
          let selected: readonly EffectCardSelectionReference[];
          if (action.source.type === "synchro_material_group") {
            const group = revivableSynchroMaterials(context, resolvedState, perspectivePlayerId, action, required, history);
            if (!group) break;
            const { selectionID } = action.source;
            const ids = group.map(target => target.card.instanceId);
            if (preview && selectionIndex === selections.length)
              return { status: "choice", state: resolvedState, options: [[], ids].map(cardInstanceIds =>
                [{ type: "choose_cards", selectionID, cardInstanceIds }]) };
            const answer = selections[selectionIndex++];
            if (answer?.type !== "choose_cards" || answer.selectionID !== selectionID || answer.zoneVersions ||
                answer.cardInstanceIds.length && (answer.cardInstanceIds.length !== ids.length ||
                  ids.some((id, i) => id !== answer.cardInstanceIds[i])))
              throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected the complete Synchro material group or no cards");
            if (!answer.cardInstanceIds.length) break;
            selected = group;
            eventGroups.push(createEventGroup(group.map(({ card, playerId, zone, zoneIndex }) => ({
              type: "card_selected", cause, selectionId: selectionID, disclosure: { type: "public" },
              card: cardEventReference(card), location: { playerId, zone, zoneIndex },
            }))));
          } else selected = action.source.type === "selection" ? cardSelectionsById.get(action.source.selectionID) ?? []
            : action.source.type === "target" ? (targetsById.get(action.source.targetID) ?? []).flatMap(target => {
                const check = getSpecialSummonEligibility(context, resolvedState, perspectivePlayerId, target, "special_summon", action);
                return check.allowed ? [check.target] : [];
              }) : [];
          const slots = emptyMainMonsterIndices(resolvedState.players[perspectivePlayerId]);
          const origin = action.simultaneousFromDeck ? "deck" : action.simultaneousFromHand ? "hand" : undefined;
          const wrongOrigin = origin && selected.some(target => target.zone !== origin);
          if (action.simultaneousFromDeck?.includeSourceFromHand) {
            const source = handEffectSource(resolvedState, perspectivePlayerId, effectSource);
            selected = source && selected.length ? [source, ...selected] : [];
          }
          if (!selected.length || slots.length < selected.length || wrongOrigin ||
              (origin || action.simultaneousFromHandAndGraveyard) && selected.some(target =>
              !getSpecialSummonEligibility(context, resolvedState, perspectivePlayerId, target, "special_summon", action).allowed)) {
            if (action.resultID) resolutionResults.set(action.resultID, { succeeded: false });
            const reason = slots.length < selected.length ? "no_available_zone" : "target_missing";
            specialSummonOutcomes.push({ status: "not_applied", reason });
            eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: "special_summon", reason }]));
            break;
          }
          const placements = [];
          const remaining = new Set(slots);
          for (const target of selected) {
            const positions = summonPositions(context, target, action.steps[1].options);
            if (preview && selectionIndex === selections.length)
              return { status: "choice", options: [...remaining].flatMap(zoneIndex => positions.map(position => [
                { type: "choose_zone" as const, zone: "monster_zone" as const, zoneIndex },
                { type: "choose_position" as const, position },
              ])) };
            const placement = mapDestination(action, perspectivePlayerId, target, selections.slice(selectionIndex, selectionIndex + 2));
            if (!positions.includes(placement.position))
              throw new GameRuleError("INVALID_EFFECT_SELECTION", "Invalid batch position");
            if (!remaining.delete(placement.zoneIndex)) throw new GameRuleError("MONSTER_ZONE_OCCUPIED", "Invalid batch landing");
            placements.push(placement);
            selectionIndex += 2;
          }
          const result = summonGroup(resolvedState, perspectivePlayerId, placements, cause,
            { context, action, batch: [state.completedActionCount, segmentIndex, actionIndex].join("-") });
          resolvedState = result.value;
          eventGroups.push(...result.eventGroups);
          if (action.resultID) resolutionResults.set(action.resultID, { succeeded: true });
          const xyzSelectionID = action.simultaneousFromHandAndGraveyard?.xyzSelectionID;
          if (xyzSelectionID !== undefined && batchSurvivesPresence(context, resolvedState, result.eventGroups)) {
            const xyz = fixedXyz(context, resolvedState, perspectivePlayerId, placements.map(p => p.zoneIndex),
              xyzSelectionID, selections.slice(selectionIndex), !!preview);
            if (xyz.status === "choice") return xyz;
            selectionIndex += 3;
            resolvedState = xyz.value;
            eventGroups.push(...xyz.eventGroups);
          }
          if (action.simultaneousFromDeck) recordDeckAccess(result);
          specialSummonOutcomes.push({ status: "applied" });
          break;
        }
        // Match the post-destruction object, even if other cards have shifted the Graveyard index.
        const destroyed = action.source.type === "triggering_destroyed_monster" ? effectSource?.destroyedMonster : undefined;
        const graveyard = resolvedState.players[perspectivePlayerId].graveyard;
        const index = destroyed ? graveyard.findIndex(card => isSameCardObject(card, destroyed.card)) : -1;
        const referenced = action.source.type === "triggering_destroyed_monster"
          ? index < 0 ? undefined : { card: graveyard[index]!, zone: "graveyard" as const,
              playerId: perspectivePlayerId, zoneIndex: index }
          : action.source.type === "target" ? targetsById.get(action.source.targetID)?.[0]
          : action.source.type === "selection" ? cardSelectionsById.get(action.source.selectionID)?.[0] : effectSource;
        if (action.source.type === "target" && referenced === undefined) {
          const targetId = action.source.targetID;
          const declared = effect.activation.find(a => a.selection.target.targetID === targetId)?.selection.target;
          if (!declared || !isMandatoryMovementTarget(effect, declared))
            throw new GameRuleError("INVALID_EFFECT_TARGET", `No resolved target exists for target ID ${targetId}`);
        }
        const eligibility = referenced === undefined ? undefined : getSpecialSummonEligibility(
          context, resolvedState, perspectivePlayerId, referenced, action.summonMethod ?? "special_summon",
          { ...action, effectSourceId: effectSource?.card.definitionId });
        const missing = referenced === undefined || (eligibility?.allowed === false && eligibility.reason === "source_missing");
        const full = eligibility?.allowed === false && eligibility.reason === "no_available_zone" ||
          missing && emptyMainMonsterIndices(resolvedState.players[perspectivePlayerId]).length === 0;
        // A missing selected card with a full field still reports the field shortfall.
        const positionBlocked = destroyed && !action.steps[1].options.some(p => p === destroyed.position);
        const reason = missing && action.source.type !== "selection"
          ? action.source.type === "effect_source" ? "source_missing" : "target_missing"
          : full ? "no_available_zone"
          : missing ? "target_missing"
          : positionBlocked || eligibility?.allowed === false ? "summon_not_allowed" : undefined;
        if (reason !== undefined) {
          if (action.resultID !== undefined) resolutionResults.set(action.resultID, { succeeded: false });
          specialSummonOutcomes.push({ status: "not_applied", reason });
          eventGroups.push(createEventGroup([{
            type: "effect_not_applied", cause, actionType: "special_summon",
            ...(action.source.type === "target" ? { targetId: action.source.targetID }
              : action.source.type === "selection" ? { targetId: action.source.selectionID } : {}),
            reason,
          }]));
          break;
        }
        if (preview && selectionIndex === selections.length && eligibility?.allowed) {
          // Eligibility was checked in this prefix's actual state. A final summon
          // binds only its destination and position. Unlike material procedures,
          // no release can change the board between this check and the summon.
          const terminal = segmentIndex + 1 === effect.resolution.length && actionIndex + 1 === segment.actions.length &&
            mainMonsterSlotCount(resolvedState.players[perspectivePlayerId]) === context.ruleset.zones.monster.slots &&
            (!action.statChange || !!currentChain) &&
            (action.source.type !== "target" || targetsById.get(action.source.targetID)?.length === 1) &&
            (action.source.type !== "selection" || cardSelectionsById.get(action.source.selectionID)?.length === 1);
          const positions = summonPositions(context, eligibility.target,
            destroyed ? [destroyed.position] : action.steps[1].options);
          return { status: "choice", terminal, options: eligibility.zoneIndices.flatMap(zoneIndex =>
            positions.map(position => [
              { type: "choose_zone" as const, zone: "monster_zone" as const, zoneIndex },
              { type: "choose_position" as const, position },
            ])) };
        }
        const actionSelections = selections.slice(selectionIndex, selectionIndex + 2);
        const parameters = destroyed
          ? mapDestination({ ...action, steps: [action.steps[0],
              { ...action.steps[1], options: [destroyed.position] }, action.steps[2]] },
              perspectivePlayerId, referenced!, actionSelections)
          : action.source.type === "target"
          ? mapSpecialSummonInput(action, perspectivePlayerId, targetsById, actionSelections)
          : action.source.type === "selection" ? mapSelectedCardSpecialSummonInput(
              action,
              perspectivePlayerId,
              cardSelectionsById,
              actionSelections,
            ) : mapEffectSourceSpecialSummonInput(
              action, perspectivePlayerId, effectSource!, actionSelections,
            );
        selectionIndex += actionSelections.length;
        let levelGain: number | undefined;
        let statChange = action.statChange;
        if (action.gainLevelFromCostID !== undefined || statChange?.operation === "add") {
          if (statChange?.operation === "add") {
            const { costID, attribute } = statChange.ifReturnedCost;
            const returned = payments?.find(p => p.costID === costID);
            const definition = returned && context.cardsById.get(returned.card.definitionId);
            if (definition?.cardType !== "monster" || definition.attribute !== attribute) statChange = undefined;
          }
          const paid = payments?.find(p => p.costID === action.gainLevelFromCostID);
          if (paid && leveledMonster(context, parameters.target.card))
            levelGain = leveledMonster(context, paid.card)?.level;
        }
        if (action.statChange && !currentChain) throw Error("Summon setting needs its Chain");
        const result = specialSummonWithMovementEvent(
          context,
          resolvedState,
          { ...parameters, levelGain, asGeminiSummoned: action.asGeminiSummoned,
            negateEffects: action.negateEffects, banishOnLeave: action.banishOnLeave, cannotAttack: action.cannotAttack, destroyAtEndPhase: action.destroyAtEndPhase,
            ...(statChange && { summonStats: { change: statChange, activation: currentChain!,
              actionPath: [segmentIndex, actionIndex] as const } }) },
          cause,
          "effect_resolution",
        );
        resolvedState = result.value;
        eventGroups.push(...result.eventGroups);
        recordDeckAccess(result);
        specialSummonOutcomes.push({ status: "applied" });
        if (action.resultID !== undefined || action.linkDestruction) {
          const fact = recordSummonedMonster(result.eventGroups, action.linkDestruction);
          if (action.resultID !== undefined) resolutionResults.set(action.resultID, { succeeded: true, summonedMonster: fact.card });
        }
        break;
      }
      case "remove_source_counters":
      case "remove_all_counters": {
        const result = removeCounters(resolvedState, cause, action);
        if (action.actionType === "remove_source_counters" && action.resultID) {
          const fact = result.eventGroups[0]?.events[0];
          resolutionResults.set(action.resultID, fact?.type === "counters_removed"
            ? { succeeded: true, removedCounters: fact.amount } : { succeeded: false });
        }
        resolvedState = result.value;
        eventGroups.push(...result.eventGroups);
        break;
      }
      case "place_counter": {
        const destruction = typeof action.amount === "number" ? undefined : resolutionResults.get(action.amount.resultID);
        const result = placeCounter(context, resolvedState, perspectivePlayerId, effect.activation, targetsById, action, cause,
          required?.succeeded ? required.summonedMonster : undefined, destruction?.succeeded ? destruction.destroyedCount : undefined,
          triggeringBattleOpponent?.card);
        resolvedState = result.value;
        eventGroups.push(...result.eventGroups);
        break;
      }
      case "redirect_battle_opponent_to_deck": {
        const battle = resolvedState.battleContinuation;
        if (battle?.timing !== "after_calculation" || battle.calculation.status !== "calculated" ||
            battle.target.type !== "monster" || !effectSource) break;
        const opponent = isSameCardObject(battle.attacker, effectSource.card) ? battle.target.card
          : isSameCardObject(battle.target.card, effectSource.card) ? battle.attacker : undefined;
        if (opponent && battle.calculation.pendingDestruction.some(entry => isSameCardObject(entry.card, opponent)) &&
            !battle.returnToDeck?.some(card => isSameCardObject(card, opponent))) {
          resolvedState = { ...resolvedState, battleContinuation: { ...battle, returnToDeck: [...(battle.returnToDeck ?? []), opponent] } };
        }
        break;
      }
      case "grant_follow_up_attack": {
        const battle = resolvedState.battleContinuation;
        if (battle?.timing === "end" && effectSource && isSameCardObject(battle.attacker, effectSource.card) &&
            locateFieldSource(resolvedState, battle.attacker)) {
          resolvedState = { ...resolvedState, followUpAttacker: battle.attacker };
        }
        break;
      }
      case "protect_battle_pair": {
        const battle = resolvedState.battleContinuation;
        const pair = effectSource?.battlePair;
        if (battle?.target.type !== "monster" || battle.calculation.status !== "not_calculated" ||
            !pair || !isSameCardObject(pair[0]!.card, battle.attacker) ||
            !isSameCardObject(pair[1]!.card, battle.target.card)) break;
        const players = new Set(battle.protectedBattlePlayers);
        if (action.preventDamageTo)
          players.add(action.preventDamageTo === "self" ? perspectivePlayerId : perspectivePlayerId === 0 ? 1 : 0);
        resolvedState = { ...resolvedState, battleContinuation: { ...battle, protectedBattlePlayers: [...players] } };
        break;
      }
      case "compare_original_stats": {
        const battle = resolvedState.battleContinuation;
        if (battle?.target.type === "monster" && battle.calculation.status === "not_calculated")
          resolvedState = { ...resolvedState, battleContinuation: { ...battle, comparison: "original" } };
        break;
      }
      case "exchange_control": {
        const swap = exchangeControl(context, resolvedState, perspectivePlayerId, cause, selections.slice(selectionIndex), preview);
        if (swap.status === "choice") return swap;
        selectionIndex += swap.consumed;
        resolvedState = { ...resolvedState, players: swap.players };
        eventGroups.push(swap.group);
        break;
      }
      case "place_face_up_from_deck":
      case "set_from_deck":
      case "set_spell_trap": {
        const playerId = perspectivePlayerId;
        const player = resolvedState.players[playerId];
        const destinationId = action.actionType === "set_spell_trap" && action.destinationPlayer === "opponent"
          ? getOpponentPlayerId(playerId) : playerId;
        const zones = resolvedState.players[destinationId].spellTrapZone.flatMap((card, index) => card === null ? [index] : []);
        let picked: { id: string; field: boolean };
        if (action.actionType !== "set_spell_trap") {
          const chosen = cardSelectionsById.get(action.source.selectionID)?.[0];
          if (!chosen || !zones.length || !locateCardObject(resolvedState.players, {
            objectId: cardObjectIdOf(chosen.card), playerId, zone: "deck", zoneIndex: chosen.zoneIndex,
          })) break;
          picked = { id: chosen.card.instanceId, field: false };
        } else {
          const { selectionID } = action.optional;
          const candidates = player.hand.flatMap(card => {
            if (entryProhibited(context, resolvedState, card.definitionId)) return [];
            const definition = context.cardsById.get(card.definitionId);
            if (definition?.cardType !== "spell" && definition?.cardType !== "trap") return [];
            const field = definition.cardType === "spell" && definition.spellType === "field";
            return field || zones.length ? [{ id: card.instanceId, field }] : [];
          });
          if (!candidates.length) break;
          if (preview && selectionIndex === selections.length) return { status: "choice", state: resolvedState,
            options: [[], ...candidates.map(c => [c.id])].map(cardInstanceIds =>
              [{ type: "choose_cards", selectionID, cardInstanceIds }]) };
          const answer = selections[selectionIndex++];
          if (answer?.type !== "choose_cards" || answer.selectionID !== selectionID || answer.zoneVersions ||
              answer.cardInstanceIds.length > 1)
            throw new GameRuleError("INVALID_EFFECT_SELECTION", "Choose at most one Spell/Trap to Set");
          if (!answer.cardInstanceIds.length) break;
          const match = candidates.find(c => c.id === answer.cardInstanceIds[0]);
          if (!match) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected a Settable card in hand");
          picked = match;
        }
        const input = { playerId, cardInstanceId: picked.id };
        if (picked.field) {
          const set = setFieldFromHand(context, resolvedState, input, cause, "effect_resolution", destinationId);
          resolvedState = set.value;
          eventGroups.push(...set.timingPoints.flatMap(point => point.eventGroups));
        } else {
          if (preview && selectionIndex === selections.length) return { status: "choice",
            options: zones.map(zoneIndex => [{ type: "choose_zone", zone: "spell_trap_zone", zoneIndex }]) };
          const zone = selections[selectionIndex++];
          if (zone?.type !== "choose_zone" || zone.zone !== "spell_trap_zone")
            throw new GameRuleError("INVALID_EFFECT_SELECTION", "Choose a Spell/Trap Zone");
          const placement = placeSpellTrapFromZone(context, resolvedState, { ...input, zoneIndex: zone.zoneIndex },
            cause, "effect_resolution", destinationId, action.actionType === "set_spell_trap" ? "hand" : "deck",
            action.actionType === "place_face_up_from_deck" ? "face_up" : "face_down");
          if (action.actionType !== "set_spell_trap")
            deckAccesses.record({ accesses: [{ mode: "randomized", playerId }] });
          resolvedState = placement.value;
          eventGroups.push(...placement.eventGroups);
        }
        break;
      }
      case "equip_self_to_target":
      case "equip_to_self": {
        const targetId = action.source.targetID;
        const result = equipMonster(resolvedState, action, perspectivePlayerId, effectSource?.card,
          "effectId" in effect ? effect.effectId : undefined, targetsById.get(targetId)?.[0], cause, [segmentIndex, actionIndex]);
        resolvedState = result.value;
        eventGroups.push(...result.eventGroups);
        break;
      }
      case "gain_control": {
        const targetId = action.source.type === "target" ? action.source.targetID : undefined;
        const target = action.source.type === "target" ? targetsById.get(action.source.targetID)?.[0]
          : cardSelectionsById.get(action.source.selectionID)?.[0];
        const found = target && locateMonsterObject(resolvedState.players, target.card);
        if (action.optional && found?.playerId === perspectivePlayerId) break;
        if (!found || found.playerId === perspectivePlayerId || blocksSpellTrapResolution(context, found.monster, cause) ||
            (action.requiredTargetPosition === "face_up" && found.monster.position === "face_down_defense")) {
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: "gain_control", targetId,
            reason: !found || found.playerId === perspectivePlayerId ? "target_missing" : "no_eligible_cards" }]));
          break;
        }
        const zones = emptyMainMonsterIndices(resolvedState.players[perspectivePlayerId]);
        if (action.optional) {
          const { selectionID, minimumGraveyardSpells } = action.optional;
          if (!zones.length || (minimumGraveyardSpells &&
              graveyardSpellCount(context, resolvedState.players[perspectivePlayerId]) < minimumGraveyardSpells)) break;
          // Choose zero or one of the original targets. This never retargets the effect.
          const id = found.monster.instanceId;
          if (preview && selectionIndex === selections.length) return { status: "choice", state: resolvedState,
            options: [[], [id]].map(cardInstanceIds => [{ type: "choose_cards", selectionID, cardInstanceIds }]) };
          const answer = selections[selectionIndex++];
          if (answer?.type !== "choose_cards" || answer.selectionID !== selectionID || answer.zoneVersions ||
              answer.cardInstanceIds.length > 1 || (answer.cardInstanceIds.length && answer.cardInstanceIds[0] !== id))
            throw new GameRuleError("INVALID_EFFECT_SELECTION", "Choose whether to take control of the original target");
          if (!answer.cardInstanceIds.length) break;
        }
        if (!zones.length) {
          const destroyed = destroyForMissingControlZone(context, resolvedState, found.playerId, found.zoneIndex);
          resolvedState = { ...resolvedState, players: destroyed.value };
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: "gain_control", targetId,
            reason: "no_available_zone" }]), ...destroyed.eventGroups);
          break;
        }
        if (preview && selectionIndex === selections.length)
          return { status: "choice", options: zones.map(zoneIndex => [{ type: "choose_zone", zone: "monster_zone", zoneIndex }]) };
        const choice = selections[selectionIndex++];
        if (!effectSource || choice?.type !== "choose_zone" || choice.zone !== "monster_zone" || !zones.includes(choice.zoneIndex))
          throw new GameRuleError("INVALID_EFFECT_SELECTION", "Choose an empty main zone for control transfer");
        const gained = gainControl(context, resolvedState, perspectivePlayerId, found.zoneIndex, choice.zoneIndex,
          cause, action.lifetime.type === "permanent" ? "permanent" : {
            source: cardObjectIdOf(effectSource.card), lifetime: action.lifetime,
            ...(action.restrictions && { restrictions: action.restrictions }),
            returnTo: found.playerId, turnNumber: resolvedState.turnNumber });
        resolvedState = gained.value;
        eventGroups.push(...gained.eventGroups);
        break;
      }
      case "set_self_declared_attribute": {
        if (!effectSource?.declaredAttribute) throw Error("Missing activation attribute declaration");
        const found = locateMonsterObject(resolvedState.players, effectSource.card);
        if (!found || found.monster.position === "face_down_defense") {
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: action.actionType,
            reason: found ? "no_eligible_cards" : "source_missing" }]));
          break;
        }
        const { playerId, zoneIndex, monster } = found;
        const attribute = effectSource.declaredAttribute;
        const players = { ...resolvedState.players };
        players[playerId] = withMonsterAt(players[playerId], zoneIndex, { ...monster, turnAttribute: attribute });
        resolvedState = { ...resolvedState, players };
        eventGroups.push(createEventGroup([{ type: "monster_attribute_override", cause,
          card: cardEventReference(monster), attribute, change: "applied" }]));
        break;
      }
      case "raise_level":
      case "lower_level":
      case "set_self_level_from_grave_target":
      case "set_level_from_die": {
        const targetId = action.source.type === "target" ? action.source.targetID : undefined;
        const target = action.source.type === "target" ? targetsById.get(action.source.targetID)?.[0]
          : cardSelectionsById.get(action.source.selectionID)?.[0];
        let level: number | undefined;
        let recipient;
        if (action.actionType === "lower_level" || action.actionType === "raise_level") {
          if (!target) break;
          recipient = target;
        } else if (action.actionType === "set_level_from_die") {
          if (!required?.succeeded || !required.dieFace) throw Error("Missing die face");
          level = required.dieFace;
          recipient = target;
        } else {
          const live = target?.zone === "graveyard" && locateCardObject(resolvedState.players, {
            objectId: cardObjectIdOf(target.card), playerId: target.playerId,
            zone: target.zone, zoneIndex: target.zoneIndex,
          });
          const copied = live && leveledMonster(context, live.card);
          if (!copied) {
            eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: action.actionType,
              targetId, reason: live ? "no_eligible_cards" : "target_missing" }]));
            break;
          }
          level = copied.level;
          recipient = effectSource;
        }
        const found = recipient && locateMonsterObject(resolvedState.players, recipient.card);
        const definition = found && leveledMonster(context, found.monster);
        if (!found || !definition || found.monster.position === "face_down_defense" ||
            (action.actionType === "raise_level" && blocksResolution(context, found.monster, cause)) ||
            (action.actionType === "lower_level" && (currentLevel(found.monster, definition.level) <= action.amount ||
              blocksOtherEffect(found.monster, cause) || blocksDeclaredImmunity(context, found.monster, cause)))) {
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: action.actionType,
            targetId, reason: found || action.actionType === "lower_level" ? "no_eligible_cards" :
              (action.actionType === "set_level_from_die" || action.actionType === "raise_level") ? "target_missing" : "source_missing" }]));
          break;
        }
        const { playerId, zoneIndex, monster } = found;
        const delta = action.actionType === "raise_level" ? action.amount :
          action.actionType === "lower_level" ? -action.amount : level! - currentLevel(monster, definition.level);
        if (!delta) break;
        const { levelGain = 0, turnLevelGain = 0, ...rest } = monster;
        const temporary = turnLevelGain + (action.lifetime.type === "until_turn_end" ? delta : 0);
        const players = { ...resolvedState.players };
        players[playerId] = withMonsterAt(players[playerId], zoneIndex, { ...rest,
          ...(levelGain + delta && { levelGain: levelGain + delta }),
          ...(temporary && { turnLevelGain: temporary }) });
        resolvedState = { ...resolvedState, players };
        eventGroups.push(createEventGroup([{ type: "monster_level_changed", cause, card: cardEventReference(monster), delta }]));
        break;
      }
      case "grant_destruction_protection":
      case "grant_other_effect_immunity":
      case "grant_spell_trap_immunity":
      case "grant_banish_on_leave":
      case "grant_double_attack": {
        const targetId = action.source.targetID;
        const target = targetsById.get(targetId)?.[0];
        if (action.actionType === "grant_banish_on_leave" && action.duration === "this_turn" &&
            (target?.zone === "spell_trap_zone" || target?.zone === "field_zone")) {
          const { playerId, zone, zoneIndex } = target;
          const player = resolvedState.players[playerId];
          const live = locateCardObject(resolvedState.players, { objectId: cardObjectIdOf(target.card), playerId, zone, zoneIndex });
          const card = live && (zone === "field_zone" ? player.fieldZone : player.spellTrapZone[live.zoneIndex]);
          if (!live || !card || card.presentation === "face_down") {
            eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: action.actionType,
              targetId, reason: live ? "no_eligible_cards" : "target_missing" }]));
            break;
          }
          if (!("source" in cause) || cause.source !== "effect_resolution") throw Error("Missing grant source");
          const granted = { ...card, banishOnLeave: card.banishOnLeave ?? action.duration };
          const updated = zone === "field_zone" ? { ...player, fieldZone: granted }
            : { ...player, spellTrapZone: player.spellTrapZone.map((c, i) => i === live.zoneIndex ? granted : c) };
          resolvedState = { ...resolvedState, players: { ...resolvedState.players, [playerId]: updated } };
          eventGroups.push(createEventGroup([{ type: "banish_on_leave_granted", cause, card: cardEventReference(card),
            turnNumber: resolvedState.turnNumber, change: "applied" }]));
          break;
        }
        const found = target && locateMonsterObject(resolvedState.players, target.card);
        if (!found || found.monster.position === "face_down_defense" ||
            (action.actionType === "grant_double_attack"
              ? blocksOtherEffect(found.monster, cause) || blocksDeclaredImmunity(context, found.monster, cause)
              : blocksResolution(context, found.monster, cause))) {
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: action.actionType,
            targetId, reason: found ? "no_eligible_cards" : "target_missing" }]));
          break;
        }
        const { playerId, zoneIndex, monster } = found;
        const players = { ...resolvedState.players };
        if (!("source" in cause) || cause.source !== "effect_resolution") throw Error("Missing grant source");
        const grant = action.actionType === "grant_banish_on_leave"
          ? { type: "banish_on_leave_granted", monster: { ...monster, banishOnLeave: monster.banishOnLeave === true ? true : action.duration ?? true } } as const
          : action.actionType === "grant_other_effect_immunity"
          ? { type: "other_effect_immunity", monster: { ...monster, otherEffectImmunity: true } } as const
          : action.actionType === "grant_destruction_protection"
          ? { type: "destruction_protection", monster: { ...monster, destructionProtectionThisTurn: true } } as const
          : action.actionType === "grant_spell_trap_immunity"
            ? { type: "spell_trap_immunity", monster: { ...monster, spellTrapImmunity: cardObjectIdOf(cause.sourceCard) } } as const
            : { type: "double_attack_permission", monster: { ...monster, doubleAttackThisTurn: true } } as const;
        players[playerId] = withMonsterAt(players[playerId], zoneIndex, grant.monster);
        resolvedState = { ...resolvedState, players };
        eventGroups.push(createEventGroup([{ type: grant.type, cause, card: cardEventReference(monster),
          turnNumber: resolvedState.turnNumber, change: "applied" }]));
        break;
      }
      case "set_attack_limit_from_revealed_tuners": {
        if (!("source" in cause) || cause.source !== "effect_resolution") throw Error("Missing attack limit source");
        flushDecks();
        const cards = resolvedState.players[perspectivePlayerId].deck.slice(0, action.count);
        if (!cards.length) break;
        eventGroups.push(createEventGroup([{ type: "cards_revealed", cause, playerId: perspectivePlayerId,
          zone: "deck", cards: cards.map(cardEventReference) }]));
        deckAccesses.record({ accesses: [{ mode: "randomized", playerId: perspectivePlayerId }] });
        // Returning the revealed cards is independent of the source remaining face up.
        const found = locateMonsterObject(resolvedState.players, cause.sourceCard);
        if (!found || found.monster.position === "face_down_defense") break;
        const limit = cards.filter(card => {
          const definition = context.cardsById.get(card.definitionId);
          return definition?.cardType === "monster" && definition.monsterTraits.includes("tuner");
        }).length;
        const { playerId, zoneIndex, monster } = found;
        const players = { ...resolvedState.players };
        players[playerId] = withMonsterAt(players[playerId], zoneIndex, { ...monster, attackLimitThisTurn: limit });
        resolvedState = { ...resolvedState, players };
        eventGroups.push(createEventGroup([{ type: "attack_limit", cause, card: cardEventReference(monster),
          turnNumber: resolvedState.turnNumber, change: "applied", limit }]));
        break;
      }
      case "grant_attacking_atk": {
        if (!("source" in cause) || cause.source !== "effect_resolution") throw Error("Missing attack effect source");
        const found = locateMonsterObject(resolvedState.players, cause.sourceCard);
        if (!found || found.monster.position !== "attack") {
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: action.actionType,
            reason: found ? "no_eligible_cards" : "source_missing" }]));
          break;
        }
        const { playerId, zoneIndex, monster } = found;
        const prior = monster.attackingAtkThisTurn;
        const delta = { attacker: (prior?.attacker ?? 0) + action.delta.attacker, target: (prior?.target ?? 0) + action.delta.target };
        const players = { ...resolvedState.players };
        players[playerId] = withMonsterAt(players[playerId], zoneIndex, { ...monster, attackingAtkThisTurn: delta });
        resolvedState = { ...resolvedState, players };
        eventGroups.push(createEventGroup([{ type: "attacking_atk", cause, card: cardEventReference(monster),
          turnNumber: resolvedState.turnNumber, change: "applied", delta }]));
        break;
      }
      case "grant_direct_attack": {
        if (!("source" in cause) || cause.source !== "effect_resolution") throw Error("Missing direct attack source");
        const found = locateMonsterObject(resolvedState.players, cause.sourceCard);
        if (!found || found.monster.position === "face_down_defense") {
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: action.actionType,
            reason: found ? "no_eligible_cards" : "source_missing" }]));
          break;
        }
        const { playerId, zoneIndex, monster } = found;
        const players = { ...resolvedState.players };
        players[playerId] = withMonsterAt(players[playerId], zoneIndex, { ...monster, directAttackThisTurn: true });
        resolvedState = { ...resolvedState, players };
        eventGroups.push(createEventGroup([{ type: "direct_attack_permission", cause, card: cardEventReference(monster),
          turnNumber: resolvedState.turnNumber, change: "applied" }]));
        break;
      }
      case "negate_trap_monster_effects": {
        const target = targetsById.get(action.source.targetID)?.[0];
        const found = target && locateMonsterObject(resolvedState.players, target.card);
        if (!found || found.playerId !== target.playerId || found.monster.position === "face_down_defense" ||
            !retainsTrapType(context.cardsById.get(found.monster.definitionId)) ||
            blocksOtherEffect(found.monster, cause) || blocksDeclaredImmunity(context, found.monster, cause)) break;
        const { playerId, monster } = found;
        const zoneIndex = resolvedState.players[playerId].spellTrapZone.indexOf(null);
        if (zoneIndex < 0) break;
        const { players, movement, cleanups } = moveCardObject(resolvedState.players, {
          objectId: cardObjectIdOf(monster), playerId, zone: "monster_zone", zoneIndex: found.zoneIndex,
        }, { playerId, zone: "spell_trap_zone", zoneIndex, presentation: "face_up" });
        resolvedState = { ...resolvedState, players };
        eventGroups.push(createEventGroup([cardMovedEvent({ movement, cause, method: "move",
          movementCause: "effect_resolution", disclosure: { type: "public" } }), ...xyzCleanupEvents(cleanups)]));
        break;
      }
      case "negate_column_spell_trap_effects": {
        if (effectSource?.zone !== "spell_trap_zone" || !("effectId" in effect) ||
            action.requireSetActivation && !(continuation?.effectType === "trap" && continuation.activatedFromSet)) break;
        const { playerId, zoneIndex, card } = effectSource;
        const player = resolvedState.players[playerId];
        const live = player.spellTrapZone[zoneIndex];
        if (!live || !isSameCardObject(live, card)) break;
        const updated = { ...player, columnNegationsThisTurn: [...player.columnNegationsThisTurn ?? [], {
          sourceObjectId: cardObjectIdOf(card),
          source: { definitionId: card.definitionId, effectId: effect.effectId, playerId, zoneIndex, zone: effectSource.zone },
        }] };
        resolvedState = { ...resolvedState, players: { ...resolvedState.players, [playerId]: updated } };
        break;
      }
      case "banish_declared_name_and_negate": {
        if (effectSource?.declaredNameId === undefined || !("effectId" in effect) ||
            !(effectSource.zone === "spell_trap_zone" || effectSource.zone === "field_zone"))
          throw Error("Missing Spell name declaration");
        const deck = resolvedState.players[perspectivePlayerId].deck;
        const sourceZoneIndex = declaredDeckIndex(context, deck, effectSource.declaredNameId);
        const card = deck[sourceZoneIndex];
        if (!card) {
          banishOutcomes.push({ status: "not_applied", reason: "no_eligible_cards" });
          break;
        }
        const result = banishCards(resolvedState.players, [{ card, sourceZoneIndex, sourceZone: "deck",
          sourcePlayerId: perspectivePlayerId, presentation: "face_up", banishReason: "effect_resolution" }],
          perspectivePlayerId, cause);
        recordDeckAccess(result);
        eventGroups.push(...result.eventGroups);
        resolvedState = { ...resolvedState, players: result.value };
        const moved = result.eventGroups.flatMap(group => group.events.flatMap(e =>
          e.type === "card_moved" && e.toObject.zone === "banished" ? [e.card] : []))[0];
        if (!moved) break;
        banishOutcomes.push({ status: "applied", count: 1 });
        const player = resolvedState.players[perspectivePlayerId];
        const updated = { ...player, originalNameNegationsThisTurn: [...player.originalNameNegationsThisTurn ?? [], {
          banishedDefinitionId: moved.definitionId,
          source: { definitionId: effectSource.card.definitionId, effectId: effect.effectId,
            playerId: effectSource.playerId, zone: effectSource.zone, zoneIndex: effectSource.zoneIndex },
        }] };
        resolvedState = { ...resolvedState, players: { ...resolvedState.players, [perspectivePlayerId]: updated } };
        break;
      }
      case "negate_other_field_activated_trap_effects": {
        if (!effectSource || !("effectId" in effect) || !(effectSource.zone === "spell_trap_zone" || effectSource.zone === "field_zone" ||
            effectSource.zone === "monster_zone")) throw Error("Missing field negation source");
        // Keep the activation object and slot even when the source has already left.
        resolvedState = { ...resolvedState, trapNegationsThisTurn: [...resolvedState.trapNegationsThisTurn ?? [], {
          sourceObjectId: cardObjectIdOf(effectSource.card),
          source: { definitionId: effectSource.card.definitionId, effectId: effect.effectId,
            playerId: effectSource.playerId, zone: effectSource.zone, zoneIndex: effectSource.zoneIndex },
        }] };
        break;
      }
      case "negate_targeting_monster_effects": {
        if (!("source" in cause) || cause.source !== "effect_resolution") throw Error("Missing negation source");
        const target = targetsById.get(action.source.targetID)?.[0];
        if (!target || !(target.zone === "monster_zone" || target.zone === "spell_trap_zone" || target.zone === "field_zone") ||
            !locateCardObject(resolvedState.players, { objectId: cardObjectIdOf(target.card),
              playerId: target.playerId, zone: target.zone, zoneIndex: target.zoneIndex })) {
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: action.actionType,
            targetId: action.source.targetID, reason: "target_missing" }]));
          break;
        }
        resolvedState = { ...resolvedState, targetingNegations: [...resolvedState.targetingNegations ?? [], {
          target: cardObjectIdOf(target.card), source: { viaTargeting: true, definitionId: cause.sourceCard.definitionId,
            activationEvent: cause.activationEvent, lifetime: action.lifetime.type, turnNumber: resolvedState.turnNumber },
        }] };
        break;
      }
      case "negate_card_effects":
      case "negate_monster_effects": {
        if (!("source" in cause) || cause.source !== "effect_resolution") throw Error("Missing negation source");
        const targetId = action.source.type === "target" ? action.source.targetID : undefined;
        const targets = action.source.type === "target" ? [targetsById.get(action.source.targetID)?.[0]]
          : cardSelectionsById.get(action.source.selectionID) ?? [];
        let applied = false;
        for (const target of targets) {
          if (action.actionType === "negate_card_effects" &&
              (target?.zone === "spell_trap_zone" || target?.zone === "field_zone")) {
            const { playerId, zone, zoneIndex } = target;
            const player = resolvedState.players[playerId];
            const live = locateCardObject(resolvedState.players, { objectId: cardObjectIdOf(target.card), playerId, zone, zoneIndex });
            const card = live && (zone === "field_zone" ? player.fieldZone : player.spellTrapZone[live.zoneIndex]);
            if (!live || !card || card.presentation === "face_down" || card.targetNegation ||
                protectsCard(context.cardsById.get(card.definitionId))) {
              eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: action.actionType,
                targetId, reason: live ? "no_eligible_cards" : "target_missing" }]));
              continue;
            }
            const negation = { definitionId: cause.sourceCard.definitionId, activationEvent: cause.activationEvent,
              lifetime: action.lifetime.type, turnNumber: resolvedState.turnNumber };
            const affected = { ...card, targetNegation: negation };
            const updated = zone === "field_zone" ? { ...player, fieldZone: affected }
              : { ...player, spellTrapZone: player.spellTrapZone.map((c, i) => i === live.zoneIndex ? affected : c) };
            resolvedState = { ...resolvedState, players: { ...resolvedState.players, [playerId]: updated } };
            applied = true;
            eventGroups.push(createEventGroup([{ type: "spell_trap_negation", cause, card: cardEventReference(card),
              negation, change: "applied" }]));
            continue;
          }
          const link = action.lifetime.type === "while_targeted" ? action.lifetime : undefined;
          // Continuous negation comes from the established link, outside the activating effect's impact.
          const { opponentMonsterTargeting: _targeting, ...continuousContext } = context;
          const found = target && locateMonsterObject(resolvedState.players, target.card);
          const prior = found?.monster.targetNegation;
          const overlap = action.actionType === "negate_monster_effects" &&
            action.lifetime.type === "until_turn_end" && action.lifetime.canOverlapLinkedNegation &&
            prior?.lifetime === "while_targeted" && !prior.turnNegation;
          if (!found || found.playerId !== target.playerId || found.monster.position === "face_down_defense" || (prior && !overlap) ||
              blocksOtherEffect(found.monster, cause) || blocksDeclaredImmunity(link ? continuousContext : context, found.monster, cause)) {
            eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause, actionType: action.actionType,
              targetId, reason: !found || found.playerId !== target.playerId ? "target_missing" : "no_eligible_cards" }]));
            continue;
          }
          const { playerId, zoneIndex, monster } = found;
          if (link) {
            if (effectSource?.zone !== "spell_trap_zone") throw Error("Missing persistent negation source");
            resolvedState = { ...resolvedState, destructionLinks: [...resolvedState.destructionLinks ?? [], {
              source: cardObjectIdOf(effectSource.card), monster: cardObjectIdOf(monster),
              direct: link.destroySourceWhenDestroyed ? { destroySourceWhenDestroyed: true } : {},
            }] };
          }
          const negation = { definitionId: cause.sourceCard.definitionId, activationEvent: cause.activationEvent,
            ...(link?.cannotAttack && { cannotAttack: true as const }),
            lifetime: action.lifetime.type, turnNumber: resolvedState.turnNumber };
          const players = { ...resolvedState.players };
          const targetNegation = overlap
            ? { ...prior, turnNegation: { ...negation, lifetime: "until_turn_end" as const } } : negation;
          players[playerId] = withMonsterAt(players[playerId], zoneIndex, { ...withoutNegatedStats(monster), targetNegation });
          resolvedState = { ...resolvedState, players };
          applied = true;
          eventGroups.push(createEventGroup([{ type: "monster_negation", cause, card: cardEventReference(monster),
            negation, ...(prior && { otherNegation: prior }), change: "applied" }]));
        }
        if (action.resultID) resolutionResults.set(action.resultID, { succeeded: applied });
        break;
      }
      case "modify_monster_stat": {
        if (!currentChain || !("source" in cause) || cause.source !== "effect_resolution")
          throw new Error("Monster stat change requires its exact resolution Chain");
        const result = modifyMonsterStat(context, resolvedState, action, targetsById, cause,
          effect.resolution, currentChain, [segmentIndex, actionIndex],
          action.source.type === "declared_attack_target" ? triggeringBattleOpponent?.card : effectSource?.battleMonster,
          required?.succeeded ? required.statAmounts : undefined, summons, payments, effectSource?.battlePair, cardSelectionsById);
        resolvedState = result.value;
        eventGroups.push(...result.eventGroups);
        if (action.resultID) {
          const statAmounts = freezeStatAmounts(result.eventGroups.flatMap(g => g.events));
          resolutionResults.set(action.resultID, statAmounts ? { succeeded: true, statAmounts } : { succeeded: false });
        }
        break;
      }
      case "move_to_adjacent_main_zone": {
        const target = targetsById.get(action.source.targetID)?.[0];
        const toZoneIndex = target?.destinationZoneIndex;
        const current = target && locateMonsterObject(resolvedState.players, target.card);
        if (!current || current.playerId !== perspectivePlayerId || toZoneIndex === undefined) break;
        const { playerId, monster, zoneIndex: fromZoneIndex } = current;
        const player = resolvedState.players[playerId];
        if (fromZoneIndex >= mainMonsterSlotCount(player) || !emptyMainMonsterIndices(player).includes(toZoneIndex) ||
            blocksResolution(context, monster, cause)) break;
        // Only the slot changes. Keep the exact field object and its Summon history.
        const relocated = withMonsterAt(withMonsterAt(player, fromZoneIndex, null), toZoneIndex, monster);
        resolvedState = { ...resolvedState, players: { ...resolvedState.players, [playerId]: relocated } };
        eventGroups.push(createEventGroup([{ type: "monster_relocated", cause, card: cardEventReference(monster),
          playerId, position: monster.position, fromZoneIndex, toZoneIndex }]));
        break;
      }
      case "set_battle_position": {
        const target = "targets" in action ? targetsById.get(action.targets.targetID)?.[0] : undefined;
        if ("targets" in action && !target) {
          throw new GameRuleError(
            "INVALID_EFFECT_TARGET",
            `No resolved target exists for target ID ${action.targets.targetID}`,
          );
        }
        const trap = target?.zone === "monster_zone" && action.position === "face_down_defense" &&
          retainsTrapType(context.cardsById.get(target.card.definitionId)) &&
          locateMonsterObject(resolvedState.players, target.card);
        if (trap && trap.playerId === target?.playerId && trap.monster.position !== "face_down_defense" &&
            !blocksResolution(context, trap.monster, cause)) {
          const { playerId, monster } = trap;
          const slots = resolvedState.players[playerId].spellTrapZone.flatMap((c, i) => c ? [] : [i]);
          if (slots.length && preview && selectionIndex === selections.length)
            return { status: "choice", chooser: playerId, state: resolvedState,
              options: slots.map(zoneIndex => [{ type: "choose_zone", zone: "spell_trap_zone", zoneIndex }]) };
          const answer = slots.length ? selections[selectionIndex++] : undefined;
          if (slots.length && (answer?.type !== "choose_zone" || answer.zone !== "spell_trap_zone" ||
              !slots.includes(answer.zoneIndex)))
            throw new GameRuleError("INVALID_EFFECT_SELECTION", "Choose a free Spell/Trap Zone");
          const { players, movement, cleanups } = moveCardObject(resolvedState.players, {
            objectId: cardObjectIdOf(monster), playerId, zone: "monster_zone", zoneIndex: trap.zoneIndex,
          }, answer?.type === "choose_zone"
            ? { playerId, zone: "spell_trap_zone", zoneIndex: answer.zoneIndex, presentation: "face_down",
                setAtTurnNumber: resolvedState.turnNumber }
            : { playerId: monster.ownerId, zone: "graveyard",
                zoneIndex: resolvedState.players[monster.ownerId].graveyard.length });
          resolvedState = { ...resolvedState, players };
          eventGroups.push(createEventGroup([cardMovedEvent({ movement, cause, method: "move",
            movementCause: slots.length ? "effect_resolution" : "rule", disclosure: { type: "public" } }),
            ...xyzCleanupEvents(cleanups)]));
          break;
        }
        const result = "scope" in action
          ? setMassBattlePosition(context, resolvedState, perspectivePlayerId, action, cause)
          : "source" in action
            ? setEffectSourceBattlePosition(resolvedState, effectSource, cause)
            : setTargetBattlePosition(resolvedState, target!, action.targets.targetID, cause, action.position, context,
              action.requiredTargetPosition);
        resolvedState = result.value;
        const positions = resolutionActionsOf(effect).filter(a => a.actionType === "set_battle_position");
        const positionActionPath = [segmentIndex, actionIndex] as const;
        for (const group of result.eventGroups) {
          const facts = shared ? group.events : orderLimits(resolvedState, group.events);
          eventGroups.push({ ...group, events: positions.length === 1 ? facts : facts.map(event =>
            event.type === "battle_position_changed" || event.type === "effect_not_applied"
              ? { ...event, positionActionPath } : event) });
        }
        break;
      }
      case "reveal_fusion_send_materials": {
        const recipes = revealRecipes(context, resolvedState.players[perspectivePlayerId]);
        const first = recipes.next();
        if (first.done) {
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause,
            actionType: "send_to_grave", reason: "no_eligible_cards" }]));
          break;
        }
        if (preview && selectionIndex === selections.length) return { status: "choice", state: resolvedState,
          terminal: actionIndex + 1 === segment.actions.length && segmentIndex + 1 === effect.resolution.length,
          options: [first.value.answers, ...Array.from(recipes, r => r.answers)] };
        const answers = selections.slice(selectionIndex, selectionIndex + 2);
        let match = first;
        while (!sameHistoryIdentity(answers, match.value.answers)) {
          const next = recipes.next();
          if (next.done) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected a complete Deck recipe");
          match = next;
        }
        selectionIndex += 2;
        eventGroups.push(createEventGroup([{ type: "cards_revealed", cause, playerId: perspectivePlayerId,
          zone: "extra_deck", cards: [cardEventReference(match.value.card)] }]));
        const sent = sendSelectedCardsToOwnerGraveyard(resolvedState.players, match.value.selected, cause, "move",
          redirectsDeckSend(context, resolvedState) && "deck");
        const player = sent.value[perspectivePlayerId];
        const spellTrapZone = player.spellTrapZone.map(c => c && effectSource && isSameCardObject(c, effectSource.card)
          ? { ...c, revealedFusionNameId: match.value.card.definitionId } : c);
        resolvedState = { ...resolvedState, players: { ...sent.value, [perspectivePlayerId]: { ...player, spellTrapZone } } };
        eventGroups.push(...sent.eventGroups);
        deckAccesses.record({ accesses: [{ mode: "randomized", playerId: perspectivePlayerId }] });
        break;
      }
      case "fusion_summon_revealed_name": {
        const source = resolvedState.players[perspectivePlayerId].spellTrapZone.find(c =>
          c && c.presentation !== "face_down" && effectSource && isSameCardObject(c, effectSource.card));
        const options = Array.from(revealedFusionOptions(context, resolvedState, perspectivePlayerId, source?.revealedFusionNameId));
        if (!options.length) {
          specialSummonOutcomes.push({ status: "not_applied", reason: "summon_not_allowed" });
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause,
            actionType: "special_summon", reason: "no_eligible_cards" }]));
          break;
        }
        if (preview && selectionIndex === selections.length) return { status: "choice", state: resolvedState,
          options: options.map(o => o.answers) };
        const answers = selections.slice(selectionIndex, selectionIndex + 3);
        const option = options.find(o => sameHistoryIdentity(answers, o.answers));
        if (!option) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected a revealed-name Fusion Summon");
        selectionIndex += 3;
        const summon = specialSummonWithMovementEvent(context, resolvedState, option.summon, cause, "effect_resolution");
        resolvedState = summon.value;
        if (action.linkDestruction) recordSummonedMonster(summon.eventGroups, action.linkDestruction);
        eventGroups.push(...summon.eventGroups);
        specialSummonOutcomes.push({ status: "applied" });
        break;
      }
      case "fusion_summon_with_materials": {
        const blocked: FusionBlocker = monster => !!blocksResolution(context, monster, cause);
        const skip = fusionTargets(context, resolvedState, perspectivePlayerId, action, blocked).next().done;
        if (preview && !skip && selectionIndex === selections.length) {
          return { status: "fusion", state: resolvedState, action, blocked,
            hasFollowUp: actionIndex + 1 < segment.actions.length || segmentIndex + 1 < effect.resolution.length };
        }
        // Selecting no Fusion Monster explicitly declines the optional procedure.
        const target = selections[selectionIndex];
        if (!skip && action.optional && target?.type === "choose_cards" && target.selectionID === 0 &&
            !target.cardInstanceIds.length && !target.zoneVersions && !target.remainingDeckOrder) {
          selectionIndex++;
          specialSummonOutcomes.push({ status: "not_applied", reason: "declined" });
          break;
        }
        const use = useFusionMaterials(context, resolvedState, perspectivePlayerId, action,
          skip ? [] : selections.slice(selectionIndex, selectionIndex + 4), cause, blocked);
        if (!use) {
          specialSummonOutcomes.push({ status: "not_applied", reason: "summon_not_allowed" });
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause,
            actionType: action.actionType, reason: "no_eligible_cards" }]));
          break;
        }
        selectionIndex += 4;
        const releasedState = collectAfterMoves(context, settleEquipment(use.state, use.groups), use.groups);
        prepareMaterial(use.groups, releasedState);
        recordDeckAccess(use);
        // Shared summon entry relocates the Extra Deck object and rechecks permission and space.
        const hasStats = action.gainOriginalAtk || getMonsterCardDefinition(context, use.summon.target.card).originalPerFusionMaterial;
        if (hasStats && !currentChain) throw Error("Fusion stat change requires its Chain");
        const summon = specialSummonWithMovementEvent(context, releasedState, hasStats ? { ...use.summon,
          fusionStats: { count: use.materialCount, gainOriginalAtk: !!action.gainOriginalAtk,
            activation: currentChain!, actionPath: [segmentIndex, actionIndex] } } : use.summon, cause, "effect_resolution");
        resolvedState = summon.value;
        eventGroups.push(...summon.eventGroups);
        specialSummonOutcomes.push({ status: "applied" });
        break;
      }
      case "ritual_summon": {
        if (preview && selectionIndex === selections.length) {
          const options = Array.from(ritualSolutions(context, resolvedState, perspectivePlayerId, action), s => s.resolution);
          if (options.length) return { status: "choice", state: resolvedState, options };
        }
        const skip = !hasRitualSolution(context, resolvedState, perspectivePlayerId, action);
        const solution = selectRitualSolution(context, resolvedState, perspectivePlayerId, action,
          skip ? [] : selections.slice(selectionIndex, selectionIndex + 4));
        if (!solution) {
          specialSummonOutcomes.push({ status: "not_applied", reason: "summon_not_allowed" });
          eventGroups.push(createEventGroup([{ type: "effect_not_applied", cause,
            actionType: "ritual_summon", reason: "no_eligible_cards" }]));
          break;
        }
        selectionIndex += solution.resolution.length;
        if (action.ritualMaterialSource === "deck")
          deckAccesses.record({ accesses: [{ mode: "randomized", playerId: perspectivePlayerId }] });
        const release = releaseRitualMaterials(context, resolvedState, perspectivePlayerId, solution, cause);
        // Separate timing points inside one atomic resolution. No response between them.
        const releasedState = collectAfterMoves(context, settleEquipment(release.state, release.groups), release.groups);
        prepareMaterial(release.groups, releasedState);
        const [, , destination, position] = solution.resolution;
        const target = locateCardObject(releasedState.players, {
          objectId: cardObjectIdOf(solution.target.card), playerId: perspectivePlayerId,
          zone: solution.target.zone, zoneIndex: solution.target.zoneIndex,
        });
        if (!target) throw new GameRuleError("INVALID_EFFECT_TARGET", "Ritual monster left its selected zone");
        const result = specialSummonWithMovementEvent(context, releasedState, {
          target, receivingPlayerId: perspectivePlayerId, summonMethod: "ritual_summon",
          ritualMonsterSource: action.ritualMonsterSource,
          zoneIndex: destination.zoneIndex, position: position.position,
        }, cause, "effect_resolution");
        resolvedState = result.value;
        eventGroups.push(...result.eventGroups);
        specialSummonOutcomes.push({ status: "applied" });
        break;
      }
      default:
        assertNever(action);
    }
    if (action.actionType === "fusion_summon_with_materials" || action.actionType === "ritual_summon") {
      if (action.resultID !== undefined)
        resolutionResults.set(action.resultID, { succeeded: specialSummonOutcomes.at(-1)?.status === "applied" });
    }
    // The material append slots exist only before the end-of-segment shuffle.
    const returnsMaterials = action.actionType === "fusion_summon_with_materials" && action.materialDestination === "deck";
    if ((action.actionType === "fusion_summon_with_materials" || action.actionType === "fusion_summon_revealed_name" || action.actionType === "special_summon") &&
        specialSummonOutcomes.at(-1)?.status === "applied" && (trackActions || returnsMaterials) && scenes) {
      const success = eventGroups.slice(groupStart).flatMap(g => g.events).find(e => e.type === "monster_special_summoned");
      if (success?.sourceZone === "extra_deck") scenes.set(JSON.stringify([success.card.instanceId, success.card.zoneVersion]),
        { before: beforeAction, after: resolvedState.players });
    }
    if (action.actionType === "special_summon" && action.protectTargetWhileFaceUp !== undefined &&
        specialSummonOutcomes.at(-1)?.status === "applied") {
      const original = targetsById.get(action.protectTargetWhileFaceUp)?.[0];
      if (!("source" in cause) || cause.source !== "effect_resolution") throw Error("Missing summon protection source");
      if (original) for (const event of eventGroups.slice(groupStart).flatMap(g => g.events)) {
        if (event.type !== "monster_special_summoned" || event.playerId !== perspectivePlayerId) continue;
        const live = locateMonsterObject(resolvedState.players, event.card);
        if (!live || live.monster.position === "face_down_defense") continue;
        const players = { ...resolvedState.players };
        players[live.playerId] = withMonsterAt(players[live.playerId], live.zoneIndex, {
          ...live.monster, summonProtection: { playerId: perspectivePlayerId,
            target: cardObjectIdOf(original.card), source: cause.sourceCard },
        });
        resolvedState = { ...resolvedState, players };
      }
    }
    if (action.actionType === "special_summon" && action.destroyTargetThisEndPhase !== undefined &&
        specialSummonOutcomes.at(-1)?.status === "applied") {
      const original = targetsById.get(action.destroyTargetThisEndPhase)?.[0];
      const live = original && locateMonsterObject(resolvedState.players, original.card);
      if (live && live.monster.position !== "face_down_defense") {
        const { monster, playerId, zoneIndex } = live;
        const players = { ...resolvedState.players };
        players[playerId] = withMonsterAt(players[playerId], zoneIndex, {
          ...monster, endPhaseTargetDestructions: (monster.endPhaseTargetDestructions ?? 0) + 1,
        });
        resolvedState = { ...resolvedState, players };
      }
    }
    if (action.actionType === "destroy" && action.resultID !== undefined) {
      // Capture this operation before equipment cleanup and other rule consequences.
      const destroyed = eventGroups.slice(groupStart).flatMap(g => g.events)
        .filter(e => e.type === "card_destroyed").filter(e => !isSubstituteDestruction(e.cause));
      const destroyedByController = { 0: 0, 1: 0 };
      for (const { location } of destroyed) {
        if (location.zone !== "hand") destroyedByController[location.playerId]++;
      }
      const needsAtk = actions.some(a => a.actionType === "damage" && a.requires?.resultID === action.resultID &&
        typeof a.amount !== "number" && a.amount.type === "destroyed_atk_total");
      // Replacement determines membership, but the simultaneous group shares its pre-destruction stats.
      const destroyedAtkTotal = needsAtk ? destroyedAttackTotal(context, beforeAction, destroyed) : 0;
      resolutionResults.set(action.resultID, destroyed.length
        ? { succeeded: true, destroyedCount: destroyed.length, destroyedAtkTotal, destroyedByController,
            destroyedCardIds: new Set(destroyed.map(e => e.card.definitionId)) } : { succeeded: false });
    }
    const factResultID = action.actionType === "set_from_deck" || action.actionType === "place_face_up_from_deck" ||
        action.actionType === "negate_attack" || action.actionType === "recover_life_points" ||
        action.actionType === "add_to_hand" || action.actionType === "return_to_owner_hand" ||
        action.actionType === "return_to_owner_deck" || (action.actionType === "set_battle_position" && "targets" in action)
      ? action.resultID : undefined;
    if (factResultID !== undefined) {
      const facts = eventGroups.slice(groupStart).flatMap(group => group.events)
        .filter(event => isSuccessFact(action, event));
      const fact = facts.length === 1 ? facts[0] : undefined;
      // A return to the Extra Deck can succeed without adding a card to hand.
      const card = fact?.type === "card_moved" && fact.toObject.zone === "hand" ? fact.card : undefined;
      const needsAtk = card && actions.some(a => a.actionType === "selection" && a.selection.type === "choose_cards" &&
        a.selection.numericBound?.value.resultID === factResultID);
      if (!facts.length) resolutionResults.set(factResultID, { succeeded: false });
      else {
        const success = successfulMovement(context, needsAtk ? card.definitionId : undefined);
        if (action.actionType === "return_to_owner_hand") {
          const returnedToHandCounts = { 0: 0, 1: 0 };
          for (const event of facts) {
            if (event.type === "card_moved" && event.toObject.zone === "hand")
              returnedToHandCounts[event.toObject.playerId]++;
          }
          resolutionResults.set(factResultID, { ...success, returnedToHandCounts });
        } else resolutionResults.set(factResultID, success);
      }
    }
    // Retain the result reference on the fact that established it, before
    // simultaneous actions share a group. A failed producer has no success fact.
    if ("resultID" in action && action.resultID && resolutionResults.get(action.resultID)?.succeeded) {
      const successfulResultID = action.resultID;
      for (let i = groupStart; i < eventGroups.length; i++) {
        const group = eventGroups[i]!;
        const fact = group.events.find(e => isSuccessFact(action, e));
        if (!fact) continue;
        // Each simultaneous arrival binds to the same successful batch summon.
        const batch = action.actionType === "special_summon" &&
          (action.simultaneousFromDeck || action.simultaneousFromHand || action.simultaneousFromHandAndGraveyard);
        eventGroups[i] = { ...group, events: group.events.map(e =>
          e === fact || batch && isSuccessFact(action, e) ? { ...e, successfulResultID } : e) };
        break;
      }
    }
    // Keep the producing step on both the movement and the summon even
    // outside simultaneous groups. Other summons can allow different positions.
    if (!shared && (trackActions || action.actionType === "summon_namesakes" ||
        action.actionType === "summon_token" || action.actionType === "summon_token_pair" || action.actionType === "special_summon" || action.actionType === "place_counter" ||
        action.actionType === "remove_all_counters" || action.actionType === "remove_source_counters" ||
        selectsPlayers && action.actionType === "send_to_grave" ||
        action.actionType === "selection" && action.selection.type === "choose_player" ||
        action.actionType === "destroy" && (trackDestruction || action.resultID !== undefined || eventGroups.slice(groupStart).some(g =>
          g.events.some(e => e.type === "counters_removed" && isCounterReplacement(e)))) ||
        trackDiscards && action.actionType === "random_hand_discard" ||
        action.actionType === "banish" && action.resultID !== undefined || factResultID !== undefined)) {
      for (let i = groupStart; i < eventGroups.length; i++) {
        const group = eventGroups[i]!;
        // The follow-up procedure carries its own cause, separate from the effect summon.
        const cause = group.events[0]?.cause;
        if (cause && "inputType" in cause && cause.inputType === "xyz_summon") continue;
        eventGroups[i] = { ...group, actionPaths: group.events.map(producer) };
      }
    }
    if (segment.simultaneousActions === undefined || actionIndex < segment.simultaneousActions[0] || actionIndex > segment.simultaneousActions[1]) {
      resolvedState = collectAfterMoves(context, settleEquipment(resolvedState, eventGroups, context, beforeMoves), eventGroups, groupStart);
      beforeMoves = resolvedState;
      const observed = observeAttackState(resolvedState, cause);
      resolvedState = observed.value;
      eventGroups.push(...observed.eventGroups);
    }
    if (shared) {
      // Choices precede their consumers. Report downstream failures after the
      // actual facts. A failed destruction still answers the direct response.
      for (const group of eventGroups.splice(groupStart)) {
        if (action.actionType !== "destroy" && group.events.every(e => e.type === "effect_not_applied")) {
          simultaneousTail.push(materialProcedure ?
            { ...group, actionPaths: group.events.map(producer) } : group);
        } else if (action.actionType === "selection") {
          eventGroups.push(materialProcedure || action.selection.type === "choose_player"
            ? { ...group, actionPaths: group.events.map(producer) } : group);
        } else {
          const origins = group.events.map(producer);
          const count = origins.filter(Boolean).length;
          if (count) runs.push({ actionIndex, count });
          paths.push(...origins);
          simultaneousFacts.push(...group.events);
        }
      }
      if (actionIndex === segment.simultaneousActions?.[1]) flushSimultaneous();
    }
    }
    flushDecks();
    context.replay?.set(eventGroups, resolvedState);
    segmentEventGroups.push(eventGroups);
    if (lethalDamage) break;
  }
  if (returns.length) {
    if (!segmentEventGroups.length) segmentEventGroups.push(beforeEffect);
    for (const entry of returns) {
      if (lethalDamage) break;
      const returned = returnBanishedMonsters(context, resolvedState, entry.cause, {
        ids: new Set([entry.instanceId]), chooseZone: chooseReturnZone,
      });
      if (returned.options.length) return {
        status: "choice", state: returned.value, chooser: returned.options[0]!.playerId,
        options: returned.options.map(({ zoneIndex }) => [{ type: "choose_zone", zone: "monster_zone", zoneIndex }]),
      };
      const groups = [...returned.eventGroups];
      resolvedState = collectAfterMoves(context, returned.value, groups);
      segmentEventGroups.at(-1)!.push(...groups);
    }
  }
  if (selectionIndex !== selections.length) {
    const unused = selections[selectionIndex];
    if (unused?.type === "choose_cards" && unused.zoneVersions)
      throw new GameRuleError("INVALID_EFFECT_SELECTION", "No material summon consumes these choices");
    throw new GameRuleError(
      "EFFECT_SELECTION_MISMATCH",
      "Resolution selections were not consumed by the effect actions",
    );
  }
  if (!preview && !lethalDamage) {
    const sent = settlePresence(context, resolvedState, segmentEventGroups, choose);
    if (sent) {
      const groups = [...sent.eventGroups];
      const after = settleEquipment({ ...resolvedState, players: sent.value }, groups, context, resolvedState);
      resolvedState = collectAfterMoves(context, after, groups);
      segmentEventGroups[segmentEventGroups.length - 1]!.push(...groups);
    }
  }
  return { status: "playing", state: resolvedState, specialSummonOutcomes, banishOutcomes, segmentEventGroups,
    ...(opponentAtDamage && { opponentAtDamage }) };
}

function getSelectionDisclosure(
  effect: SpellEffect | ActivatedMonsterEffect | SpellTrapIndependentEffect | TrapIndependentEffect,
  selectionId: number,
  selectingPlayerId: PlayerId,
) {
  const selection = getCardSelectionDefinition(effect, selectionId);
  return selection.disclosure === "public"
    ? { type: "public" as const }
    : { type: "selecting_player_only" as const, selectingPlayerId };
}

function getCardSelectionDefinition(
  effect: SpellEffect | ActivatedMonsterEffect | SpellTrapIndependentEffect | TrapIndependentEffect,
  selectionId: number,
) {
  const action = resolutionActionsOf(effect).find((candidate) =>
    candidate.actionType === "selection" &&
    candidate.selection.type === "choose_cards" &&
    candidate.selection.selectionID === selectionId
  );
  if (action?.actionType !== "selection" || action.selection.type !== "choose_cards") {
    throw new Error(`Selection ${selectionId} definition invariant violated`);
  }
  return action.selection;
}

function assertNever(value: never): never {
  throw new Error(`Unsupported spell effect: ${JSON.stringify(value)}`);
}
