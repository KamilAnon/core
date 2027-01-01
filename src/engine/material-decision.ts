import { fusionWindow, offerPrefix } from "./effects/material-preview.js";
import { sameHistoryIdentity as same } from "./history-binding.js";
import { resolutionAnswersSchema } from "../domain/input.js";
import { cardObjectIdOf, isSameCardObject } from "../domain/card-object.js";
import type { DuelState } from "../domain/duel-state.js";
import type { ResolvePendingEffectInput } from "../domain/input.js";
import { confirmFusionSchema, materialDraftSchema, type ConfirmFusion, type MaterialChoices,
  type MaterialDraft, type MaterialOffer } from "../domain/material-decision.js";
import type { PlayerId } from "../domain/state.js";
import { getAvailableActionsForPlayer } from "./available-actions.js";
import { getAvailableActionsForPlayer as projectChoices, type PlayerActionsResult } from "./available-actions/player-actions.js";
import { fusionTargets } from "./effects/hand-fusion.js";
import { GameRuleError } from "./errors.js";
import { exactFusionSelection, invalidSelection, queryFusionSelection } from "./materials/fusion.js";
import { querySynchroSelection } from "./materials/synchro.js";
import { getSynchroSolutions } from "./rules/synchro-summon.js";
import { withExecutionOptions, type RuleContext } from "./rules/context.js";
import { assertValidDuel } from "./snapshot-validation.js";

export type PlayerDecision = Extract<PlayerActionsResult, { status: "forbidden" }> |
  (Extract<PlayerActionsResult, { status: "available" }> & { readonly offers: readonly MaterialOffer[] });

export function getDecisionForPlayer(context: RuleContext, duel: DuelState, viewerId: PlayerId): PlayerDecision {
  if (context.executionOptions?.fullValidation) assertValidDuel(context, duel);
  if (duel.state.status === "playing" && duel.state.priorityPlayerId === viewerId) {
    const window = fusionWindow(context, duel);
    if (window) {
      const next = window.nextPrefix(window.locked);
      if (next) {
        const choice = projectChoices(next.state, viewerId, next.inputs);
        return choice.status === "available" ? { ...choice, offers: [] } : choice;
      }
      const offers: MaterialOffer[] = [];
      const { cards } = window;
      const actions: ResolvePendingEffectInput[] = [];
      const { continuationId } = window.pending;
      for (const { answers, choice } of window.branches(window.locked)) {
        if (!choice) {
          actions.push({ type: "resolve_pending_effect", playerId: viewerId, continuationId, resolution: answers });
          continue;
        }
        const { state: projected, action, hasFollowUp } = choice;
        for (const { target: { card } } of fusionTargets(context, projected, viewerId, action, choice.blocked)) {
          offers.push({ continuationId, target: cardObjectIdOf(card), ...offerPrefix(answers),
            ...(hasFollowUp && { hasFollowUp: true }) });
          cards.set(card.instanceId, { visibility: "visible", instanceId: card.instanceId, definitionId: card.definitionId,
            ownerId: card.ownerId, location: { playerId: viewerId, zone: "extra_deck" } });
        }
      }
      if (offers.length || window.locked.length) return { status: "available", viewerId, actions, offers, cards: [...cards.values()] };
    }
  }
  const result = getAvailableActionsForPlayer(withExecutionOptions(context), duel, viewerId);
  return result.status === "available" ? { ...result, offers: [] } : result;
}

function requireViewer(duel: DuelState, viewerId: PlayerId) {
  if (duel.state.status !== "playing" || duel.state.priorityPlayerId !== viewerId)
    throw new GameRuleError("NOT_ACTIVE_PLAYER", "Only the deciding player may choose materials");
}

function currentOffer(context: RuleContext, duel: DuelState, viewerId: PlayerId, offer: MaterialOffer) {
  const window = fusionWindow(context, duel);
  if (!window || offer.continuationId !== window.pending.continuationId ||
      offer.previous && offer.prefix) throw invalidSelection();
  const answers = offer.previous ?? (offer.prefix ? [offer.prefix] : []);
  if (window.nextPrefix(window.locked) ||
      !same(answers.slice(0, window.locked.length), window.locked)) throw invalidSelection();
  const frozen = offerPrefix(answers);
  if (!same(frozen.previous, offer.previous) || !same(frozen.prefix, offer.prefix)) throw invalidSelection();
  const choice = window.step(answers);
  if (choice?.status !== "fusion" || !!offer.hasFollowUp !== choice.hasFollowUp) throw invalidSelection();
  const { state: projected, action } = choice;
  for (const { target, query } of fusionTargets(context, projected, viewerId, action, choice.blocked)) {
    if (!isSameCardObject(target.card, offer.target)) continue;
    return query;
  }
  throw invalidSelection();
}

