import { z } from "zod";

export const cardMovementMethodSchema = z.enum([
  "move",
  "discard",
  "destroy",
  "tribute",
]);

export type CardMovementMethod = z.infer<typeof cardMovementMethodSchema>;

export const cardMovementCauseSchema = z.enum([
  "card_activation",
  "effect_cost",
  "effect_resolution",
  "battle",
  "summon_procedure",
  "rule",
]);

export type CardMovementCause = z.infer<typeof cardMovementCauseSchema>;

/** The movement already identifies the discarder and the resolving Link's activation. */
export function validRandomHandDiscard(event: {
  readonly randomlySelectedBy?: number | undefined;
  readonly method: CardMovementMethod;
  readonly movementCause: CardMovementCause;
  readonly fromObject: { readonly zone: string; readonly playerId: number };
  readonly toObject: { readonly zone: string };
  readonly cause: object;
}): boolean {
  return event.randomlySelectedBy === undefined || (
    event.method === "discard" && event.movementCause === "effect_resolution" &&
    event.fromObject.zone === "hand" && event.toObject.zone === "graveyard" &&
    event.randomlySelectedBy !== event.fromObject.playerId &&
    "source" in event.cause && event.cause.source === "effect_resolution" &&
    "activatingPlayerId" in event.cause
  );
}
