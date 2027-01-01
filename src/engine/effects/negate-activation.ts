import type { EffectResolutionResult } from "../../domain/effect-resolution-result.js";
import { revokeActivationOaths } from "../player-influences.js";
import { chainLifecycleSchema, type ChainReference } from "../../domain/chain.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { EventCause, EventGroupDraft } from "../../domain/timeline.js";
import { completeCardActivation, hasCardActivationReservation } from "../rules/card-name-card-activation-usage.js";
import { createEventGroup, type DraftGroupResult } from "../timeline.js";

/** The frozen direct response determines the target, independent of all live card locations. */
export function negateRespondedActivation(
  state: PlayingGameState,
  currentReference: ChainReference | undefined,
  cause: EventCause,
): DraftGroupResult & {
  result: Extract<EffectResolutionResult, { succeeded: true }>;
  negated: EventGroupDraft;
  consequences: EventGroupDraft[];
} {
  const lifecycle = state.chainLifecycle;
  if (lifecycle?.status !== "chain_resolving" || currentReference === undefined) {
    throw new Error("Activation negation requires current Chain context");
  }
  chainLifecycleSchema.parse(lifecycle);
  const current = lifecycle.chains[lifecycle.currentChainNumber - 1];
  const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
  if (current === undefined || current.resolutionStatus !== "pending" || current.effectNegation !== undefined || current.activationNegation !== undefined ||
      currentReference.sequenceId !== lifecycle.sequenceId || currentReference.chainNumber !== current.chainNumber ||
      !same(currentReference.activationEvent, current.activationEvent) || !("source" in cause) || cause.source !== "effect_resolution" ||
      !same(cause.activationEvent, current.activationEvent) || cause.activatingPlayerId !== current.activatingPlayerId) {
    throw new Error("Activation negation current identity invariant violated");
  }
  const targetReference = current.respondsTo;
  const target = targetReference === undefined ? undefined : lifecycle.chains[targetReference.chainNumber - 1];
  if (targetReference === undefined || target === undefined || target.resolutionStatus !== "pending" ||
      target.effectNegation !== undefined || target.activationNegation !== undefined ||
      targetReference.sequenceId !== lifecycle.sequenceId ||
      target.chainNumber !== current.chainNumber - 1 || !same(target.activationEvent, targetReference.activationEvent)) {
    throw new Error("Activation negation target invariant violated");
  }
  const value: PlayingGameState = { ...state, chainLifecycle: chainLifecycleSchema.parse({ ...lifecycle,
    chains: lifecycle.chains.map((chain) => chain.chainNumber === target.chainNumber
      ? { ...chain, activationNegation: { source: currentReference } } : chain),
  }) };
  const released = hasCardActivationReservation(value, targetReference)
    ? completeCardActivation(value, targetReference, "release", cause) : { value, eventGroups: [] };
  const revoked = revokeActivationOaths(released.value, targetReference, currentReference, cause);
  const result: EffectResolutionResult = { succeeded: true, negatedActivation: {
    reference: targetReference, source: { card: target.continuation.sourceCard,
      playerId: target.activatingPlayerId, zone: target.continuation.sourceZone,
      zoneIndex: target.continuation.sourceZoneIndex },
  } };
  const negated = createEventGroup([{
    type: "chain_activation_negated", cause, target: targetReference, source: currentReference,
  }]);
  const consequences = [...released.eventGroups, ...revoked.eventGroups];
  return { result, value: revoked.value, negated, consequences, eventGroups: [negated, ...consequences] };
}