export function queryMaterialChoicesForPlayer(context: RuleContext, duel: DuelState,
  viewerId: PlayerId, draft: MaterialDraft): MaterialChoices {
  requireViewer(duel, viewerId);
  if (context.executionOptions?.fullValidation) assertValidDuel(context, duel);
  const parsed = materialDraftSchema.safeParse(draft);
  if (!parsed.success) throw invalidSelection();
  if ("type" in parsed.data) {
    const { target, picked } = parsed.data;
    const { state } = duel;
    const solutions = state.status === "playing" && !duel.paidActivation &&
      !state.immediateTribute && !state.immediateSynchro ? getSynchroSolutions(context, state) : [];
    const { possible, next, canFinish, landings } = querySynchroSelection(solutions, target, picked);
    if (!possible) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Invalid Synchro material selection");
    return { picked, next, canFinish, landings };
  }
  const { offer, picked } = parsed.data;
  const query = currentOffer(context, duel, viewerId, offer);
  const { possible, next, canFinish, landings } = queryFusionSelection(...query, picked);
  if (!possible) throw invalidSelection();
  if (parsed.data.landing) {
    if (!offer.hasFollowUp) throw invalidSelection();
    const first = resolveFusionAnswer(context, duel, viewerId,
      { type: "confirm_fusion", playerId: viewerId, offer, picked, landing: parsed.data.landing });
    const window = fusionWindow(context, duel);
    if (!window) throw invalidSelection();
    const branches = window.branches(first.resolution);
    const followUp = branches.flatMap(({ answers, choice }) => !choice ? [] :
      Array.from(fusionTargets(context, choice.state, viewerId, choice.action, choice.blocked), ({ target: { card } }) =>
        ({ offer: { continuationId: offer.continuationId, target: cardObjectIdOf(card), ...offerPrefix(answers),
          ...(choice.hasFollowUp && { hasFollowUp: true as const }) }, definitionId: card.definitionId })));
    const continuations = branches.flatMap(({ answers, choice }) => choice ? [] :
      [resolutionAnswersSchema.parse(answers.slice(first.resolution.length))]);
    return { picked, next, canFinish, landings, followUp,
      ...(window.cards.size && { cards: [...window.cards.values()] }),
      ...(continuations.some(c => c.length) && { continuations }) };
  }
  const [, , player, , source] = query;
  if (source === "hand_field_or_deck") {
    const deck = new Map(player.deck.map(card => [card.instanceId, card]));
    const cards = [...picked, ...next].flatMap(({ instanceId }) => {
      const card = deck.get(instanceId);
      return card ? [{ visibility: "visible" as const, instanceId, definitionId: card.definitionId,
        ownerId: card.ownerId, location: { playerId: viewerId, zone: "deck" as const } }] : [];
    });
    return { picked, next, canFinish, landings, cards };
  }
  return { picked, next, canFinish, landings };
}

export function resolveFusionAnswer(context: RuleContext, duel: DuelState,
  viewerId: PlayerId, action: ConfirmFusion): ResolvePendingEffectInput {
  requireViewer(duel, viewerId);
  const parsed = confirmFusionSchema.safeParse(action);
  if (!parsed.success) throw invalidSelection();
  const { offer: { continuationId, target, prefix }, landing } = parsed.data;
  const result = exactFusionSelection(...currentOffer(context, duel, viewerId, parsed.data.offer), parsed.data.picked);
  if (!result?.landings.some(l => l.zoneIndex === landing.zoneIndex && l.position === landing.position))
    throw invalidSelection();
  const { selected } = result;
  const suffix = parsed.data.suffix ?? [];
  if (suffix.some(c => c.type === "choose_cards" && c.zoneVersions)) throw invalidSelection();
  return { type: "resolve_pending_effect", playerId: viewerId, continuationId, resolution: [
    ...(parsed.data.offer.previous ?? []),
    ...(prefix ? [prefix] : []),
    { type: "choose_cards", selectionID: 0, cardInstanceIds: [target.instanceId], zoneVersions: [target.zoneVersion] },
    { type: "choose_cards", selectionID: 1, cardInstanceIds: selected.map(s => s.card.instanceId),
      zoneVersions: selected.map(s => s.card.zoneVersion) },
    { type: "choose_zone", zone: "monster_zone", zoneIndex: landing.zoneIndex },
    { type: "choose_position", position: landing.position },
    ...suffix,
  ] };
}

// The versioned authority tuple is not a substitute for an offered player decision.
export function rejectRawFusionAnswer(context: RuleContext, duel: DuelState, action: ResolvePendingEffectInput) {
  if (action.resolution.some(c => c.type === "choose_cards" && c.zoneVersions) && duel.state.status === "playing" &&
      duel.state.priorityPlayerId === action.playerId && fusionWindow(context, duel)) throw invalidSelection();
}
