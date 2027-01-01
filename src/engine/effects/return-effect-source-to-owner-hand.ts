import { monsterSlots } from "../../domain/monster-zones.js";
import type { RuleContext } from "../rules/context.js";
import { banishedInsteadOfReturning, locateReturningSource } from "./source-return-planning.js";
import { returnLocatedCard } from "./return-to-owner.js";
import type { Players } from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { createEventGroup, createOperationResult } from "../timeline.js";
import type { EffectCardSelectionReference } from "./card-selection.js";

export function returnEffectSourceToOwnerHand(
  players: Players,
  effectSource: EffectCardSelectionReference | undefined,
  cause: EventCause,
  sourceRequirement?: "current_monster_zone",
  context?: Pick<RuleContext, "cardsById">,
): OperationResult<Players> & { readonly succeeded: boolean } {
  const located = locateReturningSource(players, effectSource, sourceRequirement);
  if (located === undefined) {
    return { ...createOperationResult(players, [createEventGroup([{
      type: "effect_not_applied",
      cause,
      actionType: "return_to_owner_hand",
      reason: effectSource?.zone === "monster_zone" && sourceRequirement === undefined &&
        monsterSlots(players[effectSource.playerId]).some(c => c?.instanceId === effectSource.card.instanceId &&
          c.zoneVersion === effectSource.card.zoneVersion && c.position === "face_down_defense")
        ? "source_location_mismatch" : "source_missing",
    }])]), succeeded: false };
  }
  return { ...returnLocatedCard(players, located, cause, "hand", context), succeeded: !banishedInsteadOfReturning(located) };
}
