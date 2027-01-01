import { destroyDeferredTargets } from "../effects/targeted-self-destruction.js";
import { replaceWithGuard } from "../effects/remove-all-counters.js";
import { destroyCardsWithEvents } from "../effects/destroy.js";
import { settleEquipment } from "../equip.js";
import { sameHistoryIdentity } from "../history-binding.js";
import { detachMaterial, materialPaymentOptions } from "../card-movement.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import type { PlayerInput } from "../../domain/input.js";
import { GameRuleError } from "../errors.js";
import type { BattleSubstitute, MaterialAnswers } from "./damage-responsibilities.js";
import { collectFlip } from "../effects/continuous-counter-placement.js";
import type { GameState, PlayingGameState } from "../../domain/state.js";
import type { EventCause, TimelineTransitionResult } from "../../domain/timeline.js";
import { createEventGroup, createRuleTimingBuilder } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { damageTimingSchema } from "../../domain/damage-step.js";
import { applyDefenseAfterAttack, calculateBattleDamage, freezeCurrentDamageCombatants, flipBattleTarget, moveBattleDestroyedMonsters } from "./damage-responsibilities.js";
import { expireStatEffects } from "./shared.js";
import { completeDamageStep } from "./complete-damage-step.js";

export function battleMaterialChoices(state: PlayingGameState) {
  const damage = state.battleContinuation;
  const pending = damage?.materialReplacement;
  if (!damage || !pending) return [];
  const playerId = state.priorityPlayerId;
  const base = { type: "replace_battle_destruction" as const, playerId,
    declarationPoint: damage.declaration.timingPointId, host: pending.host };
  const materials = pending.allowMaterial === false ? [] : materialPaymentOptions(state.players, playerId, pending.host);
  return [{ ...base, materialIndex: null }, ...materials.map(({ source }) => ({ ...base, materialIndex: source.materialIndex })),
    ...(pending.substitutes ?? []).map(substitute => ({ ...base, materialIndex: null, substitute }))];
}

export function answerBattleMaterial(context: RuleContext, state: PlayingGameState,
  input: Extract<PlayerInput, { type: "replace_battle_destruction" }>) {
  const pending = state.battleContinuation?.materialReplacement;
  if (!pending || !battleMaterialChoices(state).some(option => sameHistoryIdentity(option, input)))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Invalid battle replacement choice");
  return advanceDamageTiming(context, { ...state, completedActionCount: state.completedActionCount + 1 },
    [...pending.answers, { host: pending.host, materialIndex: input.materialIndex, ...(input.substitute && { substitute: input.substitute }) }]);
}

