import { graveyardBanishProhibited, hasContinuousInfluence } from "../rules/continuous-influence.js";
import { counterReplacementResolver } from "./counter-replacement.js";
import { paySubstitution } from "./counter-substitution.js";
import { destroyDepletedSources } from "./counter-depletion.js";
import { collectAfterMoves } from "./continuous-counter-placement.js";
import { detachMaterial } from "../card-movement.js";
import { settleEquipment } from "../equip.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import { sourcePaymentZone, type MonsterEffectLocation } from "../../domain/monster-effect-location.js";
import { tryPayEffectSourceSendToGraveCost } from "./effect-source-send-to-grave-cost.js";
import { payMonsterTributeCost } from "./monster-tribute-cost.js";
import { observeAttackState } from "../rules/attack-eligibility.js";
import { paySelectedSendCost } from "./spell-trap-send-to-grave-cost.js";
import { isSameCardObject } from "../../domain/card-object.js";
import { cardEventReference, createEventGroup } from "../timeline.js";
import type { CardInstance, FinishedGameState, PlayerId, PlayingGameState } from "../../domain/state.js";
import type { ActivatedEffectDefinition } from "./activation-preparation.js";
import type { CostEffectAction } from "../../domain/input.js";
import type { EventCause, EventGroupDraft } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import type { RuleContext } from "../rules/context.js";
import { finishForZeroLifePoints } from "../rules/shared.js";
import { handCostCandidates, handRevealCandidates, payHandSendToGraveCost, payHandReturnToDeckCost } from "./hand-cost.js";
import { discardCardFromHand } from "./discard.js";
import { paySelectedHandDiscardCost, type HandSelectionDiscard } from "./discard-cost.js";
import { payDistributedCounters } from "./counter-distribution.js";
import { paySelfCounterCost } from "./self-counter-cost.js";
import { payLifePoints } from "./pay-life-points.js";
import { redirectsDeckSend, payDeckSelection } from "./deck-payment.js";
import { payDeckTopSendToGraveCost } from "./send-deck-top-to-grave.js";
import { graveyardBanishCandidates } from "./graveyard-banish-cost.js";
import { payFieldReturnCost } from "./field-return-cost.js";
import { banishCards, type CardToBanish } from "./banish.js";

type PaidCard = { costID: number; card: ReturnType<typeof cardEventReference> };

export type EffectCostResult =
  | {
      readonly status: "paid";
      readonly paidCards: readonly PaidCard[];
      readonly state: PlayingGameState;
      readonly eventGroups: readonly EventGroupDraft[];
      readonly sourcePresence: "must_remain" | "released_as_cost";
    }
  | {
      readonly status: "finished";
      readonly state: FinishedGameState;
      readonly eventGroups: readonly EventGroupDraft[];
      readonly sourcePresence: "must_remain" | "released_as_cost";
    };

