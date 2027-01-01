import { spellEffectForActivation, spellTrapCardActivationEffect, trapEffectForActivation } from "../domain/card.js";
import type { CardInstanceId } from "../domain/card-object.js";
import type { DuelState, PlayingDuelState } from "../domain/duel-state.js";
import type { PlayerInput } from "../domain/input.js";
import { monsterSlots } from "../domain/monster-zones.js";
import type { PlayingGameState } from "../domain/state.js";
import { applyEffectCosts } from "./effects/apply-effect-costs.js";
import { waitsForDeckPayment } from "./effects/deck-cost-targets.js";
import { GameRuleError } from "./errors.js";
import { sameHistoryIdentity as same } from "./history-binding.js";
import type { RuleContext } from "./rules/context.js";
import { validateSpellActivation } from "./rules/spell-activation.js";
import { validateTrapActivation } from "./rules/trap-activation.js";
import { eventCause, type PlayingScene } from "./timeline.js";

type Activation = Extract<PlayerInput, { effectSelection: unknown }>;
type Enumerate = (context: RuleContext, duel: DuelState) => readonly PlayerInput[];

function sourceId(input: Activation) {
  return "monsterId" in input ? input.monsterId : input.cardInstanceId;
}

function deferred(context: RuleContext, state: PlayingGameState, input: Activation) {
  const player = state.players[input.playerId];
  const id = sourceId(input);
  const source = [...monsterSlots(player), ...player.hand, ...player.spellTrapZone, player.fieldZone,
    ...player.graveyard, ...player.banishedCards.map(entry => entry.card)].find(card => card?.instanceId === id);
  if (!source) return;
  const definition = context.cardsById.get(input.type === "activate_monster_effect" ? input.acquiredDefinitionId ?? source.definitionId : source.definitionId);
  if (!definition) return;
  const effect = input.type === "activate_spell" && definition.cardType === "spell"
    ? input.effectId === undefined ? spellEffectForActivation(definition)
      : spellTrapCardActivationEffect(definition.effects, input.effectId)
    : input.type === "activate_trap" && definition.cardType === "trap" && input.effectId === undefined
      ? trapEffectForActivation(definition)
      : definition.effects?.find(member => "effectId" in input && member.effectId === input.effectId);
  if (effect && "cost" in effect && waitsForDeckPayment(effect)) return { source, effect };
}

function paymentOf(input: Activation): Activation {
  return { ...input, effectSelection: { ...input.effectSelection, activation: [] } };
}

function targetsOf(input: Activation): Activation {
  return { ...input, effectSelection: { ...input.effectSelection, cost: [] } };
}

/** One offer per viable payment, independent of how many targets that payment will reveal. */
export function paymentOffers(context: RuleContext, state: PlayingGameState, inputs: readonly PlayerInput[]) {
  const seen = new Set<string>();
  return inputs.flatMap((input): PlayerInput[] => {
    if (!("effectSelection" in input) || !deferred(context, state, input)) return [input];
    const payment = paymentOf(input);
    const key = JSON.stringify(payment);
    if (seen.has(key)) return [];
    seen.add(key);
    return [payment];
  });
}

function mismatch(): never {
  throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Expected the current payment or its pending targets");
}

function pay(context: RuleContext, duel: PlayingDuelState, input: Activation,
  binding: NonNullable<ReturnType<typeof deferred>>, enumerate: Enumerate) {
  // Validate priority, timing and the exact payment against a solution independent of hidden cards.
  const offer = enumerate(context, duel).find(candidate =>
    "effectSelection" in candidate && same(paymentOf(candidate), input));
  if (!offer || !("effectSelection" in offer)) return mismatch();
  const { playerId } = input;
  const { preparedState, sourceCard, effect } = input.type === "activate_spell"
    ? validateSpellActivation(context, duel, playerId, input.cardInstanceId, input.zoneIndex, input.sourceZone, input.effectId)
    : input.type === "activate_trap"
      ? validateTrapActivation(context, duel, playerId, input.cardInstanceId, input.effectId)
      : { preparedState: duel.state, sourceCard: binding.source, effect: binding.effect };
  const result = applyEffectCosts(context, preparedState, playerId, effect, sourceCard,
    input.effectSelection.cost, eventCause(input));
  return { state: result.state, offer };
}

type PaidContext = { -readonly [K in keyof RuleContext]: RuleContext[K] } & { paidTargetSource: CardInstanceId };

export function paidTargetOptions(context: RuleContext, duel: DuelState, enumerate: Enumerate): {
  before: PlayingScene;
  paid: PaidContext;
  options: Activation[];
  answers: Activation[];
} {
  const pending = duel.paidActivation;
  if (!pending || duel.state.status !== "playing" || pending.before.status !== "playing" || !("effectSelection" in pending.payment)) return mismatch();
  const { payment } = pending;
  const before = { state: pending.before, timeline: duel.timeline };
  const binding = deferred(context, before.state, payment);
  if (!binding || !same(pay(context, before, payment, binding, enumerate).state, duel.state)) return mismatch();
  const paid = { ...context, paidTargetSource: sourceId(payment) };
  const options = enumerate(paid, before).flatMap(candidate =>
    "effectSelection" in candidate && same(paymentOf(candidate), payment) ? [candidate] : []);
  if (!options.length) return mismatch();
  return { before, paid, options, answers: options.map(targetsOf) };
}

type PaidAdvance =
  | { context: PaidContext; duel: PlayingScene; input: Activation; pending?: never }
  | { context: RuleContext; duel: DuelState; input: Activation; pending?: never }
  | {
      pending: PlayingScene & { paidActivation: { before: PlayingGameState; payment: Activation } };
      context?: never;
      duel?: never;
      input?: never;
    };

/** Replay from the frozen pre-payment scene so the existing single activation point
 * contains cost, targets and Chain addition in order, and each cost is counted just once. */
export function advancePaidActivation(context: RuleContext, duel: DuelState, input: PlayerInput, enumerate: Enumerate): PaidAdvance | undefined {
  if (duel.paidActivation) {
    const { before, paid, options, answers } = paidTargetOptions(context, duel, enumerate);
    const complete = options[answers.findIndex(answer => same(answer, input))];
    if (!complete) return mismatch();
    return { context: paid, duel: before, input: complete };
  }
  if (duel.state.status !== "playing" || !("effectSelection" in input)) return;
  const binding = deferred(context, duel.state, input);
  if (!binding) return;
  const { state, offer } = pay(context, { ...duel, state: duel.state }, input, binding, enumerate);
  // A cost that ends the Duel never reaches target selection.
  if (state.status === "finished") return { context, duel, input: offer };
  return { pending: { state, timeline: duel.timeline, paidActivation: { before: duel.state, payment: paymentOf(offer) } } };
}
