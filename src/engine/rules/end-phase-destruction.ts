import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import type { PlayerInput } from "../../domain/input.js";
import { monsterAt, monsterSlots, withMonsterAt } from "../../domain/monster-zones.js";
import type { FinishedGameState, MonsterInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import { destructionResolver, ReplacementRequired } from "../effects/counter-replacement.js";
import { settleEquipment } from "../equip.js";
import { GameRuleError } from "../errors.js";
import { sameHistoryIdentity } from "../history-binding.js";
import { eventCause, type DraftGroupResult, type PlayingStateCopy } from "../timeline.js";
import type { MandatoryPhaseProcessingRule, RuleContext } from "./context.js";
import { damagePlayerWithEvent, destroyedAttackTotal } from "../effects/damage.js";
import { finishForZeroLifePoints, replacePlayer } from "./shared.js";

type Processing = Extract<PlayerInput, { type: "process_end_phase_destruction" }>;

function due(state: PlayingGameState, playerId: PlayerId) {
  return monsterSlots(state.players[playerId]).filter((card): card is MonsterInstance =>
    !!card?.endPhaseTargetDestructions || card?.endPhaseDestruction !== undefined && card.endPhaseDestruction < state.turnNumber);
}

function destroy(context: RuleContext, state: PlayingGameState, input: Processing) {
  const { playerId, monsterId, zoneVersion, replacements } = input;
  const targets = [{ instanceId: monsterId, zoneVersion }, ...(input.companions ?? [])].map(object => {
    const zoneIndex = monsterSlots(state.players[playerId]).findIndex(card => card && isSameCardObject(card, object));
    return { card: monsterAt(state.players[playerId], zoneIndex)!, playerId, zone: "monster_zone" as const, zoneIndex };
  });
  const result = destructionResolver({ ...context, counterReplacementAnswers: replacements }, false, playerId)(
    state, targets, eventCause(input));
  return { ...result, targets };
}

// A single recipient controls both the processing and its counter choices.
function choices(context: RuleContext, state: PlayingGameState, input: Processing): Processing[] {
  try {
    destroy(context, state, input);
    return [input];
  } catch (error) {
    if (!(error instanceof ReplacementRequired)) throw error;
    return [false, true].flatMap(replace => choices(context, state, {
      ...input, replacements: [...input.replacements, { ...error.offer, replace }],
    }));
  }
}

export function endPhaseDestructions(context: RuleContext, state: PlayingGameState, playerId: PlayerId): Processing[] {
  if (state.phase !== "end" || state.phaseLifecycle !== "open" || state.priorityPlayerId !== playerId ||
      state.pendingEffectResolution || state.triggerTiming || state.quickTiming || state.handAdjustment ||
      state.chainLifecycle && state.chainLifecycle.status !== "idle") return [];
  const pending = due(state, playerId);
  return pending.flatMap(card => {
    const original = card.endPhaseTargetDestructions ? choices(context, state, {
      type: "process_end_phase_destruction", playerId, originalTarget: true, monsterId: card.instanceId,
      zoneVersion: card.zoneVersion, turnNumber: state.turnNumber, replacements: [],
    }) : [];
    if (card.endPhaseDestruction === undefined || card.endPhaseDestruction >= state.turnNumber) return original;
    const group = card.endPhaseBatch ? pending.filter(c => c.endPhaseBatch === card.endPhaseBatch) : [card];
    if (group[0] !== card) return original;
    const input: Processing = { type: "process_end_phase_destruction", playerId,
      ...(group.length > 1 && { companions: group.slice(1).map(cardObjectIdOf) }),
      monsterId: card.instanceId, zoneVersion: card.zoneVersion, turnNumber: state.turnNumber, replacements: [] };
    return [...original, ...choices(context, state, input)];
  });
}

export function destructionObligation(context: RuleContext): MandatoryPhaseProcessingRule {
  return {
    id: "end_phase_destruction", scope: { kind: "phase", phase: "end" },
    hasObligation: (state, id) => state.phaseLifecycle === "open" && due(state, id).length > 0,
    enumerateActions: (state, id) => endPhaseDestructions(context, state, id),
  };
}

export function processEndPhaseDestruction(context: RuleContext, state: PlayingGameState,
  input: Processing): DraftGroupResult<FinishedGameState | PlayingStateCopy> {
  if (!endPhaseDestructions(context, state, input.playerId).some(option => sameHistoryIdentity(option, input)))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No matching End Phase destruction");
  const { value, targets, eventGroups } = destroy(context, state, input);
  let controller = value[input.playerId];
  for (const { zoneIndex } of targets) {
    const survivor = monsterAt(controller, zoneIndex);
    if (!survivor) continue;
    if (input.originalTarget) {
      const { endPhaseTargetDestructions, ...rest } = survivor;
      controller = withMonsterAt(controller, zoneIndex, endPhaseTargetDestructions && endPhaseTargetDestructions > 1
        ? { ...rest, endPhaseTargetDestructions: endPhaseTargetDestructions - 1 } : rest);
      continue;
    }
    const { endPhaseBatch, endPhaseDestruction, endPhaseDamagePlayer, ...rest } = survivor;
    controller = withMonsterAt(controller, zoneIndex, endPhaseBatch ? rest : { ...rest, endPhaseDestruction: state.turnNumber });
  }
  let players = replacePlayer(value, controller);
  const groups = [...eventGroups];
  const recipient = input.originalTarget ? undefined : targets[0]!.card.endPhaseDamagePlayer;
  if (recipient !== undefined) {
    const amount = destroyedAttackTotal(context, state.players, eventGroups.flatMap(group => group.events));
    const damage = damagePlayerWithEvent(players, recipient, "self", amount, eventCause(input), "effect");
    players = damage.value;
    groups.push(...damage.eventGroups);
  }
  const settled = settleEquipment({ ...state, players, pendingProgression: null, priorityPlayerId: state.activePlayerId }, groups, context, state);
  const finished = finishForZeroLifePoints(settled, settled.players, eventCause(input));
  return { value: finished?.value ?? { ...settled, completedActionCount: state.completedActionCount + 1 },
    eventGroups: [...groups, ...finished?.eventGroups ?? []] };
}
