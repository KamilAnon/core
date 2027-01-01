import type { EffectResolutionResult } from "../../domain/effect-resolution-result.js";
import { counterCount, type CounterHost } from "../../domain/card-counters.js";
import { randomDependentResults, satisfiesDependency } from "./resolution-dependency.js";
import { resolutionActionsOf, type ResolutionAction, type SpellTrapIndependentEffect, type ActivatedMonsterEffect, type SpellEffect, type TrapIndependentEffect } from "../../domain/card.js";
import { getOpponentPlayerId, type PlayerId, type Players, type PlayingGameState } from "../../domain/state.js";
import { deckSurplus } from "./send-deck-top-to-grave.js";

type ResolvableEffect = SpellEffect | ActivatedMonsterEffect | SpellTrapIndependentEffect | TrapIndependentEffect;

// Replace only the dynamic amounts on a local copy. Preview, deck checks and execution
// must all see the same stock, including after the source has left as a cost.
type DrawCount = Extract<ResolutionAction, { actionType: "draw" }>["source"]["count"];

function bindDraws<T extends ResolvableEffect>(effect: T, amount: (value: Exclude<DrawCount, number>) => number): T {
  if (!resolutionActionsOf(effect).some(a => a.actionType === "draw" && typeof a.source.count !== "number"))
    return effect;
  return { ...effect, resolution: effect.resolution.map(segment => ({ ...segment,
    actions: segment.actions.map(action => action.actionType !== "draw" || typeof action.source.count === "number"
      ? action : { ...action, source: { ...action.source, count: amount(action.source.count) } }),
  })) };
}

export function bindCounterDraws<T extends ResolvableEffect>(effect: T, source: CounterHost): T {
  return bindDraws(effect, value => {
    if (value.type !== "source_counter_count") throw new Error("Expected counter draw");
    return counterCount(source, value.counterType);
  });
}

export function usesSynchroDraw(effect: Parameters<typeof resolutionActionsOf>[0]) {
  return resolutionActionsOf(effect).some(a => a.actionType === "draw" && typeof a.source.count !== "number" &&
    a.source.count.type === "synchro_non_tuner_count");
}

export function bindSynchroDraws<T extends ResolvableEffect>(effect: T, count: number): T {
  return bindDraws(effect, value => {
    if (value.type !== "synchro_non_tuner_count") throw new Error("Expected Synchro draw");
    return count;
  });
}

export function boundDrawCount(count: DrawCount) {
  if (typeof count !== "number") throw new Error("Draw amount requires its activation snapshot");
  return count;
}

// Explicit minima apply to the controller even for mandatory triggers. A contingent
// action only checks its surplus when its dependency succeeds during resolution.
export function declaredMillRequirementsAreMet(
  state: PlayingGameState, effect: ResolvableEffect, controllerId: PlayerId,
): boolean {
  const mandatory = "triggerCondition" in effect && !effect.optional;
  return resolutionActionsOf(effect).every(action => {
    if (action.actionType === "set_attack_limit_from_revealed_tuners")
      return state.players[controllerId].deck.length >= action.count;
    if (action.actionType !== "send_to_grave") return true;
    if (action.activationRequirement && state.players[controllerId].deck.length < action.activationRequirement.count)
      return false;
    return action.source.type !== "own_deck_surplus" || mandatory || action.requires !== undefined ||
      deckSurplus(state.players, controllerId) > 0;
  });
}

