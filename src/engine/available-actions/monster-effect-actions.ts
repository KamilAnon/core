import type { GameTimeline } from "../../domain/timeline.js";
import { meetsActivationOaths } from "../activation-oaths.js";
import { monsterDeclarations } from "../rules/monster-acquisition.js";
import { publicEffectIdentity } from "../../domain/effect-id.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import { nameDeclarations } from "../rules/name-declaration.js";
import { monsterAttributeSchema } from "../../domain/monster-attribute.js";
import { declaresAttribute, declaresNormalSummonBan, type ActivatedMonsterEffect, isActivatedMonsterEffect, isPhaseTriggerMonsterEffect } from "../../domain/card.js";
import type { PlayerInput } from "../../domain/input.js";
import type { CardInstance, MonsterInstance, PlayingGameState } from "../../domain/state.js";
import { enumerateMonsterEffectActivationSelections } from "../effects/monster-effect-selections.js";
import { GameRuleError } from "../errors.js";
import type { RuleContext } from "../rules/context.js";
import { validateMonsterEffectActivation } from "../rules/monster-effect-activation.js";

export function availableMonsterEffectActivations(
  context: RuleContext,
  state: PlayingGameState,
  quickOnly = false,
  triggerOnly = false,
  timeline?: GameTimeline,
): readonly PlayerInput[] {
  const playerId = state.priorityPlayerId;
  const player = state.players[playerId];
  const sources = [
    ...monsterSlots(player).filter((card): card is MonsterInstance => card !== null),
    ...player.spellTrapZone.flatMap(card => card?.presentation === "face_up" ? [card] : []),
    ...player.hand,
    ...player.graveyard,
    ...player.banishedCards.filter(c => c.presentation === "face_up").map(c => c.card),
  ];
  return sources.flatMap(monster => monsterDeclarations(context.cardsById, monster).flatMap(definition => {
    if (!definition.monsterTraits.includes("effect")) return [];
    return (definition.effects ?? []).flatMap((effect): readonly PlayerInput[] => {
      if (!isActivatedMonsterEffect(effect)) return [];
      if (quickOnly && effect.activationType !== "quick") return [];
      if (triggerOnly && effect.activationType !== "trigger") return [];
      if (effect.activationType === "ignition" && "activationOaths" in effect && effect.activationOaths &&
          (!timeline || !meetsActivationOaths(context, { state, timeline }, playerId, effect.activationOaths))) return [];
      return monsterEffectActivationInputs(context, state, monster, effect, definition.id);
    });
  }));
}

export function monsterEffectActivationInputs(
  context: RuleContext,
  state: PlayingGameState,
  monster: CardInstance,
  effect: ActivatedMonsterEffect,
  definitionId = monster.definitionId,
): readonly PlayerInput[] {
  const playerId = state.priorityPlayerId;
  const base = { type: "activate_monster_effect" as const, playerId,
    ...(definitionId !== monster.definitionId && { acquiredDefinitionId: definitionId }),
    monsterId: monster.instanceId, effectId: effect.effectId, ...publicEffectIdentity(effect) };
  try {
    validateMonsterEffectActivation(context, state, {
      ...base, effectSelection: { cost: [], activation: [], resolution: [] },
    });
  } catch (error) {
    if (error instanceof GameRuleError) return [];
    throw error;
  }
  const selections = enumerateMonsterEffectActivationSelections(context, state, playerId, effect, monster);
  const attributes = declaresAttribute(effect)
    ? monsterAttributeSchema.options.map(declaredAttribute => ({ declaredAttribute })) : [{}];
  return nameDeclarations(context, declaresNormalSummonBan(effect)).flatMap(name =>
    attributes.flatMap(attribute => selections.map(effectSelection => ({ ...base, effectSelection, ...name, ...attribute }))));
}

export function hasAvailableMandatoryPhaseTrigger(
  context: RuleContext,
  state: PlayingGameState,
): boolean {
  return availableMonsterEffectActivations(context, state).some((action) => {
    if (action.type !== "activate_monster_effect") return false;
    const player = state.players[action.playerId];
    const source = monsterSlots(player).find(card => card?.instanceId === action.monsterId) ??
      player.banishedCards.find(entry => entry.card.instanceId === action.monsterId)?.card;
    const definition = source === undefined || source === null
      ? undefined : context.cardsById.get(action.acquiredDefinitionId ?? source.definitionId);
    const effect = definition?.cardType === "monster"
      ? definition.effects?.find((candidate) => candidate.effectId === action.effectId)
      : undefined;
    return effect !== undefined && isPhaseTriggerMonsterEffect(effect) && !effect.optional;
  });
}
