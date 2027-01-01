import { fieldBaseStat } from "../../domain/monster-properties.js";
import { currentMonsterAtk, liveMonsterStatInputs } from "../../domain/monster-stat.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import { canTribute } from "../rules/summon.js";
import type { RuleContext } from "../rules/context.js";
import type { CostAction } from "../../domain/card.js";
import { equippedMonster } from "../../domain/equip.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import type { CostEffectAction } from "../../domain/input.js";
import type { MonsterInstance, PlayingGameState, PlayerId } from "../../domain/state.js";
import type { EventCause } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObjects, xyzCleanupEvents } from "../card-movement.js";
import { GameRuleError } from "../errors.js";
import { graveyardDestination } from "../graveyard.js";
import { createEventGroup, createOperationResult } from "../timeline.js";
import { currentLevel, hasLevel } from "../materials/level.js";

type SelectedTribute = Extract<CostAction, { card: { type: "monster_zone_selection" } }>["card"];

export function monsterTributeCostCandidates(context: RuleContext, state: PlayingGameState,
  playerId: PlayerId, selection: SelectedTribute, source?: CardObjectId, beforeCosts = state) {
  // A prior payment may already have released the source. Bind its definition before any cost.
  const player = beforeCosts.players[playerId];
  const excluded = selection.excludeSourceDefinition && source
    ? [...monsterSlots(player), ...player.hand, ...player.graveyard, ...player.spellTrapZone,
        ...player.banishedCards.flatMap(entry => entry.presentation === "face_up" ? [entry.card] : []), player.fieldZone].find(card => card && isSameCardObject(card, source) &&
        !("position" in card && card.position === "face_down_defense"))?.definitionId : undefined;
  if (selection.excludeSourceDefinition && excluded === undefined) return [];
  return monsterSlots(state.players[playerId]).flatMap(card => {
    if (!card || card.definitionId === excluded) return [];
    if (selection.excludeSource && (!source || isSameCardObject(card, source))) return [];
    if (!canTribute(context.cardsById, beforeCosts, playerId, card, "activation_cost")) return [];
    if (selection.normalSummoned && card.normalSummonProvenance?.form !== "summon") return [];
    if (selection.faceUpOnly && card.position === "face_down_defense") return [];
    if (selection.faceUpDefinitionId !== undefined &&
        (card.position === "face_down_defense" || card.definitionId !== selection.faceUpDefinitionId)) return [];
    if (selection.faceUpMinLevel === undefined && selection.faceUpLevel === undefined &&
        selection.trait === undefined && selection.attribute === undefined &&
        selection.race === undefined && selection.atkMax === undefined &&
        !selection.nonTokenNormal && selection.fieldId === undefined) return [card];
    const definition = context.cardsById.get(card.definitionId);
    if (definition?.cardType !== "monster") return [];
    if (selection.fieldId !== undefined && !definition.cardFields?.includes(selection.fieldId)) return [];
    if (selection.nonTokenNormal && (definition.token || !definition.monsterTraits.includes("normal"))) return [];
    if (selection.trait !== undefined && !definition.monsterTraits.includes(selection.trait)) return [];
    if (selection.faceUpMinLevel !== undefined || selection.faceUpLevel !== undefined) {
      if (card.position === "face_down_defense" || !hasLevel(definition)) return [];
      const level = currentLevel(card, definition.level);
      if (selection.faceUpMinLevel !== undefined && level < selection.faceUpMinLevel) return [];
      if (selection.faceUpLevel !== undefined && level !== selection.faceUpLevel) return [];
    }
    if (selection.race !== undefined && definition.race !== selection.race) return [];
    if (selection.attribute !== undefined && definition.attribute !== selection.attribute) return [];
    if (selection.atkMax !== undefined) {
      // Only the controller's tribute selection may inspect a set monster's base ATK here.
      // All cost selections share the board before the first payment.
      const host = beforeCosts === state ? card : monsterSlots(player).find(c => c && isSameCardObject(c, card));
      if (!host) return [];
      const atk = host.position === "face_down_defense" ? fieldBaseStat(definition.atk)
        : currentMonsterAtk(definition, host.statModifiers,
          liveMonsterStatInputs(context.cardsById, host, beforeCosts.players, playerId, beforeCosts.battleContinuation));
      if (atk > selection.atkMax) return [];
    }
    return [card];
  });
}

export function selfTributeCandidate(context: RuleContext, state: PlayingGameState,
  playerId: PlayerId, source: CardObjectId, beforeCosts = state) {
  return monsterSlots(state.players[playerId]).find(card =>
    card && card.position !== "face_down_defense" && isSameCardObject(card, source) &&
    canTribute(context.cardsById, beforeCosts, playerId, card, "activation_cost"));
}

export function equippedTributeCandidate(context: RuleContext, state: PlayingGameState,
  playerId: PlayerId, source: CardObjectId, beforeCosts = state) {
  const player = state.players[playerId];
  if (!player.spellTrapZone.some(card => card?.presentation === "face_up" && isSameCardObject(card, source))) return;
  const target = equippedMonster(state, source);
  return target && monsterSlots(player).find(card =>
    card && card.position !== "face_down_defense" && isSameCardObject(card, target) &&
    canTribute(context.cardsById, beforeCosts, playerId, card, "activation_cost"));
}

export function payMonsterTributeCost(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  action: Extract<CostAction, { actionType: "tribute" }>,
  source: CardObjectId, input: CostEffectAction | undefined, cause: EventCause, beforeCosts = state) {
  let selected;
  if (action.card.type === "effect_source") {
    selected = selfTributeCandidate(context, state, playerId, source, beforeCosts);
  } else if (action.card.type === "equipped_monster") {
    selected = equippedTributeCandidate(context, state, playerId, source, beforeCosts);
  } else {
    const { count, costID } = action.card;
    if (input?.type !== "tribute" || input.costID !== costID || input.cardInstanceIds.length !== count ||
        new Set(input.cardInstanceIds).size !== count)
      throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Tribute selection must match its declared count");
    const cards = monsterTributeCostCandidates(context, state, playerId, action.card, source, beforeCosts)
      .filter(card => input.cardInstanceIds.includes(card.instanceId));
    if (cards.length !== count)
      throw new GameRuleError("INVALID_EFFECT_SELECTION", "All tributes must be eligible in your monster zone");
    return tributeMonsters(context, state, playerId, cards, cause);
  }
  if (!selected) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Tribute cost card must be eligible in your monster zone");
  return tributeMonsters(context, state, playerId, [selected], cause);
}

function tributeMonsters(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  cards: readonly MonsterInstance[], cause: EventCause) {
  const { players, movements, cleanups } = moveCardObjects(state.players, cards.map(selected => ({
    source: { objectId: cardObjectIdOf(selected), playerId, zone: "monster_zone",
      zoneIndex: monsterSlots(state.players[playerId]).indexOf(selected) },
    destination: current => selected.banishOnLeave
      ? { playerId: selected.ownerId, zone: "banished", presentation: "face_up", banishReason: "effect_cost",
          zoneIndex: current[selected.ownerId].banishedCards.length }
      : graveyardDestination(current, selected, "monster_zone", context),
  })));
  const events = movements.map(movement => cardMovedEvent({ movement, cause, method: "tribute",
    movementCause: "effect_cost", disclosure: { type: "public" } }));
  events.push(...xyzCleanupEvents(cleanups));
  return createOperationResult({ ...state, players }, [createEventGroup(events)]);
}