export function declaredDrawRequirementsAreMet(
  state: PlayingGameState,
  effect: ResolvableEffect,
  perspectivePlayerId: PlayerId,
  ownDeckCost = effect.cost.reduce((total, cost) =>
    total + ("card" in cost && (cost.card.type === "deck_top" || cost.card.type === "deck_selection") ? cost.card.count : 0), 0),
): boolean {
  const actions = resolutionActionsOf(effect);
  if (actions.some(a => a.actionType === "draw" && a.source.count === 0)) return false;
  const conditionalResults = randomDependentResults(actions);
  const requirements = drawRequirements(state.players, actions, perspectivePlayerId, requires =>
    !requires || requires.type !== "die_result" && !conditionalResults.has(requires.resultID));
  // The source has already left the hand. Only the controller must be able to refill it.
  if (actions.some(a => a.actionType === "discard_all_hands") &&
      !state.players[0].hand.length && !state.players[1].hand.length) return false;
  for (const action of actions) {
    if (action.actionType === "draw_per_discard") requirements[perspectivePlayerId] += state.players[perspectivePlayerId].hand.length;
  }
  requirements[perspectivePlayerId] += ownDeckCost;
  return ([0, 1] as const).every((playerId) =>
    state.players[playerId].deck.length >= requirements[playerId]
  );
}

/** A draw after a different-name discard and successful summon is checked only on resolution. */
export function monsterDrawActivationRequirementsAreMet(
  state: PlayingGameState, effect: ActivatedMonsterEffect, playerId: PlayerId,
  count = state.triggerTiming?.candidates.find(c => c.eligibilityId === state.triggerTiming?.pendingTriggerSelection)?.synchroNonTunerCount,
): boolean {
  return effect.activationType === "trigger" && "triggerCondition" in effect && !effect.optional ||
    declaredDrawRequirementsAreMet(state, count === undefined ? effect : bindSynchroDraws(effect, count), playerId, 0);
}

export function requiredDrawShortfallsForSegment(
  state: PlayingGameState,
  actions: ResolvableEffect["resolution"][number]["actions"],
  perspectivePlayerId: PlayerId,
  results: ReadonlyMap<string, EffectResolutionResult>,
): readonly PlayerId[] {
  const requirements = drawRequirements(
    state.players,
    actions,
    perspectivePlayerId,
    requires => !requires || satisfiesDependency(requires, results.get(requires.resultID)),
  );
  for (const action of actions) {
    if (action.actionType !== "draw_per_discard") continue;
    const result = results.get(action.requires.resultID);
    if (!result?.succeeded || !result.discardCounts) continue;
    for (const id of [0, 1] as const) requirements[id] += result.discardCounts[id];
  }
  return ([0, 1] as const).filter((playerId) =>
    state.players[playerId].deck.length < requirements[playerId]
  );
}

export function handRefillCounts(
  players: Players, actor: PlayerId, action: Extract<ResolutionAction, { actionType: "draw_to_hand_size" }>,
  earlierDraws?: Readonly<Record<PlayerId, number>>,
) {
  const counts = { 0: 0, 1: 0 };
  for (const id of [0, 1] as const) {
    if (action.players === "both" || action.players === (actor === id ? "self" : "opponent"))
      counts[id] = Math.max(0, action.handSize - players[id].hand.length - (earlierDraws?.[id] ?? 0));
  }
  return counts;
}

function drawRequirements(
  players: Players,
  actions: ReturnType<typeof resolutionActionsOf>,
  perspectivePlayerId: PlayerId,
  isRequired: (requires: Extract<ResolutionAction, { actionType: "draw" }>["requires"]) => boolean,
): Record<PlayerId, number> {
  const requirements: Record<PlayerId, number> = { 0: 0, 1: 0 };
  for (const action of actions) {
    if (action.actionType === "draw_to_hand_size" && isRequired(action.requires)) {
      const counts = handRefillCounts(players, perspectivePlayerId, action, requirements);
      for (const id of [0, 1] as const) requirements[id] += counts[id];
    }
    if (action.actionType !== "draw" || !isRequired(action.requires)) continue;
    const playerId = action.source.player.relativePlayer === "self"
      ? perspectivePlayerId
      : getOpponentPlayerId(perspectivePlayerId);
    requirements[playerId] += boundDrawCount(action.source.count);
  }
  return requirements;
}
