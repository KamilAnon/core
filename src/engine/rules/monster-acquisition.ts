import type { CardDefinition, MonsterCardDefinition } from "../../domain/card.js";
import type { PlayerInput } from "../../domain/input.js";
import { monsterSlots, withMonsterAt } from "../../domain/monster-zones.js";
import type { CardInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import { GameRuleError } from "../errors.js";
import { cardEventReference, createEventGroup, eventCause, type DraftGroupResult } from "../timeline.js";
import type { MandatoryPhaseProcessingRule } from "./context.js";

type Expiration = Extract<PlayerInput, { type: "expire_monster_acquisition" }>;

export function monsterDeclarations(cards: ReadonlyMap<number, CardDefinition>, source: CardInstance): MonsterCardDefinition[] {
  const original = cards.get(source.definitionId);
  if (original?.cardType !== "monster") return [];
  const definitions: MonsterCardDefinition[] = [original];
  if ("acquiredDefinitionId" in source && typeof source.acquiredDefinitionId === "number") {
    const donor = cards.get(source.acquiredDefinitionId);
    if (donor?.cardType === "monster" && donor !== original) definitions.push(donor);
  }
  return definitions;
}

function expirations(state: PlayingGameState, playerId: PlayerId): Expiration[] {
  if (state.phase !== "end" || state.phaseLifecycle !== "open" || state.priorityPlayerId !== playerId ||
      state.pendingEffectResolution || state.triggerTiming || state.quickTiming || state.handAdjustment ||
      state.chainLifecycle && state.chainLifecycle.status !== "idle") return [];
  return monsterSlots(state.players[playerId]).flatMap(card => card?.acquiredDefinitionId === undefined ? [] :
    [{ type: "expire_monster_acquisition" as const, playerId, monsterId: card.instanceId }]);
}

export const acquisitionObligation: MandatoryPhaseProcessingRule = {
  id: "expire_monster_acquisition", scope: { kind: "phase", phase: "end" },
  hasObligation: (state, id) => state.phaseLifecycle === "open" &&
    monsterSlots(state.players[id]).some(card => card?.acquiredDefinitionId !== undefined),
  enumerateActions: expirations,
};

export function expireAcquisition(state: PlayingGameState, input: Expiration): DraftGroupResult {
  const { playerId, monsterId } = input;
  if (!expirations(state, playerId).some(option => option.monsterId === monsterId))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No matching acquired monster effects to expire");
  const player = state.players[playerId];
  const slots = monsterSlots(player);
  const index = slots.findIndex(card => card?.instanceId === monsterId);
  const { acquiredDefinitionId, ...monster } = slots[index]!;
  const players = { ...state.players, [playerId]: withMonsterAt(player, index, monster) };
  return { value: { ...state, players, pendingProgression: null, priorityPlayerId: state.activePlayerId,
    completedActionCount: state.completedActionCount + 1 },
    eventGroups: [createEventGroup([{ type: "monster_acquisition", change: "expired", cause: eventCause(input),
      card: cardEventReference(monster), acquiredDefinitionId: acquiredDefinitionId! }])] };
}

// Local effect numbers can overlap. A trigger opportunity must retain its declaring card.
export function monsterObservers(cards: ReadonlyMap<number, CardDefinition>, source: CardInstance): {
  effect: NonNullable<MonsterCardDefinition["effects"]>[number];
  memberId: string;
  origin: { acquiredDefinitionId?: number };
}[] {
  return monsterDeclarations(cards, source).flatMap(definition =>
    (definition.effects ?? []).map(effect => ({
      effect, memberId: definition.id === source.definitionId ? String(effect.effectId) : `${definition.id}:${effect.effectId}`,
      origin: definition.id === source.definitionId ? {} : { acquiredDefinitionId: definition.id },
    })));
}
