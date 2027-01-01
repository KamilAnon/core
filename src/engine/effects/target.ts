import { protectedBySummon } from "../rules/summon-protection.js";
import { isLinkMonster } from "../../domain/monster-properties.js";
import { monsterEffectAllowsActivationLocation, type MonsterEffectLocation } from "../../domain/monster-effect-location.js";
import { emptyPendulumSlots } from "../pendulum-zone.js";
import { currentLevel, levelSum, leveledMonster } from "../materials/level.js";
import type { CostEffectAction } from "../../domain/input.js";
import { hostEquipmentLimitReached } from "../../domain/equip.js";
import { emptyMainMonsterIndices, mainMonsterSlotCount } from "../../domain/monster-zones.js";
import { allowsCounterSupply } from "./counter-supply.js";
import { activeMonsterSources, controlChangeProhibitions, graveyardBanishProhibited, hasContinuousInfluence, protectedFromEffect } from "../rules/continuous-influence.js";
import { getOpponentPlayerId } from "../../domain/state.js";
import { compareNumeric } from "../../domain/numeric-comparison.js";
import { readMonsterStat, liveStatDropShortfall, hasActionStats, hasMonsterStat, statReadTarget } from "../../domain/monster-stat.js";
import { compareWithTarget, compatibleCardSelectionCandidates } from "./linked-card-selection.js";
import { filterSummonCandidates } from "./summon-candidates.js";
import { isMandatorySetDestruction, resolutionActionsOf, type ResolutionAction, type TargetSelection, type SpellEffect, type ActivatedMonsterEffect, type SpellTrapIndependentEffect, type TrapIndependentEffect } from "../../domain/card.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { instantiateCardFilter } from "../../domain/card-filter.js";
import type { CardInState } from "../../domain/card-filter.js";
import type {
  CardInstance,
  CardInstanceId,
  GameState,
  PlayingGameState,
  PlayerId,
} from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import type { LocatedCardObject } from "../card-movement.js";
import { filterCards } from "../card-filter.js";
import { GameRuleError } from "../errors.js";
import { cardEventLocation, cardEventReference, createEventGroup, createOperationResult } from "../timeline.js";
import type { RuleContext } from "../rules/context.js";

export type EffectTargetReference = CardInState & { readonly destinationZoneIndex?: number | undefined };
type TargetCandidate = CardInState & { readonly adjacentZones?: readonly number[] };

export function targetSelections(group: readonly TargetCandidate[]) {
  const target = { type: "cards" as const, cardInstanceIds: group.map(c => c.card.instanceId) };
  const zones = group[0]?.adjacentZones;
  return zones ? zones.map(destinationZoneIndex => ({ type: "target" as const, target: { ...target, destinationZoneIndex } }))
    : [{ type: "target" as const, target }];
}

export type EffectTargetsById = ReadonlyMap<number, readonly EffectTargetReference[]>;
export type TargetPayment = { readonly beforeCost: PlayingGameState; readonly cost: readonly CostEffectAction[] };

type TargetStat = NonNullable<Extract<ResolutionAction, { actionType: "destroy" }>["requiredTargetStat"]>;

/** Compare once per target against the same pre-action field. Hidden or missing values never match. */
export function meetsRequiredTargetStat(context: RuleContext, state: GameState, source: CardObjectId | undefined,
  target: CardObjectId, comparison?: TargetStat) {
  if (!comparison) return true;
  if (!source) return false;
  const damage = state.status === "playing" ? state.battleContinuation : undefined;
  const right = readMonsterStat(context.cardsById, state.players, source, comparison.sourceAxis, "current", damage);
  if (right.status !== "value") return false;
  const left = readMonsterStat(context.cardsById, state.players, target, comparison.targetAxis, "current", damage);
  return left.status === "value" && compareNumeric(left.value, comparison.operator, right.value);
}

