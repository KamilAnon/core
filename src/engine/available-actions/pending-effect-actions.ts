import type { GameTimeline } from "../../domain/timeline.js";
import { resolutionActionsOf } from "../../domain/card.js";
import type { PlayerInput, ResolutionEffectAction } from "../../domain/input.js";
import type { PlayingGameState } from "../../domain/state.js";
import { currentPendingEffect } from "../pending-effect.js";
import type { RuleContext } from "../rules/context.js";
import { availableLinkedResolutionChoices } from "./linked-resolution-choices.js";

export function availablePendingEffectResolutions(
  context: RuleContext,
  state: PlayingGameState,
  timeline?: GameTimeline,
  choiceStates?: Map<ResolutionEffectAction, PlayingGameState>,
  locked?: readonly ResolutionEffectAction[],
): readonly PlayerInput[] {
  const pending = state.pendingEffectResolution;
  if (pending === undefined) return [];
  const { effect, material, effectNegated, applicationFailure, equipUnavailable } = currentPendingEffect(context, state, pending, timeline);
  if (effectNegated || applicationFailure || equipUnavailable)
    return [{ type: "resolve_pending_effect", playerId: pending.activatingPlayerId,
      continuationId: pending.continuationId, resolution: [] }];
  const hasChoices = !!material || resolutionActionsOf(effect).some(action =>
    action.actionType === "fusion_summon_revealed_name" || action.actionType === "reveal_fusion_send_materials" ||
    action.actionType === "summon_token" || action.actionType === "summon_token_pair" || action.actionType === "selection" || action.actionType === "special_summon" || action.actionType === "gain_control" ||
    action.actionType === "place_in_pendulum_zone" || action.actionType === "set_spell_trap");
  const answers = hasChoices ? availableLinkedResolutionChoices(context, state, effect, pending, timeline, choiceStates, locked) : [[]];
  return answers.map(resolution => ({ type: "resolve_pending_effect",
    playerId: pending.activatingPlayerId, continuationId: pending.continuationId, resolution }));
}
