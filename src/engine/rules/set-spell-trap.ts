import { entryProhibited } from "./continuous-influence.js";
import type { SetSpellTrapInput } from "../../domain/input.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import { GameRuleError } from "../errors.js";
import { cardEventReference, createEventGroup, createOperationResult, eventCause } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { phaseAllows } from "./phase-capabilities.js";

export function applySetSpellTrapRule(
  context: RuleContext,
  state: PlayingGameState,
  input: SetSpellTrapInput,
): OperationResult<PlayingGameState> {
  if (!phaseAllows(state.phase, "activate_spell")) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Cards can only be set during a Main Phase");
  }
  const result = placeSpellTrapFromZone(context, state, input, eventCause(input), "rule");
  return { ...result, value: { ...result.value, completedActionCount: state.completedActionCount + 1 } };
}

export function placeSpellTrapFromZone(
  context: RuleContext, state: PlayingGameState, input: Omit<SetSpellTrapInput, "type">,
  cause: EventCause, movementCause: "rule" | "effect_resolution",
  destinationId = input.playerId,
  sourceZone: "hand" | "deck" = "hand",
  presentation: "face_down" | "face_up" = "face_down",
): OperationResult<PlayingGameState> {
  const player = state.players[input.playerId];
  const sourceIndex = player[sourceZone].findIndex(({ instanceId }) => instanceId === input.cardInstanceId);
  const card = player[sourceZone][sourceIndex];
  if (card === undefined) {
    if (sourceZone === "deck") throw new GameRuleError("INVALID_EFFECT_SELECTION", "Card left the Deck");
    throw new GameRuleError("CARD_NOT_IN_HAND", `Card is not in player ${input.playerId}'s hand`);
  }
  if (entryProhibited(context, state, card.definitionId))
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "A declaration prevents setting this card");
  const definition = context.cardsById.get(card.definitionId);
  if (definition === undefined) {
    throw new GameRuleError("UNKNOWN_CARD_DEFINITION", `Unknown card definition: ${card.definitionId}`);
  }
  if (definition.cardType !== "spell" && definition.cardType !== "trap") {
    throw new GameRuleError("CARD_NOT_SPELL", "Only supported spell/trap cards can currently be set");
  }
  if (definition.cardType === "spell" && definition.spellType === "field") {
    throw new GameRuleError("CARD_NOT_SPELL", "Field Spells must be set in the Field Zone");
  }
  if (!Number.isInteger(input.zoneIndex) || input.zoneIndex < 0 ||
      input.zoneIndex >= context.ruleset.zones.spellTrap.slots) {
    throw new GameRuleError("ZONE_INDEX_OUT_OF_RANGE", `Invalid spell/trap-zone index: ${input.zoneIndex}`);
  }
  if (state.players[destinationId].spellTrapZone[input.zoneIndex] !== null) {
    throw new GameRuleError("SPELL_TRAP_ZONE_OCCUPIED", `Spell/trap zone ${input.zoneIndex} is occupied`);
  }
  const movement = moveCardObject(state.players, {
    objectId: cardObjectIdOf(card), playerId: input.playerId, zone: sourceZone, zoneIndex: sourceIndex,
  }, {
    playerId: destinationId, zone: "spell_trap_zone", zoneIndex: input.zoneIndex,
    presentation, ...(presentation === "face_down" && { setAtTurnNumber: state.turnNumber }),
  });
  const moved = createEventGroup([cardMovedEvent({
    movement: movement.movement, cause, method: "move", movementCause, toPresentation: presentation,
  })]);
  if (presentation === "face_up") return createOperationResult({ ...state, players: movement.players }, [moved]);
  const placed = movement.movement.toObject.card;
  return createOperationResult(
    { ...state, players: movement.players },
    [moved, createEventGroup([{
      type: "card_set", cause, card: cardEventReference(placed), playerId: destinationId,
      zone: "spell_trap_zone", zoneIndex: input.zoneIndex, setAtTurnNumber: state.turnNumber,
    }])],
  );
}
