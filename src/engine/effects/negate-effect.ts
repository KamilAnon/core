import { chainLifecycleSchema, type ChainReference } from "../../domain/chain.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { EventCause } from "../../domain/timeline.js";
import { createEventGroup, type DraftGroupResult } from "../timeline.js";

/** The frozen direct response determines the target, independent of all live card locations. */
export function negateRespondedEffect(
  state: PlayingGameState,
  currentReference: ChainReference | undefined,
  cause: EventCause,
): DraftGroupResult {
  const lifecycle = state.chainLifecycle;
  if (lifecycle?.status !== "chain_resolving" || currentReference === undefined) {
    throw new Error("Effect negation requires current Chain context");
  }
  chainLifecycleSchema.parse(lifecycle);
  const current = lifecycle.chains[lifecycle.currentChainNumber - 1];
  const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
  if (current === undefined || current.resolutionStatus !== "pending" || current.effectNegation !== undefined || current.activationNegation !== undefined ||
      currentReference.sequenceId !== lifecycle.sequenceId || currentReference.chainNumber !== current.chainNumber ||
      !same(currentReference.activationEvent, current.activationEvent) || !("source" in cause) || cause.source !== "effect_resolution" ||
      !same(cause.activationEvent, current.activationEvent) || cause.activatingPlayerId !== current.activatingPlayerId) {
    throw new Error("Effect negation current identity invariant violated");
  }
  const targetReference = current.respondsTo;
  const target = targetReference === undefined ? undefined : lifecycle.chains[targetReference.chainNumber - 1];
  if (targetReference === undefined || target === undefined || target.resolutionStatus !== "pending" ||
      target.effectNegation !== undefined || target.activationNegation !== undefined || targetReference.sequenceId !== lifecycle.sequenceId ||
      target.chainNumber !== current.chainNumber - 1 || !same(target.activationEvent, targetReference.activationEvent)) {
    throw new Error("Effect negation target invariant violated");
  }
  const value: PlayingGameState = { ...state, chainLifecycle: chainLifecycleSchema.parse({ ...lifecycle,
    chains: lifecycle.chains.map((chain) => chain.chainNumber === target.chainNumber
      ? { ...chain, effectNegation: { source: currentReference } } : chain),
  }) };
  return { value, eventGroups: [createEventGroup([{
    type: "chain_effect_negated", cause, target: targetReference, source: currentReference,
  }])] };
}
