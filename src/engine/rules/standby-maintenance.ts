import type { PlayerInput } from "../../domain/input.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import { destroyCardsWithEvents } from "../effects/destroy.js";
import { payLifePoints } from "../effects/pay-life-points.js";
import { settleEquipment } from "../equip.js";
import { GameRuleError } from "../errors.js";
import { sameHistoryIdentity } from "../history-binding.js";
import { eventCause } from "../timeline.js";
import type { MandatoryPhaseProcessingRule, RuleContext } from "./context.js";
import { finishForZeroLifePoints, replacePlayer } from "./shared.js";

type Maintenance = Extract<PlayerInput, { type: "process_standby_maintenance" }>;

function due(context: RuleContext, state: PlayingGameState, playerId: PlayerId) {
  if (state.phase !== "standby" || state.phaseLifecycle !== "open" || state.pendingEffectResolution ||
      state.triggerTiming || state.quickTiming || state.chainLifecycle && state.chainLifecycle.status !== "idle") return [];
  return state.players[playerId].spellTrapZone.flatMap((card, zoneIndex) => {
    // Maintenance is outside the effect text, so effect negation does not excuse it.
    if (!card || card.presentation === "face_down" || card.continuousCardActivation === "pending" ||
        card.lastMaintenanceTurn === state.turnNumber) return [];
    const definition = context.cardsById.get(card.definitionId);
    if (definition?.cardType !== "trap" || definition.trapType !== "continuous" ||
        definition.standbyMaintenanceLP === undefined) return [];
    const input: Maintenance = { type: "process_standby_maintenance", playerId, cardInstanceId: card.instanceId,
      zoneVersion: card.zoneVersion, turnNumber: state.turnNumber };
    return [{ input, card, zoneIndex, amount: definition.standbyMaintenanceLP }];
  });
}

export function standbyMaintenanceActions(context: RuleContext, state: PlayingGameState, playerId: PlayerId) {
  return state.priorityPlayerId === playerId ? due(context, state, playerId).map(entry => entry.input) : [];
}

export function standbyMaintenanceObligation(context: RuleContext): MandatoryPhaseProcessingRule {
  return {
    id: "standby_maintenance", scope: { kind: "phase", phase: "standby" },
    hasObligation: (state, id) => due(context, state, id).length > 0,
    enumerateActions: (state, id) => standbyMaintenanceActions(context, state, id),
  };
}

export function processStandbyMaintenance(context: RuleContext, state: PlayingGameState, input: Maintenance) {
  const { playerId } = input;
  const entry = due(context, state, playerId).find(option => sameHistoryIdentity(option.input, input));
  if (!entry || state.priorityPlayerId !== playerId)
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No matching Standby Phase maintenance");
  const { card, zoneIndex, amount } = entry;
  const cause = eventCause(input);
  const resumed = { ...state, pendingProgression: null, priorityPlayerId: state.activePlayerId };
  const completedActionCount = state.completedActionCount + 1;
  if (state.players[playerId].lifePoints < amount) {
    const result = destroyCardsWithEvents(state.players, [{ card, playerId, zone: "spell_trap_zone", zoneIndex }], cause, context);
    const eventGroups = [...result.eventGroups];
    const settled = settleEquipment({ ...resumed, players: result.value }, eventGroups, context, state);
    return { value: { ...settled, completedActionCount }, eventGroups };
  }
  const paid = payLifePoints(state.players, playerId, amount, cause);
  const controller = paid.value[playerId];
  const spellTrapZone = [...controller.spellTrapZone];
  spellTrapZone[zoneIndex] = { ...card, lastMaintenanceTurn: state.turnNumber };
  const players = replacePlayer(paid.value, { ...controller, spellTrapZone });
  const finished = finishForZeroLifePoints(resumed, players, cause);
  return { value: finished?.value ?? { ...resumed, players, completedActionCount },
    eventGroups: [...paid.eventGroups, ...finished?.eventGroups ?? []] };
}
