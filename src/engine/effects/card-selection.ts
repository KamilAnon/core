import { fieldTargets } from "../materials/field.js";
import { validateXyzMaterials } from "../materials/xyz.js";
import { getSpecialSummonSourceEligibility } from "./special-summon.js";
import { leveledMonster } from "../materials/level.js";
import { opposingColumn } from "./opposing-column.js";
import { controlChangeProhibitions, entryProhibited, currentMonsterName, graveyardBanishProhibited } from "../rules/continuous-influence.js";
import { resolveCardCount } from "./life-point-amount.js";
import { readMonsterStat } from "../../domain/monster-stat.js";
import { locateMonsterObject, emptyMainMonsterIndices } from "../../domain/monster-zones.js";
import { isPendulumMonster } from "../pendulum-zone.js";
import { eligibleHandSelections } from "./add-to-hand.js";
import { acceptsFieldTransfer } from "./field-transfer.js";
import { filterSummonCandidates } from "./summon-candidates.js";
import { resolutionActionsOf, type ChooseCardsSelection, type SpellEffect } from "../../domain/card.js";
import { instantiateCardFilter, isDestructibleZone } from "../../domain/card-filter.js";
import { isSameCardObject } from "../../domain/card-object.js";
import type { CardInState } from "../../domain/card-filter.js";
import type { ResolutionEffectAction } from "../../domain/input.js";
import { getOpponentPlayerId, type GameState, type PlayerId } from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { filterCards, selectionName } from "../card-filter.js";
import { GameRuleError } from "../errors.js";
import { cardEventReference, createEventGroup, createOperationResult } from "../timeline.js";
import type { RuleContext } from "../rules/context.js";

export type EffectCardSelectionReference = CardInState & { readonly summonedMonster?: CardInState["card"] | undefined };
type SelectionSource = Pick<EffectCardSelectionReference, "card" | "summonedMonster">;
export function handEffectSource(state: GameState, playerId: PlayerId, source?: SelectionSource): CardInState | undefined {
  if (!source) return;
  const hand = state.players[playerId].hand;
  const zoneIndex = hand.findIndex(card => isSameCardObject(card, source.card));
  if (zoneIndex >= 0) return { card: hand[zoneIndex]!, playerId, zone: "hand", zoneIndex };
}

export type ChooseCardsInput = Extract<ResolutionEffectAction, { type: "choose_cards" }>;

/** Result-dependent choices use the state at their resolution step. */
export function resolutionChoiceRequirementsAreMet(
  context: RuleContext,
  state: GameState,
  playerId: PlayerId,
  effectSource: SelectionSource,
  effect: Pick<SpellEffect, "resolution">,
): boolean {
  const actions = resolutionActionsOf(effect);
  // Replacing the source frees its slot, but cannot create a candidate in the Deck.
  const placements = new Set(actions.flatMap(a =>
    a.actionType === "place_in_source_pendulum_zone" || a.actionType === "set_from_deck" ||
    a.actionType === "place_face_up_from_deck" ? [a.source.selectionID] : []));
  return actions.every(action =>
    action.actionType !== "selection" || action.selection.type !== "choose_cards" ||
    action.selection.optional || typeof action.selection.resolutionShortfall === "object" ||
    (action.requires !== undefined && !placements.has(action.selection.selectionID)) ||
    action.selection.numericBound !== undefined || confirmsHand(action.selection) ||
    action.selection.candidateWindow?.type === "deck_top" ||
    canSelectCards(context, action.selection,
      getCardSelectionCandidates(context, state, playerId, action.selection, effectSource, undefined, effect, "activation"))
  );
}

export function currentSelectionAttack(context: RuleContext, state: GameState, candidate: CardInState) {
  const live = locateMonsterObject(state.players, candidate.card);
  if (!live || live.monster.position === "face_down_defense") return undefined;
  const attack = readMonsterStat(context.cardsById, state.players, live.monster, "atk", "current",
    state.status === "playing" ? state.battleContinuation : undefined);
  return attack.status === "value" ? attack.value : undefined;
}

