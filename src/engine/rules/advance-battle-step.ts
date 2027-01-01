import type { PlayingGameState } from "../../domain/state.js";
import type { EventCause } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { createEventGroup, createRuleTimingBuilder } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { returnBanishedMonsters } from "./return-banished-monsters.js";

export function advanceBattleStep(context: RuleContext, state: PlayingGameState, cause: EventCause) {
  if (state.phase !== "battle" || (state.battleStep !== "start" && state.battleStep !== "battle"))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No next battle step from this position");
  const next = state.battleStep === "start" ? "battle" as const : "end" as const;
  const builder = createRuleTimingBuilder();
  builder.appendEventGroup(createEventGroup([{
    type: "battle_step_ended", cause, turnNumber: state.turnNumber,
    turnPlayerId: state.activePlayerId, phase: "battle", step: state.battleStep, next,
  }]));
  builder.appendEventGroup(createEventGroup([{
    type: "battle_step_started", cause, turnNumber: state.turnNumber,
    turnPlayerId: state.activePlayerId, phase: "battle", step: next,
  }]));
  const returned = next === "end" ? returnBanishedMonsters(context, state, cause) : undefined;
  returned?.eventGroups.forEach(group => builder.appendEventGroup(group));
  builder.closeTimingPoint("battle_step_transition_completed");
  return { value: { ...returned?.value ?? state, battleStep: next, priorityPlayerId: state.activePlayerId,
    pendingProgression: null },
    timingPoints: builder.takeClosedTimingPoints() };
}
