import { temporaryBanishOffer } from "./temporary-banish-during-effect.js";
import { retainsTrapType } from "../../domain/monster-properties.js";
import { resolutionActionsOf } from "../../domain/card.js";
import type { DuelState } from "../../domain/duel-state.js";
import type { PlayerId } from "../../domain/state.js";
import type { PlayingScene, PlayingStateCopy } from "../timeline.js";
import { resolutionAnswersSchema, type PlayerInput, type ResolutionEffectAction } from "../../domain/input.js";
import { GameRuleError } from "../errors.js";
import { sameHistoryIdentity } from "../history-binding.js";
import { currentPendingEffect, pendingResolutionBindings } from "../pending-effect.js";
import type { RuleContext } from "../rules/context.js";
import { previewEffectChoice } from "./resolve-effect.js";

function invalid(): never {
  throw new GameRuleError("INVALID_EFFECT_SELECTION", "Invalid exchange decision or player");
}

type OriginalScene = PlayingScene<PlayingStateCopy>;
type ExchangeInput<Answers = readonly ResolutionEffectAction[]> = {
  type: "resolve_pending_effect";
  playerId: PlayerId;
  continuationId: string;
  resolution: Answers;
};
type Prefix = NonNullable<DuelState["exchangePrefix"]>;
type ExchangeWindow = {
  original: OriginalScene;
  inputs: ExchangeInput[];
  choice: NonNullable<ReturnType<typeof previewEffectChoice>>;
  advance(input: PlayerInput):
    | { staged: OriginalScene & { exchangePrefix: Prefix }; duel?: never; input?: never }
    | { duel: OriginalScene; input: ExchangeInput<Prefix["resolution"]>; staged?: never };
};

/** Replay the locked choices from the unmodified Chain Link. Only the current
 * player's next choice crosses the player API, never the other side's answers. */
export function exchangeWindow(context: RuleContext, duel: DuelState, opening = false): ExchangeWindow | undefined {
  const prefix = duel.exchangePrefix;
  const { state, timeline } = duel;
  if (state.status !== "playing" || !state.pendingEffectResolution || duel.counterReplacement ||
      duel.flipChoice || duel.fusionPrefix || duel.paidActivation) return;
  const pending = state.pendingEffectResolution;
  const trapTarget = pending.targetsById.some(entry => entry.targets.some(t =>
    t.zone === "monster_zone" && retainsTrapType(context.cardsById.get(t.card.definitionId))));

  const { activatingPlayerId: actor, continuationId } = pending;
  const after = duel.afterReplacement;
  const original = { ...(after && { afterReplacement: after }), state: { ...state, priorityPlayerId: actor }, timeline };
  const { effect, currentChain, effectNegated, applicationFailure, equipUnavailable } =
    currentPendingEffect(context, original.state, pending, timeline);
  if (effectNegated || applicationFailure || equipUnavailable) return;
  const actions = resolutionActionsOf(effect);
  const drawChoice = actions.some(a => a.actionType === "optional_draw_per_destruction");
  const cardChoice = actions.some(a => a.actionType === "selection" &&
    a.selection.type === "choose_cards" && a.selection.chooser !== undefined);
  if (after && !drawChoice && !cardChoice) return;
  const controllerChoice = drawChoice || cardChoice || Object.values(state.players).some(player =>
    temporaryBanishOffer(context, state, player.id, pending.sourceCard, timeline.timingPoints)) || actions.some(a => a.actionType === "summon_namesakes" ||
    (a.actionType === "banish" && (a.returnImmediately || a.source.type === "opponent_field_surplus")) ||
    (trapTarget && a.actionType === "set_battle_position" && "targets" in a && a.position === "face_down_defense"));
  if (!controllerChoice && (opening || !actions.some(a => a.actionType === "exchange_control"))) return;
  const { resolvingState, args } = pendingResolutionBindings(original.state, pending, effect, currentChain, timeline);
  // Reapply any locked replacements before asking the surviving controllers.
  if (after) context = { ...context, counterReplacementAnswers: after.answers, flipChoices: after.orders ?? [] };
  const step = (answers: readonly ResolutionEffectAction[]) =>
    previewEffectChoice(context, resolvingState, effect, actor, ...args(after ? [...after.resolution, ...answers] : answers));
  const locked = prefix?.resolution ?? [];
  if (prefix && (continuationId !== prefix.continuationId)) invalid();
  let consumed = 0;
  while (consumed < locked.length) {
    const part = step(locked.slice(0, consumed))?.options.find(o => o.length &&
      sameHistoryIdentity(o, locked.slice(consumed, consumed + o.length)));
    if (!part) invalid();
    consumed += part.length;
  }
  const choice = step(locked);
  if (!choice) return;
  const playerId = choice.chooser ?? actor;
  if (prefix && !locked.length && (!controllerChoice || playerId === actor)) invalid();
  if (!opening && state.priorityPlayerId !== playerId) invalid();
  const inputs = choice.options.map(resolution => ({ type: "resolve_pending_effect" as const,
    playerId, continuationId, resolution }));
  return { original, inputs, choice, advance(input: PlayerInput) {
    const match = inputs.find(a => sameHistoryIdentity(a, input));
    if (!match) invalid();
    const resolution = resolutionAnswersSchema.parse([...locked, ...match.resolution]);
    const next = step(resolution);
    if (next) return { staged: { ...original, state: { ...original.state, priorityPlayerId: next.chooser ?? actor },
      exchangePrefix: { continuationId, resolution } } };
    return { duel: original, input: { ...match, playerId: actor, resolution } };
  } };
}

// An opponent may own the very first resolution choice. Keep the original
// activating player on the pending link while handing off the public decision.
export function openControllerChoice(context: RuleContext, duel: DuelState): DuelState {
  const { state } = duel;
  if (state.status !== "playing" || !state.pendingEffectResolution) return duel;
  const chooser = exchangeWindow(context, duel, true)?.choice.chooser;
  if (chooser === undefined || chooser === state.priorityPlayerId) return duel;
  return { ...duel, state: { ...state, priorityPlayerId: chooser },
    exchangePrefix: { continuationId: state.pendingEffectResolution.continuationId, resolution: [] } };
}
