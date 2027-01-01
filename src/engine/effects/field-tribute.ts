import { monsterSlots } from "../../domain/monster-zones.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { DomainEventDraft } from "../../domain/timeline.js";
import type { RuleContext } from "../rules/context.js";
import { canTribute } from "../rules/summon.js";

export function fieldTributeCandidates(context: RuleContext, state: PlayingGameState) {
  return ([0, 1] as const).flatMap(playerId =>
    monsterSlots(state.players[playerId]).flatMap((card, zoneIndex) =>
      card && card.position !== "face_down_defense" && canTribute(context.cardsById, state, playerId, card, "effect_resolution")
        ? [{ playerId, zone: "monster_zone" as const, zoneIndex, card }] : []));
}

// Count releases even when the destination changes or a token disappears.
// Only the movement of the released monster contributes, never detached materials.
export function fieldTributeResult(context: Pick<RuleContext, "cardsById">, events: readonly DomainEventDraft[]) {
  let atk = 0, def = 0, succeeded = false;
  for (const event of events) {
    if (event.type !== "card_moved" || event.method !== "tribute") continue;
    succeeded = true;
    const definition = context.cardsById.get(event.card.definitionId);
    if (definition?.cardType !== "monster") continue;
    if (typeof definition.atk === "number") atk += definition.atk;
    if (typeof definition.def === "number") def += definition.def;
  }
  return succeeded ? { succeeded: true as const, statAmounts: {
    atk: { actual: atk }, def: { actual: def },
  } } : { succeeded: false as const };
}
