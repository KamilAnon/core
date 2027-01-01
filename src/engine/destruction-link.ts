import { cardEventReference, createEventGroup } from "./timeline.js";
import { locateMonsterObject, withMonsterAt } from "../domain/monster-zones.js";
import { returnLinkedControl } from "./rules/control-transfer.js";
import { isSameCardObject } from "../domain/card-object.js";
import type { PlayingGameState } from "../domain/state.js";
import type { EventGroupDraft } from "../domain/timeline.js";
import { destroyCardsWithEvents } from "./effects/destroy.js";
import { locateFieldSource } from "./responded-source.js";
import { hasContinuousInfluence, protectedFromEffect, protectedSpellTrap } from "./rules/continuous-influence.js";
import type { RuleContext } from "./rules/context.js";

/** Close links after all simultaneous moves. Turning face down loses the link
 * without a departure. A movement alone never proves monster destruction. */
export function settleDestructionLinks(state: PlayingGameState, groups: EventGroupDraft[],
  context?: Pick<RuleContext, "cardsById">, before = state): PlayingGameState {
  if (!state.destructionLinks?.length) return state;
  let players = state.players;
  const remaining = [];
  for (const link of state.destructionLinks) {
    const { source, monster } = link;
    const current = { ...state, players };
    const card = locateFieldSource(current, source);
    const host = locateFieldSource(current, monster);
    if (link.direct) {
      const target = locateMonsterObject(players, monster);
      if (target) {
        const { targetNegation, ...rest } = target.monster;
        if (targetNegation?.lifetime !== "while_targeted") continue;
        if (card && !("presentation" in card.card && card.card.presentation === "face_down")) remaining.push(link);
        else {
          const { playerId, zoneIndex } = target;
          const { turnNegation, ...negation } = targetNegation;
          const updated = turnNegation ? { ...rest, targetNegation: turnNegation } : rest;
          players = { ...players, [playerId]: withMonsterAt(players[playerId], zoneIndex, updated) };
          groups.push(createEventGroup([{ type: "monster_negation", card: cardEventReference(rest),
            negation, ...(turnNegation && { otherNegation: turnNegation }), change: "link_ended",
            cause: { source: "rule", rule: "continuous_target_lost", host: source,
              playerId: locateFieldSource(before, source)?.playerId ?? playerId },
          }]));
        }
        continue;
      }
      if (!card || !link.direct.destroySourceWhenDestroyed) continue;
    }
    if (link.control && host) {
      const target = locateMonsterObject(players, monster);
      const term = target?.monster.temporaryControl;
      if (!target || term?.lifetime.type !== "while_targeted" || !isSameCardObject(term.source, source)) continue;
      // Already face down when control was gained is legal. Only a later transition breaks targeting.
      const prior = locateMonsterObject(before.players, monster)?.monster;
      const setAfterGain = target.monster.position === "face_down_defense" && prior?.position !== "face_down_defense";
      if (setAfterGain || !card || "presentation" in card.card && card.card.presentation === "face_down")
        players = returnLinkedControl(current, target.playerId, target.zoneIndex, groups, context);
      else remaining.push(link);
      continue;
    }
    if (card && host) {
      if (!("position" in host.card && host.card.position === "face_down_defense") &&
          !("presentation" in card.card && card.card.presentation === "face_down")) remaining.push(link);
      continue;
    }
    const target = card ?? host;
    if (!target) continue;
    if (!link.control && card && !groups.some(g => g.events.some(e =>
        e.type === "card_destroyed" && isSameCardObject(e.card, monster)))) continue;
    const departure = groups.flatMap(g => g.events).find(e =>
      e.type === "card_moved" && isSameCardObject(e.fromObject.objectId, source));
    if (!card && departure?.type !== "card_moved") continue;
    const origin = card ?? locateFieldSource(before, source);
    if (!origin) continue;
    const playerId = origin.playerId;
    if (context && context.cardsById.get(origin.card.definitionId)?.cardType === "trap" &&
        ([0, 1] as const).some(id => hasContinuousInfluence(context, before, id,
          op => op.type === "negate_trap_link_destruction"))) continue;
    if (context && (protectedSpellTrap(context, current, target) ||
        protectedFromEffect(context, current, playerId, target, "effect_destruction"))) continue;
    const destroyed = destroyCardsWithEvents(players, [target], {
      source: "rule", rule: "linked_destruction", playerId, host: source,
    }, context);
    players = destroyed.value;
    groups.push(...destroyed.eventGroups);
  }
  return remaining.length === state.destructionLinks.length ? state : { ...state, players, destructionLinks: remaining };
}
