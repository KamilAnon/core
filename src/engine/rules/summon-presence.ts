import { monsterZoneDefinition } from "../../domain/monster-properties.js";
import type { MonsterCardDefinition } from "../../domain/card.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import { activeContinuousEffects, currentMonsterAttributes, faceUpMonsterRace } from "./continuous-influence.js";
import type { RuleContext } from "./context.js";
import { controlsFaceUpCard } from "./face-up-card.js";

// Read only the receiving field at this step. Earlier successes already occupy their slots.
export function conflictsWithSummonPresence(context: RuleContext, state: PlayingGameState,
  playerId: PlayerId, incoming: MonsterCardDefinition) {
  const players = [0, 1] as const;
  for (const id of players) {
    for (const { effect: { influence } } of activeContinuousEffects(context, state, id)) {
      const byRace = influence.type === "limit_face_up_monsters" && influence.mode === "one_per_race";
      const exemptAttribute = influence.type === "limit_special_summon_outside_attribute" &&
        incoming.attribute !== influence.attribute &&
        players.some(p => controlsFaceUpCard(state.players[p], influence.whileFaceUpCardId))
        ? influence.attribute : undefined;
      if (!byRace && !exemptAttribute) continue;
      for (const card of monsterSlots(state.players[playerId])) {
        if (!card || card.position === "face_down_defense") continue;
        const current = monsterZoneDefinition(context.cardsById.get(card.definitionId));
        if (current?.cardType !== "monster") continue;
        if (byRace && incoming.race && faceUpMonsterRace(context, state, current, card) === incoming.race) return true;
        if (exemptAttribute && !currentMonsterAttributes(context, state, playerId, card, current).includes(exemptAttribute)) return true;
      }
    }
  }
  return false;
}