export function distinctSelectionNames(context: RuleContext, cards: readonly CardInState[]) {
  return new Set(cards.map(c => selectionName(context, c))).size;
}

export function matchesSelectionGroup(context: RuleContext, selection: ChooseCardsSelection, group: readonly CardInState[]) {
  if ((selection.distinctNames || selection.maximumDistinctRevival) && distinctSelectionNames(context, group) !== group.length)
    return false;
  if (selection.sameName && distinctSelectionNames(context, group) > 1) return false;
  return selection.zoneQuotas?.every(({ zones, minimum = 0, maximum = group.length }) => {
    const count = group.filter(c => zones.includes(c.zone)).length;
    return count >= minimum && count <= maximum;
  }) ?? true;
}

// Activation needs a witness, not a list of every legal answer.
export function canSelectCards(context: RuleContext, selection: ChooseCardsSelection,
  candidates: readonly CardInState[], minimum = selection.count,
  maximum = selection.maximumBound?.type === "constant" ? selection.maximumBound.value
    : selection.maximumBound ? candidates.length : minimum) {
  if (Math.min(candidates.length, maximum) < minimum) return false;
  const quotas = selection.zoneQuotas;
  if (!quotas) return true;
  for (const quota of quotas) {
    const available = candidates.filter(c => quota.zones.includes(c.zone)).length;
    if (Math.min(maximum, available) < (quota.minimum ?? 0) ||
        candidates.length - available + (quota.maximum ?? available) < minimum) return false;
  }
  const group: CardInState[] = [];
  function search(start: number): boolean {
    if (group.length >= minimum && matchesSelectionGroup(context, selection, group)) return true;
    if (group.length >= maximum) return false;
    for (let i = start; i < candidates.length && candidates.length - i + group.length >= minimum; i++) {
      group.push(candidates[i]!);
      if (search(i + 1)) return true;
      group.pop();
    }
    return false;
  }
  return search(0);
}

export function isHandGraveyardPair(context: RuleContext, playerId: PlayerId, group: readonly CardInState[], xyzState?: GameState) {
  const [a, b] = group;
  if (group.length !== 2 || !a || !b || a.playerId !== playerId || b.playerId !== playerId ||
      !(a.zone === "hand" && b.zone === "graveyard" || a.zone === "graveyard" && b.zone === "hand")) return false;
  const first = leveledMonster(context, a.card);
  if (!first || first.level !== leveledMonster(context, b.card)?.level) return false;
  if (!xyzState) return true;
  if (xyzState.status !== "playing") return false;
  // Both main zones become available again when the pair is overlaid.
  const materials = group.map(({ card }) => ({ card, position: "attack" as const, level: first.level }));
  for (const target of fieldTargets(xyzState.players[playerId])) {
    if (validateXyzMaterials(context, target.card, materials) &&
        getSpecialSummonSourceEligibility(context, xyzState, playerId, target, "xyz_summon").allowed) return true;
  }
  return false;
}

