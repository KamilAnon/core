import type { ResolutionEffectAction } from "../../domain/input.js";
import type { PendingEffectResolution } from "../../domain/pending-effect.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { GameTimeline } from "../../domain/timeline.js";
import { resolutionActionsOf } from "../../domain/card.js";
import { dependsOnDestructionCount, nextResolutionStep, previewEffectChoice } from "../effects/resolve-effect.js";
import { GameRuleError } from "../errors.js";
import { needsFusionPrefix, currentPendingChain, pendingResolutionBindings, currentPendingEffect } from "../pending-effect.js";
import type { RuleContext } from "../rules/context.js";

type Answer = readonly ResolutionEffectAction[];

// The pending link stays frozen until all controllers have answered and the
// resolver has chosen from the surviving cards.
export function needsPostReplacementChoice(context: RuleContext, state: PlayingGameState,
  timeline: GameTimeline, prefix: Answer) {
  const pending = state.pendingEffectResolution;
  if (!pending || !context.counterReplacementAnswers?.length) return false;
  const { effect, currentChain, effectNegated, applicationFailure, equipUnavailable } =
    currentPendingEffect(context, state, pending, timeline);
  if (effectNegated || applicationFailure || equipUnavailable ||
      !dependsOnDestructionCount(resolutionActionsOf(effect))) return false;
  const { resolvingState, args } = pendingResolutionBindings(state, pending, effect, currentChain, timeline);
  return !!nextResolutionStep(context, resolvingState, effect, pending.activatingPlayerId, ...args(prefix));
}

/** Replay each prefix from the same immutable snapshot. Branch only when a step actually needs input. */
export function availableLinkedResolutionChoices(context: RuleContext, state: PlayingGameState,
  effect: ReturnType<typeof currentPendingEffect>["effect"], pending: PendingEffectResolution,
  timeline?: GameTimeline, choiceStates?: Map<ResolutionEffectAction, PlayingGameState>,
  locked: Answer = []): readonly Answer[] {
  const { resolvingState, args } = pendingResolutionBindings(state, pending, effect, currentPendingChain(state), timeline);
  const commitPrefix = needsFusionPrefix(effect, locked);
  function extend(prefix: Answer): readonly Answer[] {
    let choice: ReturnType<typeof previewEffectChoice>;
    try {
      choice = previewEffectChoice(context, resolvingState, effect, pending.activatingPlayerId, ...args(prefix));
    } catch (error) {
      // An intervening action can move a selected card before this branch uses it.
      if (prefix.length && error instanceof GameRuleError && error.code === "SELECTED_CARD_NOT_IN_EXPECTED_LOCATION") {
        return [];
      }
      throw error;
    }
    if (!choice) return [prefix];
    return choice.options.flatMap(option => {
      if (choiceStates && choice.state) for (const input of option) {
        if (input.type === "choose_cards") choiceStates.set(input, choice.state);
      }
      const answer = [...prefix, ...option];
      return commitPrefix || choice.terminal ? [answer] : extend(answer);
    });
  }
  return extend(locked);
}