export function meetsRequiredTargetPosition(card: LocatedCardObject["card"], required?: "face_up" | "defense") {
  if (!required) return true;
  if ("presentation" in card) return required === "face_up" && card.presentation === "face_up";
  return "position" in card && (card.position === "face_up_defense" ||
    card.position === (required === "defense" ? "face_down_defense" : "attack"));
}

function onlyTargetsGraveyard(target: TargetSelection["target"]) {
  return target.filter.anyOf.every(({ allOf }) =>
    allOf.some(c => c.type === "location" && !c.negated && c.zone === "graveyard"));
}

/** The declared target remains mandatory whenever one legal card exists. */
export function isMandatoryGraveyardRecovery(
  effect: ActivatedMonsterEffect | SpellEffect | SpellTrapIndependentEffect | TrapIndependentEffect,
  target: TargetSelection["target"],
): boolean {
  return "triggerCondition" in effect && !effect.optional &&
    (effect.triggerCondition.type === "self_flipped" || effect.triggerCondition.type === "self_moved") &&
    onlyTargetsGraveyard(target) &&
    resolutionActionsOf(effect).some(action => action.actionType === "return_to_owner_hand" &&
      action.source.type === "target" && action.source.targetID === target.targetID);
}

export function isMandatoryMovementTarget(
  effect: ActivatedMonsterEffect | SpellEffect | SpellTrapIndependentEffect | TrapIndependentEffect,
  target: TargetSelection["target"],
): boolean {
  if (!("triggerCondition" in effect) || effect.optional !== false) return false;
  const condition = effect.triggerCondition;
  if (condition.type !== "self_moved") return false;
  return resolutionActionsOf(effect).some(action =>
    ((action.actionType === "destroy" && "method" in condition && condition.method === "discard") ||
      action.actionType === "special_summon") &&
    action.source.type === "target" && action.source.targetID === target.targetID);
}

/** Only omit mandatory groups which cannot be formed on the post-payment field. */
export function monsterTargetProcedures(
  context: RuleContext, state: GameState, playerId: PlayerId, effect: ActivatedMonsterEffect, source?: CardInstance,
) {
  return effect.activation.filter(({ selection }) => {
    if (!isMandatoryGraveyardRecovery(effect, selection.target) && !isMandatorySetDestruction(effect, selection.target) &&
        !isMandatoryMovementTarget(effect, selection.target)) return true;
    const candidates = getTargetCandidates(context, state, playerId, selection, source, effect);
    return candidates.length >= selection.target.count.minimum && meetsTargetDistribution(selection.target, candidates, playerId);
  });
}

type TargetEffect = Pick<SpellEffect, "activation" | "resolution"> & {
  triggerCondition?: { type: string } | undefined;
  optional?: boolean | undefined;
};

/** Check the declared minimum on the original board without binding the eventual targets. */
export function preCostTargetRequirementsAreMet(
  context: RuleContext, state: GameState, playerId: PlayerId,
  effect: TargetEffect & Pick<SpellEffect, "cost"> & MonsterEffectLocation, effectSource?: CardInstance,
): boolean {
  if (!effect.activation.length) return true;
  // Sending a monster from hand can expand a revival pool, but cannot create it.
  const sendsFromHand = effect.activationType === "ignition" && monsterEffectAllowsActivationLocation(effect, "monster_zone") &&
    effect.cost.some(cost => cost.actionType === "send_to_grave" && cost.card.type === "hand_selection");
  for (const action of resolutionActionsOf(effect)) {
    if (action.actionType !== "return_to_owner_deck" &&
        !(sendsFromHand && action.actionType === "special_summon")) continue;
    if (action.source.type !== "target") continue;
    const targetId = action.source.targetID;
    const target = effect.activation.find(a => a.selection.target.targetID === targetId)?.selection;
    if (!target) return false;
    if (action.actionType === "special_summon" && !onlyTargetsGraveyard(target.target)) continue;
    const candidates = getTargetCandidates(context, state, playerId, target, effectSource, effect);
    if (candidates.length < target.target.count.minimum || !meetsTargetDistribution(target.target, candidates, playerId)) return false;
  }
  return true;
}

