import type { GameState, PlayingGameState } from "../domain/state.js";
import { assertQuotaResponsibilities } from "./card-activation-validation.js";
import type { RuleContext } from "./rules/context.js";
import type { TimingPoint } from "../domain/timeline.js";
import { domainEventSchema, flattenTimeline } from "../domain/timeline.js";
import { isActivationEvent, sameHistoryIdentity as same } from "./history-binding.js";
import { activationUsage, reserveCardActivation, completeCardActivation } from "./rules/card-name-card-activation-usage.js";

const canonicalLedger = (state: PlayingGameState) => (state.cardNameCardActivationTurnUsages ?? [])
  .map(e => ({ ...e, reservations: [...e.reservations].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) }))
  .sort((a, b) => a.playerId - b.playerId || a.cardDefinitionId - b.cardDefinitionId);
/** Reconcile only this transaction's responsibility facts against its actual input quota. */
export function assertCardActivationDelta(before: PlayingGameState, points: readonly TimingPoint[], after: GameState, context: Pick<RuleContext, "cardsById">): void {
  let tracked = before;
  const added = flattenTimeline({ schemaVersion: 4, timingPoints: points });
  assertQuotaResponsibilities(context, points, before.cardNameCardActivationTurnUsages);
  let finished = false;
  for (const event of added) {
    if (event.type === "turn_started") {
      if (event.turnNumber !== tracked.turnNumber + 1) throw new Error("Quota reset requires the actual next turn");
      tracked = { ...tracked, turnNumber: event.turnNumber, cardNameCardActivationTurnUsages: [] };
    }
    if (event.type === "game_finished") finished = true;
    if (event.type !== "card_name_card_activation_reserved" && event.type !== "card_name_card_activation_consumed" && event.type !== "card_name_card_activation_released") continue;
    if (finished || event.turnNumber !== tracked.turnNumber) throw new Error("Quota event has an invalid transaction turn");
    if (event.type === "card_name_card_activation_reserved") {
      tracked = reserveCardActivation(tracked, event.playerId, event.card, { scope: "card_name_card_activation", maximumActivationsPerTurn: event.maximumActivationsPerTurn }, event.activation, event.cause).value;
    } else {
      tracked = completeCardActivation(tracked, event.activation, event.type === "card_name_card_activation_consumed" ? "consume" : "release", event.cause).value;
    }
    const entry = activationUsage(tracked, event.playerId, event.cardDefinitionId)!;
    if (entry.consumedCount !== event.consumedCountAfter || entry.reservations.length !== event.reservedCountAfter)
      throw new Error("Quota delta summary differs from the input baseline");
  }
  if (after.status === "finished") {
    if (!finished) throw new Error("Terminal quota cleanup requires its game-finished fact");
    return;
  }
  if (finished || after.turnNumber !== tracked.turnNumber || !same(canonicalLedger(tracked), canonicalLedger(after)))
    throw new Error("Quota state change and transaction events disagree");
}

/** The new transaction freezes its actual input context; earlier states remain independent. */
export function assertActivationContextDelta(before: PlayingGameState, points: readonly TimingPoint[]): void {
  for (const point of points) for (const group of point.eventGroups) for (const event of group.events) {
    if (!isActivationEvent(event)) continue;
    const fields = domainEventSchema.parse(event);
    if (!isActivationEvent(fields)) throw new Error("Expected activation event");
    if (fields.activationContext.turnNumber !== before.turnNumber || fields.activationContext.phase !== before.phase ||
        fields.activationContext.turnPlayerId !== before.activePlayerId ||
        fields.activationContext.battleStep !== before.battleStep ||
        fields.activationContext.damageTiming !== before.battleContinuation?.timing)
      throw new Error("Activation context differs from its responsibility state");
    if (!("inputType" in event.cause) || event.cause.playerId !== event.playerId ||
        group.events.filter(e => e.type === "chain_added" && e.playerId === event.playerId).length !== 1)
      throw new Error("Activation must share its responsible input and Chain member");
  }
}

