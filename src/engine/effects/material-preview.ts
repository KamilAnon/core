import { sameHistoryIdentity } from "../history-binding.js";
import { invalidSelection } from "../materials/fusion.js";
import type { PlayerInput, ResolvePendingEffectInput } from "../../domain/input.js";
import { materialPrefixChoiceSchema, resolutionAnswersSchema, type ResolutionEffectAction } from "../../domain/input.js";
import type { DuelState } from "../../domain/duel-state.js";
import { getAvailableActionsForPlayer as projectChoices, type ActionVisibleCard } from "../available-actions/player-actions.js";
import { pendingWindow } from "../available-actions/coordinator.js";
import { needsFusionPrefix, currentPendingEffect, pendingResolutionBindings } from "../pending-effect.js";
import type { RuleContext } from "../rules/context.js";
import { nextResolutionStep } from "./resolve-effect.js";

/** An offer freezes the answers that led to this material choice. Ordinary
 * branches are enumerated, but the Fusion solver is queried interactively. */
export function fusionWindow(context: RuleContext, duel: DuelState) {
  if (duel.exchangePrefix || duel.counterReplacement || duel.afterReplacement || duel.flipChoice) return;
  const state = pendingWindow(duel);
  const pending = state?.pendingEffectResolution;
  if (!state || !pending) return;
  const { effect, material, applicationFailure, effectNegated, currentChain } = currentPendingEffect(context, state, pending, duel.timeline);
  if (material?.actionType !== "fusion_summon_with_materials" || applicationFailure || effectNegated) return;
  const { resolvingState, args } = pendingResolutionBindings(state, pending, effect, currentChain, duel.timeline);
  type Answers = readonly ResolutionEffectAction[];
  const step = (answers: Answers) => nextResolutionStep(context, resolvingState, effect, pending.activatingPlayerId, ...args(answers));
  type Choice = Extract<ReturnType<typeof step>, { status: "fusion" }>;
  type Branch = { answers: Answers; choice?: Choice };
  const viewer = pending.activatingPlayerId;
  const { continuationId } = pending;
  const original = state.players[viewer].hand;
  const cards = new Map<string, ActionVisibleCard>();
  function branches(answers: Answers): Branch[] {
    const choice = step(answers);
    if (!choice) return [{ answers }];
    if (choice.status === "fusion") {
      for (const card of choice.state.players[viewer].hand) {
        if (original.some(c => c.instanceId === card.instanceId && c.zoneVersion === card.zoneVersion)) continue;
        cards.set(card.instanceId, { visibility: "visible", instanceId: card.instanceId, definitionId: card.definitionId,
          ownerId: card.ownerId, location: { playerId: viewer, zone: "hand" } });
      }
      const offers: Branch[] = [{ answers, choice }];
      if (choice.action.optional) offers.push(...branches([...answers,
        { type: "choose_cards", selectionID: 0, cardInstanceIds: [] }]));
      return offers;
    }
    if (!choice.state) return choice.options.flatMap(option => branches([...answers, ...option]));
    const projected = projectChoices(choice.state, viewer, choice.options.map(resolution => ({
      type: "resolve_pending_effect", resolution, playerId: viewer, continuationId,
    })));
    if (projected.status !== "available") return [];
    for (const card of projected.cards) cards.set(card.instanceId, card);
    return projected.actions.flatMap(option =>
      option.type === "resolve_pending_effect" ? branches([...answers, ...option.resolution]) : []);
  }
  const locked = duel.fusionPrefix?.resolution ?? [];
  // Stop at each input leading up to the player choice. Never simulate the
  // possible draws to decide which of those inputs should be displayed.
  function nextPrefix(answers: Answers) {
    if (!needsFusionPrefix(effect, answers)) return;
    const next = step(answers);
    if (next?.status !== "choice") return;
    const inputs = next.options.map((option): ResolvePendingEffectInput => ({
      type: "resolve_pending_effect", playerId: viewer, continuationId, resolution: [...answers, ...option],
    }));
    return { inputs, state: next.state ?? resolvingState };
  }
  return { pending, branches, step, cards, locked, nextPrefix };
}

export function checkFusionPrefix(context: RuleContext, duel: DuelState) {
  const prefix = duel.fusionPrefix;
  if (!prefix) return;
  const window = fusionWindow(context, duel);
  if (duel.paidActivation || !window || window.pending.continuationId !== prefix.continuationId ||
      !prefix.resolution.length) throw invalidSelection();
  let answers: readonly ResolutionEffectAction[] = [];
  while (answers.length < prefix.resolution.length) {
    const matching = window.nextPrefix(answers)?.inputs.find(input => input.resolution.length > answers.length &&
      sameHistoryIdentity(input.resolution, prefix.resolution.slice(0, input.resolution.length)));
    if (!matching) throw invalidSelection();
    answers = matching.resolution;
  }
}

export function advanceFusionPrefix(context: RuleContext, duel: DuelState, input: PlayerInput): DuelState | undefined {
  if (input.type !== "resolve_pending_effect") {
    if (duel.fusionPrefix) throw invalidSelection();
    return;
  }
  const window = fusionWindow(context, duel);
  if (!window) return;
  const next = window.nextPrefix(window.locked);
  if (next) {
    const option = next.inputs.find(candidate => sameHistoryIdentity(candidate, input));
    if (!option) throw invalidSelection();
    return { ...duel, fusionPrefix: { continuationId: option.continuationId,
      resolution: resolutionAnswersSchema.parse(option.resolution) } };
  }
  if (!sameHistoryIdentity(input.resolution.slice(0, window.locked.length), window.locked)) throw invalidSelection();
}

export function offerPrefix(answers: readonly ResolutionEffectAction[]) {
  if (!answers.length) return {};
  if (answers.length === 1) {
    const single = materialPrefixChoiceSchema.safeParse(answers[0]);
    if (single.success) return { prefix: single.data };
  }
  return { previous: resolutionAnswersSchema.parse(answers) };
}