export function isFixedTrapBanishTarget(effect: TargetEffect, target: TargetSelection["target"]) {
  return effect.triggerCondition?.type === "opponent_trap_effect_activated" &&
    target.count.minimum === target.count.maximum &&
    resolutionActionsOf(effect).some(action => action.actionType === "banish" &&
      action.source.type === "target" && action.source.targetID === target.targetID);
}

/** Preserve declaration order among the groups still required after this payment. */
export function spellTrapTargetGroups(
  context: RuleContext, state: GameState, playerId: PlayerId, effect: TargetEffect,
  source: CardInstance, declarationAttacker?: CardObjectId, payment?: TargetPayment,
) {
  return effect.activation.flatMap(procedure => {
    const { selection } = procedure;
    const candidates = getTargetCandidates(context, state, playerId, selection, source, effect, declarationAttacker, "after_cost", payment);
    const complete = candidates.length >= selection.target.count.minimum && meetsTargetDistribution(selection.target, candidates, playerId);
    if (!complete && effect.optional === false && isFixedTrapBanishTarget(effect, selection.target)) return [];
    return [{ procedure, candidates, complete }];
  });
}

function targetLevel(context: RuleContext, { card }: EffectTargetReference) {
  const monster = leveledMonster(context, card);
  return monster && currentLevel(card, monster.level);
}

export function meetsTargetGroup(context: RuleContext, target: TargetSelection["target"],
  cards: readonly EffectTargetReference[], playerId: PlayerId) {
  return meetsTargetDistribution(target, cards, playerId) &&
    (!target.sameLevel || new Set(cards.map(card => targetLevel(context, card))).size === 1);
}

// Apply the same controller constraint to candidate pools and final selections.
export function meetsTargetDistribution(
  target: TargetSelection["target"],
  cards: readonly Pick<EffectTargetReference, "playerId">[],
  playerId: PlayerId,
): boolean {
  if (target.distribution === "includes_self") return cards.some(c => c.playerId === playerId);
  return target.distribution !== "one_per_controller" ||
    cards.some(candidate => candidate.playerId !== cards[0]?.playerId);
}

function protectsSetSpellTraps(context: RuleContext, state: PlayingGameState, player: PlayerId) {
  if (hasContinuousInfluence(context, state, player,
    op => op.type === "protect_own_set_spell_traps_from_opponent_targeting")) return true;
  for (const { definition } of activeMonsterSources(context, state, player)) {
    if (definition.protectOwnSetSpellTrapsFromOpponentTargeting) return true;
  }
  return false;
}

