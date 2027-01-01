import type { ChainPassInput } from "../../domain/input.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { TimelineTransitionResult } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { passPriorityExchange } from "../priority-exchange.js";
import { createEventGroup, createRuleTimingBuilder, eventCause } from "../timeline.js";

export function applyChainPassRule(
  state: PlayingGameState,
  input: ChainPassInput,
): TimelineTransitionResult<PlayingGameState> {
  const lifecycle = state.chainLifecycle;
  if (lifecycle?.status !== "chain_building") {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No Chain is accepting responses");
  }
  const lastChain = lifecycle.chains.at(-1);
  if (input.sequenceId !== lifecycle.sequenceId || input.chainNumber !== lastChain?.chainNumber) {
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Chain response context is stale or invalid");
  }
  const pass = passPriorityExchange(lifecycle.priorityExchange, input.playerId);
  const nextResponderId = pass.status === "transferred"
    ? pass.exchange.currentResponderId
    : lastChain.activatingPlayerId;
  const builder = createRuleTimingBuilder();
  builder.appendEventGroup(createEventGroup([{
    type: "chain_response_passed",
    cause: eventCause(input),
    sequenceId: lifecycle.sequenceId,
    chainNumber: lastChain.chainNumber,
    playerId: input.playerId,
    toPlayerId: nextResponderId,
  }]));
  builder.closeTimingPoint("priority_passed");

  if (pass.status === "transferred") {
    return {
      value: {
        ...state,
        priorityPlayerId: pass.exchange.currentResponderId,
        chainLifecycle: { ...lifecycle, priorityExchange: pass.exchange },
        completedActionCount: state.completedActionCount + 1,
      },
      timingPoints: builder.takeClosedTimingPoints(),
    };
  }

  return {
    value: {
      ...state,
      priorityPlayerId: lastChain.activatingPlayerId,
      pendingEffectResolution: lastChain.continuation,
      chainLifecycle: {
        status: "chain_resolving",
        sequenceId: lifecycle.sequenceId,
        chains: lifecycle.chains,
        window: {
          ...lifecycle.window,
          responsePolicy: "suppressed_during_chain_resolution",
        },
        resumeState: lifecycle.resumeState,
        currentChainNumber: lastChain.chainNumber,
      },
      completedActionCount: state.completedActionCount + 1,
    },
    timingPoints: builder.takeClosedTimingPoints(),
  };
}
