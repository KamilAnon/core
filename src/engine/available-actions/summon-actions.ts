import { emptyMainMonsterIndices, mainMonsterSlotCount, monsterAt } from "../../domain/monster-zones.js";
import type { CardDefinition } from "../../domain/card.js";
import { phaseAllows } from "../rules/phase-capabilities.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import { linkSummons } from "../rules/link-summon.js";
import { contactSummons } from "../rules/contact-summon.js";
import { getSynchroSolutions } from "../rules/synchro-summon.js";
import { getXyzSolutions } from "../rules/xyz-summon.js";
import type { PlayerInput, SynchroSummonInput, XyzSummonInput, ZoneIndex } from "../../domain/input.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { RuleContext } from "../rules/context.js";
import { monsterCountAllowance } from "../rules/continuous-influence.js";
import { canTribute, normalTributeField } from "../rules/summon.js";
import { geminiSummonOptions, getNormalSummonOptions } from "../rules/normal-summon-options.js";
import { getUnclassifiedSpecialSummonOptions } from "../rules/unclassified-special-summon.js";
import { chooseCombinations } from "./combinations.js";

export function availableSpecialSummons(context: RuleContext, state: PlayingGameState): readonly PlayerInput[] {
  return [...linkSummons(context, state), ...contactSummons(context, state), ...getUnclassifiedSpecialSummonOptions(context, state).map((option) => ({
    type: "special_summon_monster" as const, playerId: state.activePlayerId,
    ...(option.payment && { paymentCardId: option.payment.card.instanceId }),
    cardInstanceId: option.card.instanceId, effectId: option.effect.effectId,
    zoneIndex: option.zoneIndex, position: option.position,
  }))];
}

/** Evaluate at activation and again on the board after the resolving Link (including temporary returns). */
export function immediateTributeWindow(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  definition: CardDefinition | undefined, effectId?: number) {
  if (definition?.cardType !== "spell") return;
  for (const member of definition.effects) {
    if (!("tributeSummonAfterResolution" in member) || !member.tributeSummonAfterResolution ||
        effectId !== undefined && member.effectId !== effectId) continue;
    const choice = { ...state, priorityPlayerId: playerId,
      immediateTribute: { playerId, permission: member.tributeSummonAfterResolution } };
    return phaseAllows(state.phase, "summon") && availableSummons(context, choice).length ? choice : null;
  }
}

export function availableSummons(context: RuleContext, state: PlayingGameState): readonly PlayerInput[] {
  const player = state.players[state.immediateTribute?.playerId ?? state.activePlayerId];
  const allowance = state.immediateTribute?.permission.allowOpponent
    ? monsterCountAllowance(context, state, player.id) : Infinity;
  const tributable = normalTributeField(state).filter(({ card, previousControllerId }) =>
    canTribute(context.cardsById, state, previousControllerId, card, "normal_summon"));
  const actions: PlayerInput[] = [];
  for (let zoneIndex = 0; zoneIndex < mainMonsterSlotCount(player); zoneIndex++) {
    const card = monsterAt(player, zoneIndex);
    if (!card) continue;
    for (const option of geminiSummonOptions(context, state, zoneIndex))
      actions.push({ type: "summon_monster", playerId: player.id, cardInstanceId: card.instanceId,
        zoneIndex: zoneIndex as ZoneIndex, position: option.position, tributeIds: [], summonProvenance: option.provenance });
  }
  for (const card of player.hand) {
    const definition = context.cardsById.get(card.definitionId);
    if (definition === undefined || definition.cardType !== "monster") continue;
    for (const option of getNormalSummonOptions(context, state, card)) {
      const position = option.position;
      for (const tributeIds of chooseCombinations(
        tributable.map(({ card }) => card.instanceId), option.requiredTributes,
      )) {
        const released = tributable.flatMap(({ card, previousControllerId }) =>
          previousControllerId === player.id && tributeIds.includes(card.instanceId) ? [card] : []);
        if (1 - released.length > allowance) continue;
        for (const zoneIndex of emptyMainMonsterIndices(player, released)) {
          actions.push({ type: "summon_monster", playerId: player.id,
            cardInstanceId: card.instanceId, zoneIndex: zoneIndex as ZoneIndex, tributeIds,
            position, summonProvenance: option.provenance });
        }
      }
    }
  }
  return actions;
}

export function availableSynchroSummons(context: RuleContext, state: PlayingGameState): readonly SynchroSummonInput[] {
  return getSynchroSolutions(context, state).flatMap(solution => solution.landings.map(landing => ({
    type: "synchro_summon" as const, playerId: state.immediateSynchro?.playerId ?? state.activePlayerId,
    target: cardObjectIdOf(solution.target.card), materials: solution.materials.map(m => m.id), ...landing,
  })));
}

export function availableXyzSummons(context: RuleContext, state: PlayingGameState): readonly XyzSummonInput[] {
  return getXyzSolutions(context, state).flatMap(solution => solution.landings.map(landing => ({
    type: "xyz_summon" as const, playerId: state.activePlayerId,
    target: cardObjectIdOf(solution.target.card), materials: solution.materials.map(m => m.id), ...landing,
  })));
}
