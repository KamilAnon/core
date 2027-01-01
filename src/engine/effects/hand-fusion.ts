import { deckAccess, mergeDeckAccessResults, type DeckAccessResult } from "../../domain/deck-access.js";
import { isInitialExtraDeckMonster } from "../../domain/card.js";
import { monsterAt } from "../../domain/monster-zones.js";
import { isSameCardObject } from "../../domain/card-object.js";
import { materialResolutionSchema, type ResolutionEffectAction } from "../../domain/input.js";
import type { CardInstance, PlayerId, PlayingGameState, SpecialSummonPosition } from "../../domain/state.js";
import type { EventCause } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObjects, xyzCleanupEvents } from "../card-movement.js";
import { graveyardDestination } from "../graveyard.js";
import { GameRuleError } from "../errors.js";
import { eligibleFusionRecipe } from "../materials/compile.js";
import { exactFusionSelection, hasFusionSelection, liveFusionQuery, type FusionAction, type FusionBlocker } from "../materials/fusion.js";
import type { RuleContext } from "../rules/context.js";
import { cardEventReference, createEventGroup, type GroupedState, type PlayingStateCopy } from "../timeline.js";
import { getSpecialSummonSourceEligibility } from "./special-summon.js";

type FusionTarget = {
  card: CardInstance;
  zoneIndex: number;
  playerId: PlayerId;
  zone: "extra_deck";
  extraDeckPresentation: "face_down";
};

/** Check the target first, then require space after the chosen materials leave. */
export function* fusionTargets(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  action: FusionAction, blocked?: FusionBlocker) {
  const { extraDeck = [] } = state.players[playerId];
  for (const [zoneIndex, { card, presentation }] of extraDeck.entries()) {
    if (presentation !== "face_down" || card.ownerId !== playerId) continue;
    const definition = context.cardsById.get(card.definitionId);
    if (!definition) throw new Error("Missing Extra Deck definition");
    if (definition.cardType !== "monster") continue;
    const requirements = eligibleFusionRecipe(definition, action);
    if (!requirements) continue;
    const target: FusionTarget = { card, zoneIndex, playerId, zone: "extra_deck" as const, extraDeckPresentation: presentation };
    const query = liveFusionQuery(context, state, playerId, requirements, action, blocked);
    if (getSpecialSummonSourceEligibility(context, state, playerId, target, "fusion_summon").allowed &&
        hasFusionSelection(...query)) {
      yield { target, query };
    }
  }
}

function invalid() {
  return new GameRuleError("INVALID_EFFECT_SELECTION", "Expected one complete current Fusion Summon");
}

type FusionMaterials = GroupedState<PlayingStateCopy> & {
  deckAccess: DeckAccessResult;
  materialCount: number;
  summon: {
    target: FusionTarget;
    receivingPlayerId: PlayerId;
    summonMethod: "fusion_summon";
    sameNameFusionMaterial: boolean;
    zoneIndex: number;
    position: SpecialSummonPosition;
  };
};

