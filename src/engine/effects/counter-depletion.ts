import type { counterReplacementResolver } from "./counter-replacement.js";
import { isCounterReplacement, counterCount } from "../../domain/card-counters.js";
import { isSameCardObject } from "../../domain/card-object.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { EventGroupDraft } from "../../domain/timeline.js";
import { settleEquipment } from "../equip.js";
import { activeContinuousSources, protectedSpellTrap } from "../rules/continuous-influence.js";
import { mergeSimultaneousGroups, type DraftGroupResult } from "../timeline.js";
import { locateFieldSource } from "../responded-source.js";
import type { RuleContext } from "../rules/context.js";
import { replaceWithGuard } from "./remove-all-counters.js";
import { destroyCardsWithEvents } from "./destroy.js";

/** Check only actual removals after a complete payment group or resolved link.
 * A vacant slot, a replacement card, and a card that started empty cannot qualify. */
export function destroyDepletedSources(context: RuleContext, state: PlayingGameState,
  segments: readonly (readonly EventGroupDraft[])[], replace?: ReturnType<typeof counterReplacementResolver>): DraftGroupResult {
  let players = state.players;
  const eventGroups: EventGroupDraft[] = [];
  const checked = new Set<string>();
  const movements: EventGroupDraft[] = [];
  for (const groups of segments) for (const group of groups) for (const event of group.events) {
    if (event.type !== "counters_removed" || isCounterReplacement(event) || event.after ||
        ("source" in event.cause && event.cause.source !== "effect_resolution")) continue;
    const definition = context.cardsById.get(event.card.definitionId);
    if (!definition || !("destroyOnCounterDepletion" in definition) ||
        definition.destroyOnCounterDepletion !== event.counterType) continue;
    const host = locateFieldSource({ ...state, players }, event.card);
    if (!host || counterCount(host.card, event.counterType)) continue;
    // Both endpoints can qualify together. Check activity before any of these
    // destructions, while locating the actual object in the evolving field.
    const active = [...activeContinuousSources(context, state, host.playerId)]
      .some(({ source }) => isSameCardObject(source, event.card));
    if (!active || checked.has(host.card.instanceId) || protectedSpellTrap(context, state, host)) continue;
    checked.add(host.card.instanceId);
    const cause = { source: "rule", rule: "counter_depletion", playerId: host.playerId, turnNumber: state.turnNumber } as const;
    const current = { ...state, players };
    const replacement = replaceWithGuard(current, host.card, cause) ?? replace?.(state, current, host, cause);
    if (replacement) {
      players = replacement.value.players;
      eventGroups.push(...replacement.eventGroups);
      continue;
    }
    const destroyed = destroyCardsWithEvents(players, [host], cause, context);
    players = destroyed.value;
    const [destruction, ...moves] = destroyed.eventGroups;
    eventGroups.push(destruction!);
    movements.push(...moves);
  }
  // Equipment release must accompany the movement of every lost endpoint.
  if (movements.length) eventGroups.push(mergeSimultaneousGroups(...movements));
  const value = players === state.players ? state : settleEquipment({ ...state, players }, eventGroups, context, state);
  return { value, eventGroups };
}
