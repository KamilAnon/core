import { destroyForMissingControlZone, transferControl } from "./control-transfer.js";
export { destroyForMissingControlZone } from "./control-transfer.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import { expiresAtTurnBoundary } from "../../domain/turn-deadline.js";
import type { PlayerInput } from "../../domain/input.js";
import { emptyMainMonsterIndices, monsterAt, monsterSlots } from "../../domain/monster-zones.js";
import { getOpponentPlayerId, type PlayerId, type PlayingGameState } from "../../domain/state.js";
import type { TemporaryControl } from "../../domain/temporary-control.js";
import type { EventCause, EventGroupDraft } from "../../domain/timeline.js";
import { destroyCardsWithEvents } from "../effects/destroy.js";
import { settleEquipment } from "../equip.js";
import { GameRuleError } from "../errors.js";
import { sameHistoryIdentity } from "../history-binding.js";
import { eventCause, type DraftGroupResult } from "../timeline.js";
import { conflictsWithFaceUpName } from "./unique-face-up-name.js";
import type { MandatoryPhaseProcessingRule, RuleContext } from "./context.js";

type ReturnControl = Extract<PlayerInput, { type: "return_control" }>;

export function gainControl(context: RuleContext, state: PlayingGameState, playerId: PlayerId, fromZoneIndex: number,
  zoneIndex: number, cause: EventCause, grant: TemporaryControl | "permanent"): DraftGroupResult {
  const { players, group } = transferControl(state, playerId, fromZoneIndex, zoneIndex, cause, grant);
  const next = { ...state, players };
  if (grant !== "permanent" && grant.lifetime.type === "while_targeted") {
    const target = monsterAt(players[playerId], zoneIndex)!;
    next.destructionLinks = [...state.destructionLinks ?? [], {
      control: true, source: grant.source, monster: cardObjectIdOf(target),
    }];
  }
  const card = monsterAt(players[playerId], zoneIndex)!;
  if (card.position === "face_down_defense" || !conflictsWithFaceUpName(context, next, card, playerId))
    return { value: next, eventGroups: [group] };

  const destroyed = destroyCardsWithEvents(players, [{ card, playerId, zone: "monster_zone", zoneIndex }],
    { source: "rule", rule: "unique_face_up_name", playerId, turnNumber: state.turnNumber }, context);
  return { value: { ...next, players: destroyed.value }, eventGroups: [group, ...destroyed.eventGroups] };
}

function due(state: PlayingGameState, id: PlayerId, boundary: "end_phase" | "turn_end" = "end_phase") {
  return monsterSlots(state.players[getOpponentPlayerId(id)]).flatMap((card, index) =>
    card?.temporaryControl?.returnTo === id &&
    expiresAtTurnBoundary(card.temporaryControl, state.turnNumber, boundary) ? [index] : []);
}

export function controlReturns(state: PlayingGameState, playerId: PlayerId): ReturnControl[] {
  if (state.phase !== "end" || state.phaseLifecycle !== "open" || state.priorityPlayerId !== playerId ||
      state.pendingEffectResolution || state.triggerTiming || state.quickTiming || state.handAdjustment ||
      state.chainLifecycle && state.chainLifecycle.status !== "idle") return [];
  return placementsFor(state, playerId, due(state, playerId));
}

function placementsFor(state: PlayingGameState, playerId: PlayerId, indices: readonly number[]): ReturnControl[] {
  const zones = emptyMainMonsterIndices(state.players[playerId]);
  const placements = zones.length ? zones : [undefined];
  return indices.flatMap(fromZoneIndex => placements.map(zoneIndex =>
    ({ type: "return_control" as const, playerId, fromZoneIndex, ...(zoneIndex !== undefined && { zoneIndex }), turnNumber: state.turnNumber })));
}

export const controlObligation: MandatoryPhaseProcessingRule = {
  id: "return_control", scope: { kind: "phase", phase: "end" },
  hasObligation: (state, id) => state.phaseLifecycle === "open" && due(state, id).length > 0,
  enumerateActions: controlReturns,
};

export function returnControl(context: RuleContext, state: PlayingGameState, input: ReturnControl): DraftGroupResult {
  if (!controlReturns(state, input.playerId).some(option => sameHistoryIdentity(option, input)))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No matching End Phase return");
  return placeReturn(context, { ...state, pendingProgression: null, priorityPlayerId: state.activePlayerId,
    completedActionCount: state.completedActionCount + 1 }, input);
}

function placeReturn(context: RuleContext, next: PlayingGameState, input: ReturnControl) {
  if (input.zoneIndex === undefined) {
    const destroyed = destroyForMissingControlZone(context, next, getOpponentPlayerId(input.playerId), input.fromZoneIndex);
    const groups = [...destroyed.eventGroups];
    return { value: settleEquipment({ ...next, players: destroyed.value }, groups), eventGroups: groups };
  }
  const { players, group } = transferControl(next, input.playerId, input.fromZoneIndex, input.zoneIndex, eventCause(input));
  return { value: { ...next, players }, eventGroups: [group] };
}

// Resolve choices on a preview board. Until every placement is bound, no player sees
// a half-finished turn or gets a new opportunity to activate a card.
export function turnEndControls(context: RuleContext, state: PlayingGameState): DraftGroupResult & { options: ReturnControl[] } {
  const { turnEndReturns = [], ...initial } = state;
  let current: PlayingGameState = initial;
  const groups: EventGroupDraft[] = [];
  let index = 0;
  for (const playerId of [state.activePlayerId, getOpponentPlayerId(state.activePlayerId)]) {
    for (const slot of due(current, playerId, "turn_end")) {
      const options = placementsFor(current, playerId, [slot]);
      const answer = turnEndReturns[index++];
      if (!answer) return { options, value: current, eventGroups: groups };
      if (!options.some(option => sameHistoryIdentity(option, answer)))
        throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Invalid turn-end control placement");
      const placed = placeReturn(context, current, answer);
      current = placed.value;
      groups.push(...placed.eventGroups);
    }
  }
  if (index !== turnEndReturns.length)
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No further turn-end return");
  return { options: [], value: current, eventGroups: groups };
}