export function useFusionMaterials(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  action: FusionAction, selections: readonly ResolutionEffectAction[], cause: EventCause, blocked: FusionBlocker): FusionMaterials | undefined {
  const targets = fusionTargets(context, state, playerId, action, blocked);
  if (!selections.length && targets.next().done) return undefined;
  const parsed = materialResolutionSchema.safeParse(selections);
  if (!parsed.success) throw invalid();
  const [monster, materials, destination, position] = parsed.data;
  for (const { target, query } of targets) {
    if (!isSameCardObject(target.card, {
      instanceId: monster.cardInstanceIds[0]!, zoneVersion: monster.zoneVersions[0]!,
    })) continue;
    const picked = materials.cardInstanceIds.map((instanceId, i) => ({ instanceId, zoneVersion: materials.zoneVersions[i]! }));
    const result = exactFusionSelection(...query, picked);
    if (!result?.landings.some(l => l.zoneIndex === destination.zoneIndex && l.position === position.position) ||
        !result.selected.every(({ card }, i) => isSameCardObject(card, picked[i]!))) throw invalid();

    const choices = [target, ...result.selected];
    const presentation = (controller: PlayerId, index: number) => monsterAt(state.players[controller], index)!.position === "face_down_defense"
      ? "face_down" as const : "face_up" as const;
    const selected = choices.map(choice => {
      const { card, zone, zoneIndex } = choice;
      return {
        type: "card_selected" as const, cause, card: cardEventReference(card), selectionId: zone === "extra_deck" ? 0 : 1,
        ...(choice.zone !== "extra_deck" && choice.currentNameId !== undefined &&
          { materialNameId: choice.currentNameId }),
        ...(choice.zone === "monster_zone" && choice.currentAttributes &&
          { materialAttributes: choice.currentAttributes }),
        ...(choice.zone === "monster_zone" && choice.currentAtk !== undefined &&
          { materialAtk: choice.currentAtk }),
        ...(choice.zone === "monster_zone" && choice.originalAtk !== undefined &&
          { materialOriginalAtk: choice.originalAtk }),
        location: { playerId: choice.playerId, zone, zoneIndex,
          ...(zone === "monster_zone" && { presentation: presentation(choice.playerId, zoneIndex) }),
          ...(zone === "banished" && { presentation: "face_up" as const }) },
        disclosure: { type: "selecting_player_only" as const, selectingPlayerId: playerId },
      };
    });
    const { players, movements, cleanups } = moveCardObjects(state.players, result.selected.map(({ id, card, zone, zoneIndex, playerId: controller }) => {
      const owner = card.ownerId;
      const source = { objectId: id, playerId: controller, zone, zoneIndex };
      if (action.materialDestination === "banished" || zone === "monster_zone" && monsterAt(state.players[controller], zoneIndex)?.banishOnLeave)
        return { source, destination: current => ({ playerId: owner, zone: "banished", zoneIndex: current[owner].banishedCards.length,
          presentation: "face_up", banishReason: "effect_resolution" }) };
      if (action.materialDestination === "deck") {
        const definition = context.cardsById.get(card.definitionId);
        const extra = definition?.cardType === "monster" && isInitialExtraDeckMonster(definition);
        return { source, resetProperSummonState: true, destination: current => extra
          ? { playerId: owner, zone: "extra_deck", zoneIndex: current[owner].extraDeck?.length ?? 0, presentation: "face_down" }
          : { playerId: owner, zone: "deck", zoneIndex: current[owner].deck.length } };
      }
      return { source, destination: current => graveyardDestination(current, card, zone, context) };
    }));
    const moves = movements.map(movement => cardMovedEvent({ movement, cause, method: "move",
      ...(movement.fromObject.zone === "monster_zone" ? { fromPresentation: presentation(movement.fromObject.playerId, movement.fromObject.zoneIndex) } : {}),
      movementCause: "effect_resolution", disclosure: { type: "public" } }));
    moves.push(...xyzCleanupEvents(cleanups));
    const decks = moves.flatMap(m => m.toObject.zone === "deck" ? [m.toObject.playerId] : []);
    const materialDecks = moves.flatMap(m => m.fromObject.zone === "deck" ? [m.fromObject.playerId] : []);
    return { deckAccess: mergeDeckAccessResults([
      deckAccess(action.materialDestination === "deck" ? "randomized" : "ordered", decks),
      deckAccess("randomized", materialDecks),
    ]), materialCount: result.selected.length,
      state: { ...state, players }, groups: [createEventGroup(selected), createEventGroup(moves)],
      summon: { target, receivingPlayerId: playerId, summonMethod: "fusion_summon" as const,
        sameNameFusionMaterial: result.selected.some(m => (m.currentNameId ?? m.definitionId) === target.card.definitionId),
        zoneIndex: destination.zoneIndex, position: position.position } };
  }
  throw invalid();
}
