import type { CardDefinition } from "../../domain/card.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import type { Players, PlayingGameState } from "../../domain/state.js";
import { locateCardObject, moveCardObject, type LocatedCardObject } from "../card-movement.js";
import type { RuleContext } from "../rules/context.js";
import type { EffectCardSelectionReference } from "./card-selection.js";
/** The preview and actual return must agree on the hidden destination and reset. */
export function returnsToExtraDeck(definition: CardDefinition | undefined, action: "return" | "add_to_hand" = "return") {
  // The existing linked selection contract still adds selected Fusion cards to the hand.
  return definition?.cardType === "monster" && (definition.monsterTraits.includes("xyz") ||
    action === "return" && (definition.monsterTraits.includes("fusion") || definition.monsterTraits.includes("synchro")));
}

export function locateReturningSource(players: Players, source: EffectCardSelectionReference | undefined,
  requirement?: "current_monster_zone") {
  if (source?.zone === "spell_trap_zone" && requirement === undefined) {
    const located = locateCardObject(players, { objectId: cardObjectIdOf(source.card), playerId: source.playerId,
      zone: source.zone, zoneIndex: source.zoneIndex });
    return located && "presentation" in located.card && located.card.presentation === "face_up" ? located : undefined;
  }
  if (source?.zone !== "monster_zone") return undefined;
  const ids = requirement === undefined ? [source.playerId] : [0, 1] as const;
  for (const playerId of ids) {
    const located = locateCardObject(players, { objectId: cardObjectIdOf(source.card), playerId,
      zone: "monster_zone", zoneIndex: source.zoneIndex });
    if (located !== undefined && "position" in located.card &&
        (requirement !== undefined || located.card.position !== "face_down_defense")) return located;
  }
  return undefined;
}
export function banishedInsteadOfReturning(source: LocatedCardObject) {
  return "banishOnLeave" in source.card && source.card.banishOnLeave;
}

/** Project only the return. Later choices use this state by result reference. */
export function previewSourceReturn(context: RuleContext, state: PlayingGameState,
  source: EffectCardSelectionReference | undefined, requirement?: "current_monster_zone") {
  const located = locateReturningSource(state.players, source, requirement);
  if (!located) return undefined;
  if (banishedInsteadOfReturning(located)) return "banished" as const;
  const ownerId = located.card.ownerId;
  const definition = context.cardsById.get(located.card.definitionId);
  const extra = returnsToExtraDeck(definition);
  const preview = moveCardObject(state.players, located, extra
    ? { playerId: ownerId, zone: "extra_deck", zoneIndex: (state.players[ownerId].extraDeck ?? []).length, presentation: "face_down" }
    : { playerId: ownerId, zone: "hand", zoneIndex: state.players[ownerId].hand.length }, extra ? { resetProperSummonState: true } : undefined);
  return { ...state, players: preview.players };
}