/** Called only after the current response responsibilities have closed. */
export function advanceDamageTiming(context: RuleContext, state: PlayingGameState, answers: MaterialAnswers = []): TimelineTransitionResult<GameState> {
  const damage = state.battleContinuation;
  if (damage === undefined || state.quickTiming !== undefined || state.triggerTiming !== undefined ||
      state.pendingEffectResolution !== undefined || state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle")
    return { value: state, timingPoints: [] };
  if (damage.timing === "end") return completeDamageStep(state);
  const cause = { source: "rule" as const, rule: "advance_damage_timing" as const, playerId: state.activePlayerId, turnNumber: state.turnNumber };
  const builder = createRuleTimingBuilder(context);
  let next: GameState = state;
  let calculation = damage.calculation;
  const substitutes: BattleSubstitute[] = [];
  const detachments: { instanceId: string; cause: Extract<EventCause, { rule: "substitute_destruction" }> }[] = [];
  if (damage.timing === "calculation") {
    const computed = calculateBattleDamage(context, state, damage, answers);
    // Keep the calculation atomic. Neither LP nor mandatory replacements are committed while choosing.
    for (const [index, offer] of (computed.value.offers ?? []).entries()) {
      const answer = answers[index];
      const { host, playerId } = offer;
      if (!answer) return { value: { ...state, priorityPlayerId: playerId,
        battleContinuation: { ...damage, materialReplacement: { host, answers,
          ...(offer.substitutes.length && { substitutes: offer.substitutes.map(o => cardObjectIdOf(o.candidate.card)),
            allowMaterial: offer.effectId !== undefined }) } } }, timingPoints: [] };
      if (!isSameCardObject(host, answer.host)) throw new Error("Changed battle replacement host");
      if (answer.substitute) {
        const selected = offer.substitutes.find(o => isSameCardObject(o.candidate.card, answer.substitute!));
        if (!selected || answer.materialIndex !== null) throw new Error("Invalid battle substitute");
        substitutes.push(selected);
        continue;
      }
      if (answer.materialIndex === null) continue;
      if (offer.effectId === undefined) throw new Error("Missing material replacement effect");
      const material = materialPaymentOptions(state.players, playerId, host)[answer.materialIndex];
      if (!material) throw new Error("Missing battle replacement material");
      detachments.push({ instanceId: material.card.instanceId,
        cause: { source: "rule", rule: "substitute_destruction", host, playerId, effectId: offer.effectId } });
    }
    if (answers.length !== (computed.value.offers?.length ?? 0)) throw new Error("Unexpected battle replacement");
    calculation = computed.value.calculation; next = computed.value.state;
    computed.eventGroups.forEach(group => builder.appendEventGroup(group));
    // The destruction decision already suppresses a doomed source, while
    // calculation-only bonuses have not yet expired.
    builder.closeTimingPoint("damage_calculation_completed", context.replay && next.status === "playing"
      ? { ...next, battleContinuation: { ...damage, calculation } } : next);
    if (next.status === "finished") return { value: next, timingPoints: builder.takeClosedTimingPoints() };
    const expiry = expireStatEffects(next, cause);
    next = expiry.value;
    if (expiry.eventGroups.length) builder.appendOperation(expiry);
  }
  const timing = damageTimingSchema.options[damageTimingSchema.options.indexOf(damage.timing) + 1]!;
  const { triggerScope: _scope, ...rest } = next;
  const { firstTimingChain: _firstChain, materialReplacement: _replacement, ...previousTiming } = damage;
  if (damage.timing === "calculation") delete previousTiming.deferredTargetDestruction;
  const continuation = { ...previousTiming, timing, calculation, firstOpportunity: "open" as const };
  let ready: PlayingGameState = { ...rest, priorityPlayerId: state.activePlayerId, battleContinuation: continuation };
  const combatants = (timing === "before_calculation" || timing === "calculation") ? freezeCurrentDamageCombatants(ready) : undefined;
  builder.appendEventGroup(createEventGroup([{ type: "damage_timing_ended", declaration: damage.declaration, timing: damage.timing, cause }]));
  builder.appendEventGroup(createEventGroup([{ type: "damage_timing_started", declaration: damage.declaration, timing, cause,
    ...(combatants === undefined ? {} : { combatants }) }]));
  for (const { instanceId, cause } of detachments) {
    const moved = detachMaterial(ready.players, cause.playerId, instanceId, cause, cause.host);
    if (!moved) throw new Error("Lost replacement material");
    ready = { ...ready, players: moved.players };
    builder.appendEventGroup(createEventGroup(moved.events));
  }
  for (const { candidate, cause } of substitutes) {
    const guard = replaceWithGuard(ready, candidate.card, cause);
    if (guard) {
      ready = guard.value;
      builder.appendOperation(guard);
    } else {
      const destroyed = destroyCardsWithEvents(ready.players, [candidate], cause, context);
      const groups = [...destroyed.eventGroups];
      ready = settleEquipment({ ...ready, players: destroyed.value }, groups, context, ready);
      groups.forEach(group => builder.appendEventGroup(group));
    }
  }
  if (timing === "after_calculation" && calculation.status === "calculated" && damage.deferredTargetDestruction) {
    const aftermath = destroyDeferredTargets(context, ready, damage.deferredTargetDestruction);
    ready = aftermath.value;
    aftermath.eventGroups.forEach(group => builder.appendEventGroup(group));
  }
  builder.closeTimingPoint("damage_timing_transition_completed", ready);
  if (timing === "before_calculation") {
    const flipped = collectFlip(context, flipBattleTarget(ready, continuation)); ready = flipped.value;
    if (flipped.eventGroups.length > 0) { builder.appendOperation(flipped); builder.closeTimingPoint("damage_timing_transition_completed", ready); }
  }
  if (timing === "end") {
    const moved = moveBattleDestroyedMonsters(ready, continuation, context); ready = moved.value;
    if (moved.eventGroups.length > 0) { builder.appendOperation(moved); builder.closeTimingPoint("battle_destruction_movement_completed", ready); }
    const defended = applyDefenseAfterAttack(context, ready, continuation);
    ready = defended.value;
    if (defended.eventGroups.length > 0) {
      builder.appendOperation(defended);
      builder.closeTimingPoint("defense_after_attack_completed", ready);
    }
  }
  return { value: ready, timingPoints: builder.takeClosedTimingPoints() };
}
