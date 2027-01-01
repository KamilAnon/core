import type { SpellSpeed } from "../domain/spell-speed.js";
import { assertContinuationHistoryIdentity, bindHistoryChainReference, sameHistoryIdentity as same } from "./history-binding.js";
import { assertValidActivationHistory } from "./activation-history.js";
import { chainLifecycleSchema, type Chain, type ChainLifecycle } from "../domain/chain.js";
import type { PendingEffectResolution } from "../domain/pending-effect.js";
import { getOpponentPlayerId, type PlayingGameState } from "../domain/state.js";
import type { GameTimeline } from "../domain/timeline.js";
import { resetPriorityExchangeAfterAction } from "./priority-exchange.js";

export function createInitialChainLifecycle(
  stateBeforeActivation: PlayingGameState,
  continuation: PendingEffectResolution,
  spellSpeed: SpellSpeed,
): Extract<ChainLifecycle, { status: "chain_building" }> {
  const sequenceId = `chain:${continuation.continuationId}`;
  const first: Chain = {
    sequenceId,
    chainNumber: 1,
    activatingPlayerId: continuation.activatingPlayerId,
    spellSpeed,
    continuation,
    activationEvent: continuation.activationEvent,
    resolutionStatus: "pending",
  };
  const parsed = chainLifecycleSchema.parse({
    status: "chain_building",
    sequenceId,
    chains: [first],
    window: {
      ...(continuation.damageResume === undefined ? {} : { damageResume: continuation.damageResume }),
      windowType: "chain_response",
      sourceTimingPointIds: [continuation.activationEvent.timingPointId],
      sourceEvents: [continuation.activationEvent],
      responsePolicy: "open_priority_exchange",
      resume: "continue_chain_resolution",
    },
    resumeState: {
      ...(stateBeforeActivation.battleStep === undefined ? {} : { battleStep: stateBeforeActivation.battleStep }),
      ...(stateBeforeActivation.attackContext === undefined ? {} : { attackResume: { kind: "attack", declaration: stateBeforeActivation.attackContext.declaration } }),
      ...(continuation.damageResume === undefined ? {} : { damageResume: continuation.damageResume }),
      priorityPlayerId: stateBeforeActivation.attackContext !== undefined ? stateBeforeActivation.activePlayerId : continuation.returnPriorityToActivePlayer
        ? stateBeforeActivation.activePlayerId
        : stateBeforeActivation.priorityPlayerId,
      pendingProgression: stateBeforeActivation.phase === "battle" || continuation.returnPriorityToActivePlayer
        ? null
        : stateBeforeActivation.pendingProgression,
    },
    priorityExchange: resetPriorityExchangeAfterAction(continuation.activatingPlayerId),
  });
  if (parsed.status !== "chain_building") throw new Error("Initial Chain lifecycle invariant violated");
  return parsed;
}

export function appendChain(
  lifecycle: Extract<ChainLifecycle, { status: "chain_building" }>,
  continuation: PendingEffectResolution,
  spellSpeed: SpellSpeed,
): Extract<ChainLifecycle, { status: "chain_building" }> {
  if (!same(lifecycle.resumeState.damageResume, continuation.damageResume))
    throw new Error("Chain response must preserve the exact damage timing");
  if (!same(lifecycle.resumeState.attackResume, continuation.attackResume))
    throw new Error("Chain response must resume the same declared attack");
  if (lifecycle.resumeState.battleStep !== continuation.battleStepAtActivation)
    throw new Error("Chain response must remain in the original battle step");
  const previous = lifecycle.chains.at(-1);
  if (previous === undefined) throw new Error("ChainSequence cannot be empty");
  if (spellSpeed < previous.spellSpeed && (spellSpeed !== 1 || previous.spellSpeed === 3)) {
    throw new Error("Response spell speed is lower than the previous Chain");
  }
  const next: Chain = {
    sequenceId: lifecycle.sequenceId,
    chainNumber: previous.chainNumber + 1,
    activatingPlayerId: continuation.activatingPlayerId,
    spellSpeed,
    continuation,
    activationEvent: continuation.activationEvent,
    respondsTo: {
      sequenceId: lifecycle.sequenceId,
      chainNumber: previous.chainNumber,
      activationEvent: previous.activationEvent,
    },
    resolutionStatus: "pending",
  };
  const parsed = chainLifecycleSchema.parse({
    ...lifecycle,
    chains: [...lifecycle.chains, next],
    window: {
      ...lifecycle.window,
      sourceTimingPointIds: [continuation.activationEvent.timingPointId],
      sourceEvents: [continuation.activationEvent],
    },
    priorityExchange: resetPriorityExchangeAfterAction(continuation.activatingPlayerId),
  });
  if (parsed.status !== "chain_building") throw new Error("Appended Chain lifecycle invariant violated");
  return parsed;
}