export function applyEffectCosts(
  context: RuleContext,
  state: PlayingGameState,
  playerId: PlayerId,
  effect: ActivatedEffectDefinition & MonsterEffectLocation,
  source: CardInstance,
  selections: readonly CostEffectAction[],
  cause: EventCause,
): EffectCostResult {
  const paidCards: PaidCard[] = [];
  let paidState = state;
  const eventGroups: EventGroupDraft[] = [];
  const first = selections[0];
  const substitute = first?.type === "remove_counter" && first.substitute ? first : undefined;
  if (selections.some((choice, i) => i > 0 && choice.type === "remove_counter" && choice.substitute))
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Only the first choice can be a counter substitute");
  const replaced = substitute && effect.cost[substitute.costID];
  if (substitute && (replaced?.actionType !== "remove_counter" || replaced.card.type !== "effect_source"))
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Only a self counter cost can be replaced");
  let selectionIndex = substitute ? 1 : 0;
  let sourcePresence: "must_remain" | "released_as_cost" = "must_remain";

  let observedGroups = 0;
  const observe = () => {
    paidState = collectAfterMoves(context, settleEquipment(paidState, eventGroups, context, state), eventGroups, observedGroups);
    observedGroups = eventGroups.length;
    const result = observeAttackState(paidState, cause);
    paidState = result.value;
    eventGroups.push(...result.eventGroups);
  };

  for (const [index, action] of effect.cost.entries()) {
    if (action.actionType === "tribute") {
      const submitted = action.card.type === "monster_zone_selection" ? selections[selectionIndex++] : undefined;
      const result = payMonsterTributeCost(context, paidState, playerId, action, source, submitted, cause, state);
      if (action.card.type === "effect_source" || submitted?.cardInstanceIds.includes(source.instanceId)) {
        sourcePresence = "released_as_cost";
      }
      paidState = result.value;
      eventGroups.push(...result.eventGroups);
      observe();
      continue;
    }
    if (action.actionType === "reveal") {
      let revealed = source;
      if (action.card.type === "effect_source") {
        assertRevealSourceInHand(paidState, playerId, source);
      } else {
        const payment = selections[selectionIndex++];
        if (payment?.type !== "reveal" || payment.costID !== action.card.costID || payment.cardInstanceIds.length !== 1)
          throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Select one hand card to reveal");
        const selected = handRevealCandidates(context, paidState, playerId, action.card, source)
          .find(({ card }) => card.instanceId === payment.cardInstanceIds[0]);
        if (!selected) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Ineligible hand card for reveal");
        revealed = selected.card;
      }
      eventGroups.push(createEventGroup([{ type: "cards_revealed", cause,
        playerId, zone: "hand", cards: [cardEventReference(revealed)] }]));
      observe();
      continue;
    }
    if (action.actionType === "pay_life_points" || action.actionType === "remove_counter") {
      const result = action.actionType === "pay_life_points"
        ? payLifePoints(paidState.players, playerId, action.amount, cause)
        : action.amount === "all"
        ? payDistributedCounters(paidState.players, playerId, action, undefined, cause)
        : action.card.type === "counter_selection"
        ? payDistributedCounters(paidState.players, playerId, { ...action, card: action.card }, selections[selectionIndex++], cause)
        : substitute?.costID === index
        ? paySubstitution(context, paidState, playerId, source, action, substitute, cause)
        : paySelfCounterCost(paidState.players, playerId, source, action, cause);
      paidState = { ...paidState, players: result.value };
      eventGroups.push(...result.eventGroups);
      if (action.actionType === "remove_counter") {
        if ("costID" in action.card) {
          for (const group of result.eventGroups) for (const event of group.events) {
            if (event.type === "counters_removed") paidCards.push({ costID: action.card.costID, card: event.card });
          }
        }
        const effectId = substitute?.costID === index ? substitute.depletionReplacementEffectId : undefined;
        const replace = effectId === undefined ? undefined : counterReplacementResolver(context, effectId);
        const depletion = destroyDepletedSources(context, paidState, [result.eventGroups], replace);
        if (effectId !== undefined && !depletion.eventGroups.some(group => group.events.some(event =>
            event.type === "counters_removed" && event.replacementEffectId === effectId)))
          throw new GameRuleError("INVALID_EFFECT_SELECTION", "Unavailable substitute depletion replacement");
        paidState = depletion.value;
        eventGroups.push(...depletion.eventGroups);
      }
      observe();
      continue;
    }
    if (action.actionType === "return_to_owner_hand" || action.actionType === "return_to_owner_deck") {
      const payment = selections[selectionIndex++];
      const result = action.actionType === "return_to_owner_hand"
        ? payFieldReturnCost(context, paidState, playerId, action, payment, cause)
        : { ...payHandReturnToDeckCost(paidState, playerId, action.card, payment, cause), returned: undefined };
      if (result.returned) paidCards.push({ costID: action.card.costID, card: cardEventReference(result.returned) });
      if (payment?.cardInstanceIds.includes(source.instanceId)) sourcePresence = "released_as_cost";
      paidState = result.value;
      eventGroups.push(...result.eventGroups);
      observe();
      continue;
    }
    if (action.actionType === "banish") {
      if (action.card.type === "graveyard_selection" || action.card.type === "hand_selection") {
        const payment = selections[selectionIndex++];
        if (payment?.type !== "banish" || payment.costID !== action.card.costID ||
            payment.cardInstanceIds.length !== action.card.count)
          throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected a banishment payment");
        const candidates = action.card.type === "graveyard_selection"
          ? graveyardBanishCandidates(context, paidState, playerId, action.card, source)
          : handCostCandidates(context, paidState, playerId, action.card, source).map(({ card, zoneIndex }) => ({
              card, sourcePlayerId: playerId, sourceZone: "hand", sourceZoneIndex: zoneIndex,
              presentation: action.presentation, banishReason: "effect_cost",
            } as const));
        const selected: CardToBanish[] = candidates
          .filter(({ card }) => payment.cardInstanceIds.includes(card.instanceId));
        if (selected.length !== action.card.count)
          throw new GameRuleError("INVALID_EFFECT_SELECTION", "Select distinct eligible cards for banishment");
        if (action.card.type === "graveyard_selection" && action.card.withSource) {
          const graveyard = paidState.players[playerId].graveyard;
          const sourceZoneIndex = graveyard.findIndex(card => isSameCardObject(card, source));
          const card = graveyard[sourceZoneIndex];
          if (!card) throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Missing graveyard cost source");
          selected.push({ card, sourceZoneIndex, sourcePlayerId: playerId, sourceZone: "graveyard",
            presentation: "face_up", banishReason: "effect_cost" });
          selected.sort((a, b) => a.sourceZoneIndex - b.sourceZoneIndex);
        }
        const result = banishCards(paidState.players, selected, playerId, cause);
        for (const { card } of selected) paidCards.push({ costID: action.card.costID, card: cardEventReference(card) });
        if (selected.some(({ card }) => isSameCardObject(card, source))) sourcePresence = "released_as_cost";
        paidState = { ...paidState, players: result.value };
        eventGroups.push(...result.eventGroups);
        observe();
        continue;
      }
      const sourcePlayer = paidState.players[playerId];
      if (action.card.type === "deck_top") {
        if (sourcePlayer.deck.length < action.card.count) {
          throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Insufficient cards for deck top banish cost");
        }
        const result = banishCards(paidState.players, sourcePlayer.deck.slice(0, action.card.count)
          .map((card, sourceZoneIndex) => ({
            card, sourcePlayerId: playerId, sourceZone: "deck", sourceZoneIndex,
            presentation: action.presentation, banishReason: "effect_cost",
          })), playerId, cause, "ordered");
        paidState = { ...paidState, players: result.value };
        eventGroups.push(...result.eventGroups);
        observe();
        continue;
      }
      const sourceZone = sourcePaymentZone(action, effect) ?? "graveyard";
      if (sourceZone === "graveyard" && graveyardBanishProhibited(context, paidState, playerId))
        throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Cannot banish the effect source from the graveyard");
      const cards = sourceZone === "monster_zone" ? monsterSlots(sourcePlayer) : sourcePlayer[sourceZone];
      const sourceZoneIndex = cards.findIndex(card => card && isSameCardObject(card, source));
      const card = cards[sourceZoneIndex];
      if (!card) throw new GameRuleError("BANISH_CARD_NOT_IN_SOURCE", "Missing effect source at its payment location");
      const result = banishCards(paidState.players, [{
        card, sourcePlayerId: playerId, sourceZone, sourceZoneIndex,
        presentation: action.presentation, banishReason: "effect_cost",
      }], playerId, cause);
      paidState = { ...paidState, players: result.value };
      eventGroups.push(...result.eventGroups);
      sourcePresence = "released_as_cost";
      observe();
      continue;
    }
    if (action.actionType === "send_to_grave") {
      if (action.card.type === "deck_top") {
        if (redirectsDeckSend(context, paidState))
          throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Deck cards cannot reach the graveyard");
        const result = payDeckTopSendToGraveCost(paidState.players, playerId, action.card.count, cause);
        paidState = { ...paidState, players: result.value };
        eventGroups.push(...result.eventGroups);
        observe();
        continue;
      }
      const selection = selections[selectionIndex];
      if (action.card.type === "xyz_material_selection") {
        const result = selection?.type === "send_to_grave" && selection.costID === action.card.costID &&
          selection.cardInstanceIds.length === 1 && detachMaterial(paidState.players, playerId, selection.cardInstanceIds[0]!, cause,
            action.card.host ? source : undefined);
        if (!result) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Select one attached material from your face-up Xyz monster");
        selectionIndex++;
        paidState = { ...paidState, players: result.players };
        eventGroups.push(createEventGroup(result.events));
        observe();
        continue;
      }
      const result = action.card.type === "effect_source"
        ? tryPayEffectSourceSendToGraveCost(context, paidState, playerId, source, effect, cause)
        : action.card.type === "deck_selection"
        ? payDeckSelection(context, paidState, playerId, action.card, selection, cause)
        : action.card.type === "hand_selection"
        ? payHandSendToGraveCost(context, paidState, playerId, action.card, source, selection, cause)
        : paySelectedSendCost(context, paidState, playerId, action.card, source, selection, cause);
      if (!result) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Source payment requires the same available object");
      if (action.card.type === "effect_source" || action.card.type === "hand_selection" && action.card.withSource ||
          selection?.cardInstanceIds.includes(source.instanceId))
        sourcePresence = "released_as_cost";
      if (action.card.type === "hand_or_field_selection" && action.card.count !== 1) {
        for (const group of result.eventGroups) for (const move of group.events)
          if (move.type === "card_moved" && move.movementCause === "effect_cost")
            paidCards.push({ costID: action.card.costID, card: { ...move.card, zoneVersion: move.fromObject.objectId.zoneVersion } });
      }
      if (action.card.type !== "effect_source") selectionIndex += 1;
      paidState = result.value;
      eventGroups.push(...result.eventGroups);
      observe();
      continue;
    }
    const banishDiscard = ([0, 1] as const).some(id => hasContinuousInfluence(context, paidState, id,
      op => op.type === "banish_discard_cost_instead_of_grave"));
    if (action.requiresGraveyard && banishDiscard)
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Discard cost must reach the graveyard");
    if (action.card.type === "effect_source") {
      if (!paidState.players[playerId].hand.some(card => isSameCardObject(card, source)))
        throw new GameRuleError("CARD_NOT_IN_HAND", "Discard requires the same hand source object");
      const result = discardCardFromHand(paidState.players, playerId, source.instanceId, cause, banishDiscard);
      paidState = { ...paidState, players: result.value };
      eventGroups.push(...result.eventGroups);
      sourcePresence = "released_as_cost";
      observe();
      continue;
    }
    const submitted = selections[selectionIndex];
    if (submitted === undefined) {
      throw new GameRuleError("EFFECT_SELECTION_MISMATCH", `Missing selection for cost ID ${action.card.costID}`);
    }
    if (submitted.cardInstanceIds.includes(source.instanceId)) sourcePresence = "released_as_cost";
    const result = paySelectedHandDiscardCost(
      context, paidState, playerId, action as HandSelectionDiscard, submitted, cause, banishDiscard,
    );
    paidState = result.value;
    eventGroups.push(...result.eventGroups);
    selectionIndex += 1;
    observe();
  }
  if (selectionIndex !== selections.length) {
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Unexpected effect cost selection");
  }

  const finished = finishForZeroLifePoints(state, paidState.players, cause);
  if (finished !== null) {
    return {
      status: "finished",
      state: finished.value,
      eventGroups: [...eventGroups, ...finished.eventGroups],
      sourcePresence,
    };
  }
  return { status: "paid", paidCards, state: paidState, eventGroups, sourcePresence };
}

export function assertRevealSourceInHand(state: PlayingGameState, playerId: PlayerId, source: CardInstance): void {
  if (!state.players[playerId].hand.some((card) => isSameCardObject(card, source))) {
    throw new GameRuleError("CARD_NOT_IN_HAND", "Reveal cost requires the same hand source object");
  }
}