export function getTargetCandidates(
  context: RuleContext,
  state: GameState,
  perspectivePlayerId: PlayerId,
  selection: TargetSelection,
  effectSource?: CardInstance,
  effect?: Pick<SpellEffect, "resolution"> & { effectId?: number | undefined },
  declarationAttacker?: CardObjectId,
  timing: "before_cost" | "after_cost" = "after_cost",
  payment?: TargetPayment,
): readonly TargetCandidate[] {
  const filter = instantiateCardFilter(
    selection.target.filter,
    perspectivePlayerId,
  );
  const pending = state.status === "playing" && state.battleContinuation?.calculation.status === "calculated"
    ? state.battleContinuation.calculation.pendingDestruction : [];
  let candidates = filterSummonCandidates(context, state, perspectivePlayerId,
    filterCards(context, state, filter, "target").filter(candidate => candidate.zone !== "monster_zone" ||
      !pending.some(object => object.playerId === candidate.playerId && isSameCardObject(object.card, candidate.card))), effect,
    { type: "target", targetID: selection.target.targetID }, undefined, effectSource?.definitionId);
  const actions = effect && resolutionActionsOf(effect);
  const single = actions?.length === 1 ? actions[0] : undefined;
  if (single?.actionType === "set_battle_position" && "targets" in single &&
      single.targets.targetID === selection.target.targetID && single.position !== "attack") {
    candidates = candidates.filter(c => c.zone !== "monster_zone" || !isLinkMonster(context.cardsById.get(c.card.definitionId)));
  }
  // Bind the selected card in the original hand to the target on the paid board.
  const costID = selection.target.sameLevelAsHandCostID;
  if (costID !== undefined && payment) {
    const cost = payment.cost.find(c => c.type === "send_to_grave" && c.costID === costID);
    const sent = payment.beforeCost.players[perspectivePlayerId].hand.find(c => c.instanceId === cost?.cardInstanceIds[0]);
    const monster = sent && leveledMonster(context, sent);
    if (!monster) return [];
    candidates = candidates.filter(({ card }) => {
      const target = leveledMonster(context, card);
      return target && currentLevel(card, target.level) === monster.level;
    });
  }
  if (state.status === "playing")
    candidates = candidates.filter(c => !protectedFromEffect(context, state, perspectivePlayerId, c, "targeting"));
  const opponent = getOpponentPlayerId(perspectivePlayerId);
  if (state.status === "playing")
    candidates = candidates.filter(c => c.playerId !== opponent || c.zone !== "monster_zone" ||
      !protectedBySummon(context, state, opponent, c.card));
  if (state.status === "playing" && protectsSetSpellTraps(context, state, opponent)) {
    candidates = candidates.filter(c => c.playerId !== opponent ||
      (c.zone !== "spell_trap_zone" && c.zone !== "field_zone") ||
      !("presentation" in c.card) || c.card.presentation !== "face_down");
  }
  if (effect && actions) for (const change of actions) {
    if (change.actionType === "place_in_pendulum_zone" && change.source.targetID === selection.target.targetID &&
        !emptyPendulumSlots(state.players[perspectivePlayerId].spellTrapZone).length) return [];
    if (change.actionType === "destroy" && change.requiredTargetStat && change.source.type === "target" &&
        change.source.targetID === selection.target.targetID)
      candidates = candidates.filter(c => meetsRequiredTargetStat(context, state, effectSource, c.card, change.requiredTargetStat));
    if (change.actionType === "banish" && change.source.type === "target" &&
        change.source.targetID === selection.target.targetID && graveyardBanishProhibited(context, state, perspectivePlayerId))
      candidates = candidates.filter(c => c.zone !== "graveyard");
    if (change.actionType === "banish" && change.source.type === "target" && change.source.withGraveyardSource &&
        change.source.targetID === selection.target.targetID) {
      if (!effectSource || !state.players[perspectivePlayerId].graveyard.some(c => isSameCardObject(c, effectSource))) return [];
      candidates = candidates.filter(c => c.zone === "graveyard" && !isSameCardObject(c.card, effectSource));
      if (change.resultID) for (const next of resolutionActionsOf(effect)) {
        if (next.actionType !== "selection" || next.selection.type !== "choose_cards" || next.selection.optional ||
            next.selection.levelSumFromBanishID !== change.resultID) continue;
        const choice = next.selection;
        const pool = compatibleCardSelectionCandidates(context, state, perspectivePlayerId, effect, choice, { card: effectSource });
        candidates = candidates.filter(c => {
          const sum = levelSum(context, [effectSource, c.card]);
          return sum !== undefined && pool.filter(p => leveledMonster(context, p.card)?.level === sum).length >= choice.count;
        });
      }
    }
    if (change.actionType === "selection" && change.selection.type === "choose_cards" &&
        change.selection.compareTarget?.targetID === selection.target.targetID && !change.selection.optional && !change.requires) {
      const choice = change.selection;
      const pool = compatibleCardSelectionCandidates(context, state, perspectivePlayerId, effect, choice,
        effectSource && { card: effectSource });
      candidates = candidates.filter(c => compareWithTarget(context, state, choice, c, pool).length >= choice.count);
    }
    if (change.actionType === "special_summon" && change.simultaneousFromGraveyard &&
        change.source.type === "target" && change.source.targetID === selection.target.targetID &&
        emptyMainMonsterIndices(state.players[perspectivePlayerId]).length < selection.target.count.minimum) return [];
    if (change.actionType === "gain_control" && change.source.type === "target" && change.source.targetID === selection.target.targetID && !change.requires && !change.optional) {
      // The paid target preview and actual selection both see any slot freed by costs.
      if (timing === "after_cost" && !emptyMainMonsterIndices(state.players[perspectivePlayerId]).length) return [];
      const blocked = controlChangeProhibitions(context, state, opponent);
      candidates = candidates.filter(c => c.zone === "monster_zone" && c.playerId === opponent && !blocked.has(c.card.instanceId));
    }
    if ((change.actionType === "equip_to_self" || change.actionType === "equip_self_to_target") && change.source.targetID === selection.target.targetID) {
      if (!effectSource || !effect.effectId || (change.actionType === "equip_to_self" &&
          hostEquipmentLimitReached(state.equipRelations, effectSource, effect.effectId, change.allowMultiple)) ||
          !state.players[perspectivePlayerId].spellTrapZone.includes(null)) return [];
      candidates = candidates.filter(c => c.zone === "monster_zone" && !isSameCardObject(c.card, effectSource) &&
        (change.actionType === "equip_self_to_target" || !("token" in c.card && c.card.token)));
    }
    if (change.actionType === "place_counter" && change.source.type === "target" &&
        change.source.targetID === selection.target.targetID && typeof change.counterType === "string") {
      const kind = change.counterType;
      candidates = candidates.filter(candidate => allowsCounterSupply(context, state, candidate, kind));
    }
    const read = change.actionType === "modify_monster_stat" && statReadTarget(change);
    if (read && read.targetID === selection.target.targetID)
      candidates = candidates.filter(({ card }) => hasMonsterStat(context.cardsById.get(card.definitionId), read.axis));
    if (change.actionType === "modify_monster_stat" && change.source.type === "target" &&
        change.source.targetID === selection.target.targetID)
      candidates = candidates.filter(({ card }) => hasActionStats(context.cardsById.get(card.definitionId), change) &&
        !liveStatDropShortfall(context.cardsById, state.players, card, change, "activation",
          state.status === "playing" ? state.battleContinuation : undefined));
  }
  if (selection.target.binding?.type === "battle_opponent") {
    const attack = state.status === "playing" && state.battleStep === "battle" && state.attackContext;
    if (!attack || attack.target.type !== "monster" || !effectSource || attack.eligibilityLost) return [];
    const other = isSameCardObject(effectSource, attack.attacker) ? attack.target.card
      : isSameCardObject(effectSource, attack.target.card) ? attack.attacker : undefined;
    if (!other) return [];
    candidates = candidates.filter(c => c.zone === "monster_zone" && c.playerId !== perspectivePlayerId &&
      isSameCardObject(c.card, other));
  }
  if (selection.target.binding?.type === "declaration_attacker") {
    if (!declarationAttacker) return [];
    candidates = candidates.filter(({ card, zone, playerId }) => zone === "monster_zone" &&
      playerId !== perspectivePlayerId && isSameCardObject(card, declarationAttacker));
  }
  if (selection.target.exclude?.type === "effect_source") {
    if (!effectSource) throw new Error("Effect-source exclusion requires the activating card object");
    candidates = candidates.filter(({ card }) => !isSameCardObject(card, cardObjectIdOf(effectSource)));
  }
  if (selection.target.sameLevel) {
    const counts = new Map<number, number>();
    for (const candidate of candidates) {
      const level = targetLevel(context, candidate);
      if (level !== undefined) counts.set(level, (counts.get(level) ?? 0) + 1);
    }
    candidates = candidates.filter(candidate => {
      const level = targetLevel(context, candidate);
      return level !== undefined && counts.get(level)! >= selection.target.count.minimum;
    });
  }
  if (actions?.some(a => a.actionType === "move_to_adjacent_main_zone" && a.source.targetID === selection.target.targetID)) {
    const player = state.players[perspectivePlayerId];
    const empty = emptyMainMonsterIndices(player);
    return candidates.flatMap(c => {
      if (c.playerId !== perspectivePlayerId || c.zone !== "monster_zone" || c.zoneIndex >= mainMonsterSlotCount(player)) return [];
      const adjacentZones = empty.filter(index => Math.abs(index - c.zoneIndex) === 1);
      return adjacentZones.length ? [{ ...c, adjacentZones }] : [];
    });
  }
  return candidates;
}