export function stateBuildingChain(
  activatedState: PlayingGameState,
  lifecycle: Extract<ChainLifecycle, { status: "chain_building" }>,
): PlayingGameState {
  const { pendingEffectResolution: _pending, quickTiming: _quickTiming, ...withoutPending } = activatedState;
  return {
    ...withoutPending,
    ...(activatedState.battleContinuation === undefined ? {} : { battleContinuation: { ...activatedState.battleContinuation, firstOpportunity: "consumed" as const,
      ...(activatedState.battleContinuation.firstOpportunity === "open" && activatedState.battleContinuation.firstTimingChain === undefined
        ? { firstTimingChain: { sequenceId: lifecycle.sequenceId, activationEvent: lifecycle.chains[0]!.activationEvent } } : {}),
    } }),
    ...(activatedState.phase === "battle" ? { pendingProgression: null } : {}),
    priorityPlayerId: getOpponentPlayerId(lifecycle.chains.at(-1)!.activatingPlayerId),
    chainLifecycle: lifecycle,
  };
}

export function assertValidChainLifecycle(
  state: PlayingGameState,
  timeline: GameTimeline,
): void {
  assertValidActivationHistory(state, timeline);
  const lifecycle = state.chainLifecycle;
  if (lifecycle === undefined) return;
  chainLifecycleSchema.parse(lifecycle);
  if (lifecycle.status === "idle") return;
  const negationEvents = timeline.timingPoints.flatMap((point) => point.eventGroups.flatMap((group) => group.events))
    .filter((event) => event.type === "chain_effect_negated")
    .filter((event) => event.target.sequenceId === lifecycle.sequenceId);
  for (const event of negationEvents) {
    const target = lifecycle.chains[event.target.chainNumber - 1];
    if (target?.effectNegation === undefined ||
        JSON.stringify(target.effectNegation.source) !== JSON.stringify(event.source)) {
      throw new Error("Chain negation event has no matching state fact");
    }
  }
  for (const chain of lifecycle.chains) {
    if (chain.effectNegation !== undefined) {
      const facts = negationEvents.filter((event) => event.target.chainNumber === chain.chainNumber &&
        JSON.stringify(event.target.activationEvent) === JSON.stringify(chain.activationEvent) &&
        JSON.stringify(event.source) === JSON.stringify(chain.effectNegation!.source) &&
        "source" in event.cause && event.cause.source === "effect_resolution" &&
        JSON.stringify(event.cause.activationEvent) === JSON.stringify(event.source.activationEvent));
      if (facts.length !== 1) throw new Error("Chain negation state must have exactly one responsibility event");
    }
    try { assertContinuationHistoryIdentity(chain.continuation, timeline); }
    catch (cause) { throw new Error(`Chain ${chain.chainNumber} has an invalid stable activation reference`, { cause }); }
    const { member } = bindHistoryChainReference(timeline, { sequenceId: chain.sequenceId,
      chainNumber: chain.chainNumber, activationEvent: chain.activationEvent });
    if (member.spellSpeed !== chain.spellSpeed || member.respondsToChainNumber !== chain.respondsTo?.chainNumber)
      throw new Error("Live Chain must match its actual member and response");
    const results = timeline.timingPoints.flatMap(p => p.eventGroups.flatMap(g => g.events)).filter(e =>
      e.type === "chain_resolved" && e.sequenceId === chain.sequenceId && e.chainNumber === chain.chainNumber);
    if (chain.resolutionStatus === "pending" ? results.length !== 0 : chain.resolutionStatus !== "activation_negated" &&
        (results.length !== 1 || results[0]?.type !== "chain_resolved" || results[0].outcome !== chain.resolutionStatus ||
          !same(results[0].targetNegation, chain.targetNegation) ||
          !same(results[0].fieldNegation, chain.fieldNegation) || !same(results[0].counterNegation, chain.counterNegation)))
      throw new Error("Live Chain result must match its history");
    if (chain.respondsTo) bindHistoryChainReference(timeline, chain.respondsTo);
  }
  if (lifecycle.status === "chain_resolving" && !same(state.pendingEffectResolution, lifecycle.chains[lifecycle.currentChainNumber - 1]?.continuation))
    throw new Error("Current processing continuation must match its live Chain");
}
