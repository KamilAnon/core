import { isSameCardObject } from "../../domain/card-object.js";
import { placementAmount } from "../../domain/card-counters.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { DomainEvent, DomainEventDraft, GameTimeline } from "../../domain/timeline.js";
import { historyEventAt } from "../history-binding.js";
import { locateFieldSource } from "../responded-source.js";
import type { RuleContext } from "../rules/context.js";
import { activeContinuousEffects } from "../rules/continuous-influence.js";
import { increaseCounter } from "./place-counter.js";

// Use sources active when processing starts. A spell cannot count itself or a monster it just summoned.
export function collectSpellActivationCounters(context: RuleContext, before: PlayingGameState,
  state: PlayingGameState, events: DomainEventDraft[]) {
  for (const playerId of [0, 1] as const) {
    for (const { source, effect } of activeContinuousEffects(context, before, playerId)) {
      if (effect.influence.type !== "place_counter_per_spell_activation") continue;
      const host = locateFieldSource(state, source);
      if (!host || ![...activeContinuousEffects(context, state, host.playerId)].some(current =>
        current.effect.effectId === effect.effectId && isSameCardObject(current.source, source))) continue;
      const result = increaseCounter(context, state, host, effect.influence.counterType, 1, {
        source: "rule", rule: "spell_activation_counter", playerId: host.playerId,
        turnNumber: state.turnNumber, effectId: effect.effectId,
      });
      if (!result) continue;
      state = result.state;
      events.push(result.event);
    }
  }
  return state;
}

export function assertSpellActivationPlacements(context: Pick<RuleContext, "cardsById">, timeline: GameTimeline,
  events: readonly DomainEvent[]) {
  let seen: Set<string> | undefined;
  for (const e of events) {
    if (e.type !== "counters_placed") continue;
    const cause = e.cause;
    if (!("source" in cause) || cause.source !== "rule" || cause.rule !== "spell_activation_counter") continue;
    if (!seen) {
      const resolution = events.find(event => event.type === "chain_resolved")?.cause;
      if (!resolution || !("source" in resolution) || resolution.source !== "effect_resolution" ||
          historyEventAt(timeline, resolution.activationEvent).type !== "spell_activated")
        throw new Error("Counter placement requires a resolving spell card activation");
      seen = new Set();
    }
    const definition = context.cardsById.get(e.card.definitionId);
    const key = JSON.stringify([e.card.instanceId, cause.effectId]);
    if (seen.has(key) || cause.playerId !== e.playerId || e.targetId !== undefined ||
        !definition?.effects?.some(effect => "influence" in effect && effect.effectId === cause.effectId &&
          effect.influence.type === "place_counter_per_spell_activation" && effect.influence.counterType === e.counterType) ||
        e.amount !== placementAmount(definition.counterLimits, e.counterType, e.before, 1))
      throw new Error("Invalid spell activation counter placement");
    seen.add(key);
  }
}