export function resolveTargetsWithEvents(
  context: RuleContext,
  state: GameState,
  perspectivePlayerId: PlayerId,
  selection: TargetSelection,
  selectedIds: readonly CardInstanceId[],
  cause: EventCause,
  effectSource?: CardInstance,
  effect?: Pick<SpellEffect, "resolution">,
  declarationAttacker?: CardObjectId,
  payment?: TargetPayment,
  destinationZoneIndex?: number,
): OperationResult<readonly EffectTargetReference[]> {
  const { minimum, maximum } = selection.target.count;
  if (selectedIds.length < minimum || selectedIds.length > maximum) {
    throw new GameRuleError(
      "INCORRECT_TARGET_COUNT",
      `Expected ${minimum} to ${maximum} targets, received ${selectedIds.length}`,
    );
  }
  if (new Set(selectedIds).size !== selectedIds.length) {
    throw new GameRuleError(
      "DUPLICATE_CARD_SELECTION",
      "The same card instance cannot be targeted more than once",
    );
  }

  const candidates = getTargetCandidates(
    context,
    state,
    perspectivePlayerId,
    selection,
    effectSource,
    effect,
    declarationAttacker,
    "after_cost",
    payment,
  );
  const candidatesById = new Map(
    candidates.map((candidate) => [candidate.card.instanceId, candidate]),
  );

  for (const selectedId of selectedIds) {
    if (!candidatesById.has(selectedId)) {
      throw new GameRuleError(
        "INVALID_EFFECT_TARGET",
        `Card instance is not a legal target: ${selectedId}`,
      );
    }
  }
  const selectedIdSet = new Set(selectedIds);
  const selectedCandidates = candidates.filter((candidate) =>
    selectedIdSet.has(candidate.card.instanceId)
  );
  if (!meetsTargetGroup(context, selection.target, selectedCandidates, perspectivePlayerId)) {
    throw new GameRuleError("INVALID_EFFECT_TARGET", selection.target.sameLevel
      ? "Select targets of the same Level"
      : selection.target.distribution === "includes_self" ? "Include a target you control" : "Select one target controlled by each player");
  }
  const zones = selectedCandidates[0]?.adjacentZones;
  if (destinationZoneIndex === undefined ? zones !== undefined : !zones?.includes(destinationZoneIndex))
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Destination must match the declared adjacent zone choice");
  const destination = destinationZoneIndex === undefined ? {} : { destinationZoneIndex };
  const value = selectedCandidates
    .map((target): EffectTargetReference => ({
      ...destination,
      card: cardEventReference(target.card),
      playerId: target.playerId,
      zone: target.zone,
      zoneIndex: target.zoneIndex,
      ...(target.banishedPresentation === undefined ? {} : { banishedPresentation: target.banishedPresentation }),
      ...(target.extraDeckPresentation === undefined ? {} : { extraDeckPresentation: target.extraDeckPresentation }),
    }));
  return createOperationResult(value, [createEventGroup(selectedCandidates.map((target) => ({
    type: "target_selected",
    ...destination,
    cause,
    targetId: selection.target.targetID,
    card: cardEventReference(target.card),
    location: cardEventLocation(target),
  })))]);
}
