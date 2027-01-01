import type { ResolutionEffectAction } from "../../domain/input.js";
import { getSpecialSummonEligibility } from "./special-summon.js";
import type { PlayerState, PlayingGameState, PlayerId } from "../../domain/state.js";
import { compileFusionRecipe, materialCandidate } from "../materials/compile.js";
import { enumerate } from "../materials/matching.js";
import type { RuleContext } from "../rules/context.js";

/** A reveal needs a complete recipe in the Deck, but no summon permission or free zone. */
export function* revealRecipes(context: RuleContext, player: PlayerState) {
  const pool = player.deck.flatMap((card, zoneIndex) => {
    const definition = context.cardsById.get(card.definitionId);
    return definition?.cardType === "monster" ? [{
      ...materialCandidate(card, definition, "fusion_summon"), card, zoneIndex,
      zone: "deck" as const, playerId: player.id,
    }] : [];
  }).sort((a, b) => a.card.instanceId.localeCompare(b.card.instanceId));
  for (const { card, presentation } of player.extraDeck ?? []) {
    if (presentation !== "face_down" || card.ownerId !== player.id) continue;
    const definition = context.cardsById.get(card.definitionId);
    if (definition?.cardType !== "monster" || !definition.fusionMaterials) continue;
    const recipe = compileFusionRecipe(definition.fusionMaterials);
    for (const selected of enumerate({ recipe, pool, picked: [] })) {
      const answers: ResolutionEffectAction[] = [
        { type: "choose_cards", selectionID: 0, cardInstanceIds: [card.instanceId] },
        { type: "choose_cards", selectionID: 1, cardInstanceIds: selected.map(c => c.card.instanceId) },
      ];
      yield { card, selected, answers };
    }
  }
}

// Names use definition identity, not the previously revealed physical card.
export function* revealedFusionOptions(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  nameId: number | undefined) {
  if (nameId === undefined) return;
  for (const [index, { card, presentation }] of (state.players[playerId].extraDeck ?? []).entries()) {
    if (presentation !== "face_down" || card.definitionId !== nameId || card.ownerId !== playerId) continue;
    const definition = context.cardsById.get(nameId);
    if (definition?.cardType !== "monster" || !definition.monsterTraits.includes("fusion")) continue;
    const target = { card, playerId, zone: "extra_deck" as const, zoneIndex: index, extraDeckPresentation: presentation };
    const eligible = getSpecialSummonEligibility(context, state, playerId, target, "fusion_summon");
    if (!eligible.allowed) continue;
    for (const zoneIndex of eligible.zoneIndices) for (const position of ["attack", "face_up_defense"] as const) {
      const answers: ResolutionEffectAction[] = [
        { type: "choose_cards", selectionID: 0, cardInstanceIds: [card.instanceId] },
        { type: "choose_zone", zone: "monster_zone", zoneIndex },
        { type: "choose_position", position },
      ];
      yield { answers, summon: { target, receivingPlayerId: playerId, summonMethod: "fusion_summon" as const,
        zoneIndex, position } };
    }
  }
}