/** Reconcile position changes with directly produced facts, in both execution modes. */
export function assertBattleStepDelta(
  before: PlayingGameState, input: import("../domain/input.js").PlayerInput,
  points: readonly TimingPoint[], after: GameState,
): void {
  const events = flattenTimeline({ schemaVersion: 4, timingPoints: points });
  const steps = events.filter(e => e.type === "battle_step_started" || e.type === "battle_step_ended");
  let position = before.phase === "battle" ? before.battleStep : undefined;
  let destination: string | undefined;
  let terminal = false;
  for (const event of events) {
    if (event.type === "game_finished") terminal = true;
    if (event.type !== "battle_step_started" && event.type !== "battle_step_ended") continue;
    domainEventSchema.parse(event);
    if (terminal || event.turnNumber !== before.turnNumber || event.turnPlayerId !== before.activePlayerId)
      throw new Error("Battle step fact has invalid terminal or turn context");
    const point = points.find(p => p.eventGroups.some(g => g.events.includes(event)));
    const prior = steps[steps.indexOf(event) - 1];
    const attackEntry = event.type === "battle_step_ended" ? event.next === "damage" : event.step === "damage";
    const ruleReturn = event.type === "battle_step_ended" ? event.step === "damage" : prior?.type === "battle_step_ended" && prior.step === "damage";
    const cause = event.cause;
    if (attackEntry) {
      const declaration = events.find(e => e.type === "attack_declared");
      const confirmed = events.find(e => e.type === "damage_entry_confirmed");
      const immediate = (input.type === "attack_monster" || input.type === "attack_player") &&
        events.filter(e => e.type === "attack_declared").length === 1 && declaration !== undefined &&
        events.indexOf(declaration) < events.indexOf(event);
      const delayed = before.attackContext?.stage === "damage_confirmation" && input.type === "pass" &&
        input.playerId === before.attackContext.target.playerId && confirmed?.type === "damage_entry_confirmed" &&
        same(confirmed.declaration, before.attackContext.declaration) && same(confirmed.request, before.attackContext.request) &&
        events.indexOf(confirmed) < events.indexOf(event);
      if (!("inputType" in cause) || cause.inputType !== input.type || cause.playerId !== input.playerId || (!immediate && !delayed))
        throw new Error("Damage entry requires its prior declaration and accurate confirmation");
    } else if (ruleReturn) {
      if (!("source" in cause) || cause.source !== "rule" || cause.rule !== "complete_damage_step" ||
          cause.playerId !== before.activePlayerId || cause.turnNumber !== before.turnNumber)
        throw new Error("Damage completion requires its rule cause");
    } else if ("source" in cause && cause.source === "effect_resolution") {
      if (input.type !== "resolve_pending_effect" || before.battleStep !== "battle" ||
          !same(cause.activationEvent, before.pendingBattleEnd?.activationEvent ?? before.pendingEffectResolution?.activationEvent) ||
          (event.type === "battle_step_ended" ? event.next !== "end" : event.step !== "end") ||
          !events.some(e => e.type === "chain_ended"))
        throw new Error("Effect-driven battle end requires completion of its chain");
    } else if (!("inputType" in cause) || cause.inputType !== input.type || cause.playerId !== input.playerId ||
        input.type !== "pass" || input.playerId === before.activePlayerId || before.pendingProgression === null ||
        before.quickTiming !== undefined || before.triggerTiming !== undefined || before.mandatoryPhaseActionWindow !== undefined ||
        events.filter(e => e.type === "progression_confirmed").length !== 1) {
      throw new Error("Battle progression requires the second open-state confirmation");
    }
    const phaseBoundary = event.type === "battle_step_ended" ? event.next === "next_phase" : before.phase !== "battle";
    if (!point || point.closedBy !== (phaseBoundary ? "phase_transition_completed" : "battle_step_transition_completed"))
      throw new Error("Battle progression has the wrong timing boundary");
    if (event.type === "battle_step_ended") {
      if (position !== event.step || destination !== undefined) throw new Error("Battle completion mismatches position");
      position = undefined; destination = event.next;
    } else {
      if (position !== undefined || (destination === undefined ? event.step !== "start" : destination !== event.step))
        throw new Error("Battle entry mismatches destination");
      if (prior?.type === "battle_step_ended") {
        const endGroup = point.eventGroups.findIndex(g => g.events.includes(prior));
        const startGroup = point.eventGroups.findIndex(g => g.events.includes(event));
        if (endGroup < 0 || endGroup >= startGroup) throw new Error("Step edge requires ordered groups in one boundary");
      }
      position = event.step; destination = undefined;
    }
  }
  if ((input.type === "attack_monster" || input.type === "attack_player") && steps.length > 0 && (steps.length !== 2 ||
      steps[0]?.type !== "battle_step_ended" || steps[0].step !== "battle" || steps[0].next !== "damage" ||
      steps[1]?.type !== "battle_step_started" || steps[1].step !== "damage"))
    throw new Error("Attack must commit its complete damage entry, including terminal attacks");
  if (after.status === "playing" && (position !== after.battleStep ||
      (destination !== undefined && destination !== "next_phase")))
    throw new Error("Battle position delta requires exactly its step events");
  if (after.status === "playing") {
    if ((after.battleStep === "damage") !== (after.battleContinuation !== undefined) ||
        (after.phase === "battle") !== (after.battleStep !== undefined)) throw new Error("Missing or stale battle position");
    const lifecycle = after.chainLifecycle;
    if (lifecycle && lifecycle.status !== "idle" &&
        (lifecycle.resumeState.battleStep !== after.battleStep || lifecycle.chains.some(c => c.continuation.battleStepAtActivation !== after.battleStep)))
      throw new Error("Live Chain must preserve one battle step");
  }
  for (const event of events) {
    if (["priority_passed", "progression_confirmed", "mandatory_phase_action_window_opened",
      "mandatory_phase_action_window_consumed", "progression_cancelled"].includes(event.type) &&
        "battleStep" in event && event.battleStep !== before.battleStep)
      throw new Error("Progression fact has the wrong battle position");
    if (before.phase === "battle" && (event.type === "priority_passed" || event.type === "progression_confirmed" ||
        event.type === "mandatory_phase_action_window_opened" || event.type === "mandatory_phase_action_window_consumed" || event.type === "progression_cancelled") &&
        event.battleStep !== before.battleStep) throw new Error("Battle progression fact requires its step context");
  }
  if (before.phase === "end" || before.phase === "standby") {
    const cancellations = events.filter(e => e.type === "progression_cancelled");
    const activation = events.find(e => e.type === "monster_effect_activated");
    if (before.pendingProgression === "next_phase" && activation &&
        events.some(e => e.type === "chain_added" && e.chainNumber === 1 && e.spellSpeed === 1)) {
      const point = points.find(p => p.eventGroups.some(g => g.events.some(e => e === activation)));
      const index = point?.eventGroups.findIndex(g => g.events.some(e => e === activation)) ?? -1;
      const prior = point?.eventGroups[index - 1];
      const cancel = cancellations[0];
      if (point?.closedBy !== "effect_activated" || cancellations.length !== 1 || !cancel ||
          prior?.events.length !== 1 || prior.events[0] !== cancel || !same(cancel.cause, activation.cause) ||
          cancel.reason !== "action_activated" || cancel.progression !== "next_phase" ||
          after.status !== "playing" || after.pendingProgression !== null ||
          after.chainLifecycle?.status !== "chain_building" || after.chainLifecycle.resumeState.pendingProgression !== null ||
          after.chainLifecycle.resumeState.priorityPlayerId !== before.activePlayerId)
        throw new Error("Phase activation must cancel the pass before Chain 1 and restore turn player priority");
    } else if (cancellations.some(e => e.reason === "action_activated")) {
      throw new Error("Unexpected Phase activation cancellation");
    }
  }
  const activations = events.filter(isActivationEvent);
  if (before.phase === "battle" && activations.length > 0 &&
      (before.pendingProgression !== null || before.mandatoryPhaseActionWindow !== undefined)) {
    const cancelled = events.filter(e => e.type === "progression_cancelled");
    if (cancelled.length !== 1 || cancelled[0]?.type !== "progression_cancelled" ||
        cancelled[0].progression !== (before.pendingProgression ?? before.mandatoryPhaseActionWindow?.progression) ||
        cancelled[0].reason !== "action_activated" || after.status === "playing" && after.pendingProgression !== null)
      throw new Error("Battle activation must cancel exactly one ending attempt");
  }
}
