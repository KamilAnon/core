import type { PostActionQuickTiming } from "../domain/quick-timing.js";
import type { PlayingGameState } from "../domain/state.js";
import type { DomainEventDraft, GameTimeline, TimingPoint, TimingPointDraft } from "../domain/timeline.js";
import { startPriorityExchange } from "./priority-exchange.js";
import { commitTimingPointDrafts, createEventGroup } from "./timeline.js";

export function commitOpeningPostActionQuickTiming(
  state: PlayingGameState,
  drafts: readonly TimingPointDraft[],
  timeline: GameTimeline,
  preferredSourceType?: DomainEventDraft["type"],
): { readonly state: PlayingGameState; readonly timingPoints: readonly TimingPoint[] } {
  const lastDraft = drafts.at(-1);
  if (lastDraft === undefined) throw new Error("Post-action quick timing requires a completed timing point");
  const timingPointId = (timeline.timingPoints.at(-1)?.timingPointId ?? -1) + drafts.length;
  const sourceGroupIndex = preferredSourceType === undefined ? 0 : lastDraft.eventGroups.findIndex(
    (group) => group.events.some((event) => event.type === preferredSourceType),
  );
  if (sourceGroupIndex < 0) throw new Error(`Quick-timing source event ${preferredSourceType} is missing`);
  const sourceGroup = lastDraft.eventGroups[sourceGroupIndex];
  const sourceEventIndex = preferredSourceType === undefined ? 0 : sourceGroup!.events.findIndex(
    (event) => event.type === preferredSourceType,
  );
  const sourceEvent = sourceGroup?.events[sourceEventIndex];
  if (sourceEvent === undefined) throw new Error("Post-action quick timing requires a source event");
  const sourceReference = { timingPointId, eventGroupId: sourceGroupIndex, eventId: sourceEventIndex };
  const finalDraft: TimingPointDraft = {
    ...lastDraft,
    eventGroups: [...lastDraft.eventGroups, createEventGroup([{
      type: "quick_timing_opened", cause: sourceEvent.cause,
      sourceTimingPointId: timingPointId, windowType: "post_action",
      firstResponderId: state.activePlayerId,
    }])],
  };
  const committed = commitTimingPointDrafts(timeline, [...drafts.slice(0, -1), finalDraft]);
  const quickTiming: PostActionQuickTiming = {
    status: "post_action",
    window: {
      ...(state.battleContinuation === undefined ? {} : { damageResume: { declaration: state.battleContinuation.declaration, timing: state.battleContinuation.timing } }),
      windowType: "free_timing", sourceTimingPointIds: [timingPointId],
      sourceEvents: [sourceReference], responsePolicy: "open_priority_exchange",
      resume: state.attackContext === undefined ? "open_game_state" : "resume_attack",
      ...(state.attackContext === undefined ? {} : { attackResume: { kind: "attack", declaration: state.attackContext.declaration } }),
    },
    priorityExchange: startPriorityExchange(state.activePlayerId),
  };
  return { state: { ...state, priorityPlayerId: state.activePlayerId, pendingProgression: null, quickTiming }, timingPoints: committed };
}
