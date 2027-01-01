import { currentGraveyardName } from "../../domain/graveyard-name.js";
import { graveyardBanishProhibited } from "../rules/continuous-influence.js";
import type { CostAction } from "../../domain/card.js";
import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { RuleContext } from "../rules/context.js";
import type { CardToBanish } from "./banish.js";

type Selection = Extract<CostAction, { card: { type: "graveyard_selection" } }>["card"];

export function graveyardBanishCandidates(context: RuleContext, state: PlayingGameState,
  playerId: PlayerId, selection: Selection, source?: CardObjectId): CardToBanish[] {
  if (graveyardBanishProhibited(context, state, playerId)) return [];
  return state.players[playerId].graveyard.flatMap((card, sourceZoneIndex) => {
    if ((selection.excludeSource || selection.withSource) && (!source || isSameCardObject(card, source))) return [];
    if (selection.currentNameIds || selection.cardTypes || selection.fieldId !== undefined || selection.race || selection.attribute) {
      const definition = context.cardsById.get(card.definitionId);
      // Existing series-only declarations select monsters.
      if (!definition || !(selection.cardTypes ?? ["monster"]).includes(definition.cardType)) return [];
      if (selection.currentNameIds && !selection.currentNameIds.includes(currentGraveyardName(context.cardsById, card))) return [];
      if (selection.fieldId !== undefined && !definition.cardFields?.includes(selection.fieldId)) return [];
      if (selection.race && (definition.cardType !== "monster" || definition.race !== selection.race)) return [];
      if (selection.attribute && (definition.cardType !== "monster" || definition.attribute !== selection.attribute)) return [];
    }
    return [{ card, sourceZoneIndex, sourcePlayerId: playerId, sourceZone: "graveyard",
      presentation: "face_up", banishReason: "effect_cost" }];
  });
}
