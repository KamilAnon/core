import { entryProhibited } from "./continuous-influence.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import type { SetFieldSpellInput } from "../../domain/input.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { EventCause, TimelineTransitionResult } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import { GameRuleError } from "../errors.js";
import { cardEventReference, createEventGroup, createRuleTimingBuilder, eventCause } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { phaseAllows } from "./phase-capabilities.js";

export function applySetFieldSpellRule(
  context: RuleContext,
  state: PlayingGameState,
  input: SetFieldSpellInput,
): TimelineTransitionResult<PlayingGameState> {
  if (!phaseAllows(state.phase, "activate_spell")) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Field Spells can only be set during a Main Phase");
  }
  const result = setFieldFromHand(context, state, input, eventCause(input), "rule");
  return { ...result, value: { ...result.value, completedActionCount: state.completedActionCount + 1 } };
}

export function setFieldFromHand(
  context: RuleContext, state: PlayingGameState, input: Omit<SetFieldSpellInput, "type">,
  cause: EventCause, movementCause: "rule" | "effect_resolution",
  destinationId = input.playerId,
): TimelineTransitionResult<PlayingGameState> {
  const player = state.players[input.playerId];
  const handIndex = player.hand.findIndex(({ instanceId }) => instanceId === input.cardInstanceId);
  const card = player.hand[handIndex];
  if (card === undefined) {
    throw new GameRuleError("CARD_NOT_IN_HAND", `Card is not in player ${input.playerId}'s hand`);
  }
  if (entryProhibited(context, state, card.definitionId))
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "A declaration prevents setting this card");
  const definition = context.cardsById.get(card.definitionId);
  if (definition === undefined) {
    throw new GameRuleError("UNKNOWN_CARD_DEFINITION", `Unknown card definition: ${card.definitionId}`);
  }
  if (definition.cardType !== "spell" || definition.spellType !== "field") {
    throw new GameRuleError("CARD_NOT_SPELL", "Only Field Spells can be set in the Field Zone");
  }
  const builder = createRuleTimingBuilder(context);
  let players = state.players;
  const oldField = state.players[destinationId].fieldZone;
  if (oldField !== undefined && oldField !== null) {
    const removed = moveCardObject(players, {
      objectId: cardObjectIdOf(oldField), playerId: destinationId,
      zone: "field_zone", zoneIndex: 0,
    }, {
      playerId: oldField.ownerId, zone: "graveyard",
      zoneIndex: players[oldField.ownerId].graveyard.length,
    });
    players = removed.players;
    builder.appendEventGroup(createEventGroup([cardMovedEvent({
      movement: removed.movement, cause, method: "move", movementCause: "rule",
      fromPresentation: oldField.presentation ?? "face_up",
    })]));
    builder.closeTimingPoint("field_replacement_completed", { ...state, players });
  }
  const movement = moveCardObject(players, {
    objectId: cardObjectIdOf(card), playerId: input.playerId, zone: "hand", zoneIndex: handIndex,
  }, {
    playerId: destinationId, zone: "field_zone", zoneIndex: 0,
    presentation: "face_down", setAtTurnNumber: state.turnNumber,
  });
  const placed = movement.movement.toObject.card;
  builder.appendEventGroup(createEventGroup([cardMovedEvent({
    movement: movement.movement, cause, method: "move", movementCause,
    toPresentation: "face_down",
  })]));
  builder.appendEventGroup(createEventGroup([{
    type: "card_set", cause, card: cardEventReference(placed), playerId: destinationId,
    zone: "field_zone", zoneIndex: 0, setAtTurnNumber: state.turnNumber,
  }]));
  builder.closeTimingPoint("action_completed");
  return {
    value: { ...state, players: movement.players },
    timingPoints: builder.takeClosedTimingPoints(),
  };
}
