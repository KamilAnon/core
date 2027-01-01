import { hasNormalGeminiIdentity } from "../rules/continuous-influence.js";
import { monsterCounterQualificationNegated } from "./counter-negation.js";
import { counterCount, hasCounterGrant, recipientCounterType, placementAmount, qualifiesForCounter, requiresCounterQualification } from "../../domain/card-counters.js";
import type { CardInState } from "../../domain/card-filter.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { monsterAt, monsterSlots } from "../../domain/monster-zones.js";
import type { GameState, PlayerId, PlayingGameState } from "../../domain/state.js";
import type { RuleContext } from "../rules/context.js";

/** Normal identity suppresses a Gemini's own placement clause, but not an external grant. */
export function normalIdentityBlocksCounter(context: Pick<RuleContext, "cardsById">,
  state: Pick<PlayingGameState, "players" | "chainLifecycle">, playerId: PlayerId, card: CardObjectId, kind: string) {
  return !hasCounterGrant(state.players[playerId], kind) && hasNormalGeminiIdentity(context, state, playerId, card);
}

/** The counter kind fixes the rule across all suppliers, including ordinary target actions. */
export function allowsCounterSupply(context: RuleContext, state: GameState,
  { playerId, zone, zoneIndex, card }: CardInState, kind: string): boolean {
  if (!requiresCounterQualification(kind)) return true;
  if (zone !== "monster_zone" && zone !== "spell_trap_zone" && zone !== "field_zone") return false;
  if (zone === "monster_zone" && state.status === "playing" &&
      (monsterCounterQualificationNegated(context, state, card) ||
       normalIdentityBlocksCounter(context, state, playerId, card, kind))) return false;
  const player = state.players[playerId];
  const host = zone === "monster_zone" ? monsterAt(player, zoneIndex) :
    zone === "field_zone" ? player.fieldZone : player.spellTrapZone[zoneIndex];
  if (!host || !isSameCardObject(host, card)) return false;
  if ("position" in host ? host.position === "face_down_defense" :
      host.presentation !== "face_up" || host.continuousCardActivation !== "resolved") return false;
  const definition = context.cardsById.get(host.definitionId);
  return !!definition && qualifiesForCounter(definition, zone, kind, player) &&
    placementAmount(definition.counterLimits, kind, counterCount(host, kind), 1) > 0;
}

export function* counterRecipients(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  counterType: string | { type: "recipient_use" }) {
  for (const [zoneIndex, card] of monsterSlots(state.players[playerId]).entries()) {
    if (!card || card.position === "face_down_defense") continue;
    const definition = context.cardsById.get(card.definitionId);
    const kind = typeof counterType === "string" ? counterType : recipientCounterType(definition);
    if (!kind || !placementAmount(definition?.counterLimits, kind, counterCount(card, kind), 1)) continue;
    const host = { playerId, zone: "monster_zone" as const, zoneIndex, card, objectId: cardObjectIdOf(card) };
    if (allowsCounterSupply(context, state, host, kind)) yield { host, kind };
  }
}
