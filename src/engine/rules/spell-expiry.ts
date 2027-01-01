import type { PlayerInput } from "../../domain/input.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import { destroyCardsWithEvents } from "../effects/destroy.js";
import { settleEquipment } from "../equip.js";
import { GameRuleError } from "../errors.js";
import { eventCause } from "../timeline.js";
import type { MandatoryPhaseProcessingRule, RuleContext } from "./context.js";

type Expiration = Extract<PlayerInput, { type: "expire_spell" }>;

function due(state: PlayingGameState, playerId: PlayerId) {
  if (state.phase !== "end" || state.phaseLifecycle !== "open" || playerId === state.activePlayerId) return [];
  return state.players[playerId].spellTrapZone.flatMap((card, zoneIndex) =>
    card?.presentation === "face_up" && card.opponentTurnsRemaining === 0
      ? [{ card, playerId, zone: "spell_trap_zone" as const, zoneIndex }] : []);
}

function available(state: PlayingGameState, playerId: PlayerId) {
  if (state.priorityPlayerId !== playerId || state.pendingEffectResolution || state.triggerTiming ||
      state.quickTiming || state.handAdjustment || state.chainLifecycle && state.chainLifecycle.status !== "idle") return [];
  return due(state, playerId);
}

export function spellExpirations(state: PlayingGameState, playerId: PlayerId): Expiration[] {
  return available(state, playerId).map(({ card }) => ({
    type: "expire_spell", playerId, cardInstanceId: card.instanceId, zoneVersion: card.zoneVersion,
  }));
}

export const spellExpiryObligation: MandatoryPhaseProcessingRule = {
  id: "expire_spell", scope: { kind: "phase", phase: "end" },
  hasObligation: (state, id) => due(state, id).length > 0,
  enumerateActions: spellExpirations,
};

export function expireSpell(context: RuleContext, state: PlayingGameState, input: Expiration) {
  const { playerId, cardInstanceId, zoneVersion } = input;
  const target = available(state, playerId).find(({ card }) =>
    card.instanceId === cardInstanceId && card.zoneVersion === zoneVersion);
  if (!target)
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No matching spell to expire");
  const destroyed = destroyCardsWithEvents(state.players, [target], eventCause(input), context);
  const eventGroups = [...destroyed.eventGroups];
  const value = settleEquipment({ ...state, players: destroyed.value, pendingProgression: null,
    priorityPlayerId: state.activePlayerId, completedActionCount: state.completedActionCount + 1 },
    eventGroups, context, state);
  return { value, eventGroups };
}