export function getCardSelectionCandidates(
  context: RuleContext,
  state: GameState,
  perspectivePlayerId: PlayerId,
  selection: ChooseCardsSelection,
  effectSource?: SelectionSource,
  numberSelections: ReadonlyMap<number, number> = new Map(),
  effect?: Pick<SpellEffect, "resolution">,
  stage: "activation" | "required_recovery_check" | "resolution" = "resolution",
): readonly EffectCardSelectionReference[] {
  if (state.status === "playing" && selection.maximumBound?.type === "face_up_field_monster_count" &&
      resolveCardCount(context, state, perspectivePlayerId, selection.maximumBound, effectSource?.card) < selection.count)
    return [];
  const forDestruction = effect && resolutionActionsOf(effect).some(action => action.actionType === "destroy" &&
    action.source.type === "selection" && action.source.selectionID === selection.selectionID);
  const window = selection.candidateWindow;
  if (window?.type === "fixed_deck_top" && state.players[perspectivePlayerId].deck.length < window.count) return [];
  // Eligibility can check the Deck as a whole, but must not probe its hidden order.
  // Re-evaluate both at activation and at the actual choice, after higher links.
  const anyOf = selection.source.filter.anyOf.filter(({ whenFaceUpCardId }) =>
    whenFaceUpCardId === undefined || filterCards(context, state, {
      perspectivePlayerId,
      anyOf: [{ allOf: [
        { type: "face_up_card", negated: false },
        { type: "card_id", cardId: whenFaceUpCardId, negated: false },
      ] }],
    }).length > 0);
  const filtered = filterCards(
    context,
    state,
    instantiateCardFilter({ anyOf }, perspectivePlayerId),
  ).filter(candidate => (!forDestruction || isDestructibleZone(candidate.zone)) &&
    (!confirmsHand(selection) || candidate.zone === "hand" &&
      (candidate.playerId === perspectivePlayerId) === (window?.type === "confirmed_self_hand")) &&
    (window?.type !== "fixed_deck_top" || candidate.zone === "deck" &&
      candidate.playerId === perspectivePlayerId && (stage === "activation" || candidate.zoneIndex < window.count)));
  const candidates = selection.exclude?.type === "effect_source" && effectSource !== undefined
    ? filtered.filter((candidate) => !isSameCardObject(candidate.card, effectSource.card))
    : filtered;
  let applicable = filterSummonCandidates(context, state, perspectivePlayerId, candidates, effect,
    { type: "selection", selectionID: selection.selectionID }, selection.applicability?.summonMethod, effectSource?.card.definitionId);
  if (selection.maximumDistinctRevival && state.status === "playing") {
    if (!emptyMainMonsterIndices(state.players[perspectivePlayerId]).length) return [];
    const occupied = new Set(filterCards(context, state, {
      perspectivePlayerId, anyOf: [{ allOf: [{ type: "face_up_card", negated: false }] }],
    }).map(c => c.zone === "monster_zone" ? currentMonsterName(context, state, c.playerId, c.card) : selectionName(context, c)));
    applicable = applicable.filter(c => !occupied.has(selectionName(context, c)));
  }
  if (effect) for (const action of resolutionActionsOf(effect)) {
    // A selectable branch must be feasible now. Mandatory control still chooses
    // a monster before applying the rule for a missing destination zone.
    if (action.actionType === "gain_control" && action.source.type === "selection" &&
        action.source.selectionID === selection.selectionID && effect.resolution.some(segment =>
          segment.ifNumber && segment.actions.includes(action) && resolutionActionsOf(effect).some(a =>
            a.actionType === "selection" && a.selection.type === "choose_number" &&
            a.selection.selectionID === segment.ifNumber?.selectionID && a.selection.branchesByFaceUpCount))) {
      if (!emptyMainMonsterIndices(state.players[perspectivePlayerId]).length) return [];
      const blocked = controlChangeProhibitions(context, state, perspectivePlayerId === 0 ? 1 : 0);
      applicable = applicable.filter(c => c.zone === "monster_zone" && c.playerId !== perspectivePlayerId &&
        !blocked.has(c.card.instanceId) && (!action.requiredTargetPosition ||
          ("position" in c.card && c.card.position !== "face_down_defense")));
    }
    if (action.actionType === "send_to_grave" && action.source.type === "selection" &&
        action.source.project === "opposing_column" && action.source.selectionID === selection.selectionID)
      applicable = applicable.filter(c => opposingColumn(state, [c]).length > 0);
    if (action.actionType === "banish" && action.source.type === "selection" &&
        action.source.selectionID === selection.selectionID && graveyardBanishProhibited(context, state, perspectivePlayerId))
      applicable = applicable.filter(c => c.zone !== "graveyard");
    if ((action.actionType === "set_from_deck" || action.actionType === "place_face_up_from_deck") &&
        action.source.selectionID === selection.selectionID) {
      if (!state.players[perspectivePlayerId].spellTrapZone.includes(null)) return [];
      applicable = applicable.filter(c => {
        const card = context.cardsById.get(c.card.definitionId);
        return c.zone === "deck" && c.playerId === perspectivePlayerId &&
          (card?.cardType === "trap" || card?.cardType === "spell" && card.spellType !== "field") &&
          state.status === "playing" && !entryProhibited(context, state, c.card.definitionId);
      });
    }
    if (action.actionType === "place_in_source_pendulum_zone" && action.source.selectionID === selection.selectionID)
      applicable = applicable.filter(c => c.zone === "deck" && c.playerId === perspectivePlayerId &&
        isPendulumMonster(context.cardsById.get(c.card.definitionId)));
    if (action.actionType === "add_to_hand" && action.source.selectionID === selection.selectionID)
      applicable = eligibleHandSelections(context, state, applicable, stage === "resolution" ? effectSource?.card : undefined);
    if (action.actionType === "special_summon" && (action.simultaneousFromDeck || action.simultaneousFromHand ||
        action.simultaneousFromHandAndGraveyard) &&
        action.source.type === "selection" && action.source.selectionID === selection.selectionID) {
      const includeSource = action.simultaneousFromDeck?.includeSourceFromHand;
      if (emptyMainMonsterIndices(state.players[perspectivePlayerId]).length < selection.count + (includeSource ? 1 : 0)) return [];
      if (includeSource) {
        const source = handEffectSource(state, perspectivePlayerId, effectSource);
        if (!source || !filterSummonCandidates(context, state, perspectivePlayerId, [source], effect, action.source).length) return [];
      }
      if (action.simultaneousFromHandAndGraveyard) {
        const xyzState = action.simultaneousFromHandAndGraveyard.xyzSelectionID !== undefined ? state : undefined;
        applicable = applicable.filter(a => applicable.some(b => isHandGraveyardPair(context, perspectivePlayerId, [a, b], xyzState)));
      } else applicable = applicable.filter(candidate => candidate.zone === (action.simultaneousFromDeck ? "deck" : "hand"));
    }
    if (action.actionType === "replace_field_and_transfer_counters" && action.source.selectionID === selection.selectionID)
      applicable = applicable.filter(candidate => state.status === "playing" && acceptsFieldTransfer(context, state, perspectivePlayerId, candidate, action.counterType));
  }
  if (selection.lowerAtkThanSummoned) {
    const live = effectSource?.summonedMonster && locateMonsterObject(state.players, effectSource.summonedMonster);
    if (!live || live.monster.position === "face_down_defense") return [];
    const attack = readMonsterStat(context.cardsById, state.players, live.monster, "atk", "current",
      state.status === "playing" ? state.battleContinuation : undefined);
    if (attack.status !== "value") return [];
    applicable = applicable.filter(({ card }) => {
      const candidate = context.cardsById.get(card.definitionId);
      return candidate?.cardType === "monster" && candidate.atk !== "?" && candidate.atk < attack.value;
    });
  }
  if (selection.distinctNames && distinctSelectionNames(context, applicable) < selection.count) return [];
  if (selection.sameName) {
    const counts = new Map<number, number>();
    for (const candidate of applicable) {
      const name = selectionName(context, candidate);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    applicable = applicable.filter(c => counts.get(selectionName(context, c))! >= selection.count);
  }
  if (selection.candidateWindow?.type !== "deck_top") return applicable;
  const count = numberSelections.get(selection.candidateWindow.countSelectionID);
  if (count === undefined) return applicable;
  return applicable.slice(0, count);
}

export function confirmsHand(selection: ChooseCardsSelection) {
  const type = selection.candidateWindow?.type;
  return type === "confirmed_opponent_hand" || type === "confirmed_self_hand";
}

export function cardChooser(selection: ChooseCardsSelection, actor: PlayerId) {
  return selection.chooser === "opponent" ? getOpponentPlayerId(actor) : actor;
}

export function resolveCardSelectionWithEvents(
  context: RuleContext,
  state: GameState,
  perspectivePlayerId: PlayerId,
  selection: ChooseCardsSelection,
  input: ChooseCardsInput,
  cause: EventCause,
  effectSource?: SelectionSource,
  numberSelections: ReadonlyMap<number, number> = new Map(),
  allowedCandidates?: readonly EffectCardSelectionReference[],
  maximum = selection.count,
): OperationResult<readonly EffectCardSelectionReference[]> {
  if (input.selectionID !== selection.selectionID) {
    throw new GameRuleError(
      "INVALID_EFFECT_SELECTION",
      `Expected selection ID ${selection.selectionID}, received ${input.selectionID}`,
    );
  }
  if (input.cardInstanceIds.length < selection.count || input.cardInstanceIds.length > maximum) {
    throw new GameRuleError(
      "INCORRECT_SELECTION_COUNT",
      `Expected ${selection.count}${maximum === selection.count ? "" : " to " + maximum} selected card(s), received ${input.cardInstanceIds.length}`,
    );
  }
  if (new Set(input.cardInstanceIds).size !== input.cardInstanceIds.length) {
    throw new GameRuleError(
      "DUPLICATE_CARD_SELECTION",
      "The same card instance cannot be selected more than once",
    );
  }

  const candidates = allowedCandidates ?? getCardSelectionCandidates(
    context, state, perspectivePlayerId, selection, effectSource, numberSelections,
  );
  const candidatesById = new Map(candidates.map((candidate) => [candidate.card.instanceId, candidate]));
  const value = input.cardInstanceIds.map((instanceId) => {
    const candidate = candidatesById.get(instanceId);
    if (candidate === undefined) {
      throw new GameRuleError(
        "INVALID_EFFECT_SELECTION",
        `Card instance is not a legal effect selection: ${instanceId}`,
      );
    }
    return candidate;
  });

  if (!matchesSelectionGroup(context, selection, value))
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Selected cards violate group constraints");
  const reveal = (cards: readonly EffectCardSelectionReference[]) => {
    if (!cards.length) return [];
    const { playerId, zone } = cards[0]!;
    if ((zone !== "hand" && zone !== "deck" && zone !== "extra_deck") ||
        cards.some(c => c.playerId !== playerId || c.zone !== zone)) {
      throw new GameRuleError("INVALID_EFFECT_SELECTION", "Revealed cards must belong to one revealable hidden zone");
    }
    return [createEventGroup([{
      type: "cards_revealed" as const, cause, playerId, zone,
      cards: cards.map(({ card }) => cardEventReference(card)),
    }])];
  };
  const revealGroups = selection.revealCandidates && !confirmsHand(selection) ? reveal(candidates) : [];
  return createOperationResult(value, [...revealGroups, createEventGroup(value.map((selected) => ({
    type: "card_selected",
    ...(selection.numericBound && selected.zone === "monster_zone"
      ? { comparisonAtk: currentSelectionAttack(context, state, selected) } : {}),
    cause,
    selectionId: selection.selectionID,
    disclosure: selection.disclosure === "public"
      ? { type: "public" as const }
      : { type: "selecting_player_only" as const, selectingPlayerId: cardChooser(selection, perspectivePlayerId) },
    card: {
      instanceId: selected.card.instanceId,
      zoneVersion: selected.card.zoneVersion,
      definitionId: selected.card.definitionId,
      ownerId: selected.card.ownerId,
    },
    location: {
      playerId: selected.playerId,
      zone: selected.zone,
      zoneIndex: selected.zoneIndex,
      ...(("position" in selected.card && selected.card.position === "face_down_defense" ||
        "presentation" in selected.card && selected.card.presentation === "face_down")
        ? { presentation: "face_down" as const } : {}),
    },
  }))), ...(selection.revealSelected ? reveal(value) : [])]);
}

function deckOrders(ids: readonly string[]): string[][] {
  if (ids.length === 0) return [[]];
  return ids.flatMap(id => deckOrders(ids.filter(other => other !== id)).map(rest => [id, ...rest]));
}

export function inspectedDeckOptions(selectionID: number, groups: readonly string[][],
  inspected: readonly { instanceId: string }[]): ResolutionEffectAction[][] {
  return groups.flatMap(cardInstanceIds => deckOrders(inspected.map(c => c.instanceId)
    .filter(id => !cardInstanceIds.includes(id))).map(remainingDeckOrder =>
    [{ type: "choose_cards" as const, selectionID, cardInstanceIds, remainingDeckOrder }]));
}
