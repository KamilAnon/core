import { hasDifferentNameMember } from "./field-member.js";
import { emptyMainMonsterIndices, monsterSlots } from "../../domain/monster-zones.js";
import { getSpecialSummonSourceEligibility } from "../effects/special-summon.js";
import type { UnclassifiedMonsterEffect } from "../../domain/card.js";
import { matchesSummonMonsterDistribution } from "./summon.js";
import type { CardInstance, PlayerState, PlayingGameState, SpecialSummonPosition } from "../../domain/state.js";
import type { RuleContext } from "./context.js";
import { hasDuelUsage } from "./effect-turn-usage.js";
import { graveyardBanishProhibited, hasContinuousInfluence } from "./continuous-influence.js";
import { hasLevel } from "../materials/level.js";
import { phaseAllows } from "./phase-capabilities.js";

export interface UnclassifiedSpecialSummonOption {
  readonly card: CardInstance;
  readonly payment?: {
    readonly card: CardInstance;
    readonly method: "move" | "discard";
    readonly banishInstead: boolean;
    readonly levelReduction?: number;
  } | {
    readonly card: CardInstance;
    readonly method: "banish";
    readonly sourceZone: "hand" | "monster_zone" | "graveyard";
    readonly sourceZoneIndex: number;
  };
  readonly effect: UnclassifiedMonsterEffect;
  readonly zoneIndex: number;
  readonly position: SpecialSummonPosition;
}

function hasPrintedChainResponse(context: RuleContext, player: PlayerState) {
  // Consult the original monster card, including face-up cards used as Spells.
  function matches(card: CardInstance) {
    const definition = context.cardsById.get(card.definitionId);
    return definition?.cardType === "monster" && (definition.printedSelfChainResponseLocation !== undefined ||
      definition.effects?.some(effect => "activationType" in effect && effect.activationType === "quick" &&
        effect.activationEligibility.type === "condition_response"));
  }
  return player.graveyard.some(matches) ||
    monsterSlots(player).some(card => card && card.position !== "face_down_defense" && matches(card)) ||
    [...player.spellTrapZone, player.fieldZone].some(card => card && card.presentation !== "face_down" && matches(card));
}

export function getUnclassifiedSpecialSummonOptions(
  context: RuleContext,
  state: PlayingGameState,
): readonly UnclassifiedSpecialSummonOption[] {
  if (state.priorityPlayerId !== state.activePlayerId || !phaseAllows(state.phase, "summon")) {
    return [];
  }
  const player = state.players[state.activePlayerId];

  return player.hand.flatMap((card, handIndex) => {
    const definition = context.cardsById.get(card.definitionId);
    if (definition?.cardType !== "monster" || !definition.monsterTraits.includes("effect")) return [];
    return (definition.effects ?? []).flatMap((effect): readonly UnclassifiedSpecialSummonOption[] => {
      if (!("effectType" in effect) || effect.effectType !== "unclassified" ||
          effect.ruleAction.type !== "special_summon_self") return [];
      if (effect.duelLimit && hasDuelUsage(state, player.id, definition.id, effect.duelLimit.usageGroupId)) return [];
      const { condition, positions } = effect.ruleAction;
      if (effect.ruleAction.payHalfLifePoints && player.lifePoints < 1) return [];
      if (typeof condition === "object" && condition.type === "opponent_has_printed_chain_response" &&
          !hasPrintedChainResponse(context, state.players[player.id === 0 ? 1 : 0])) return [];
      if (typeof condition === "object" && condition.type === "only_card_in_hand" && player.hand.length !== 1) return [];
      if (typeof condition === "string" && !matchesSummonMonsterDistribution(state, condition)) return [];
      if (typeof condition === "object" && condition.type === "controller_has_different_name_member" &&
          !hasDifferentNameMember(context, player, definition.id, condition.fieldId)) return [];
      if (typeof condition === "object" && condition.type === "controller_graveyard_monster_count") {
        const matches = player.graveyard.filter(candidate => {
          const monster = context.cardsById.get(candidate.definitionId);
          return monster?.cardType === "monster" &&
            (condition.attribute === undefined || monster.attribute === condition.attribute) &&
            (condition.race === undefined || monster.race === condition.race);
        });
        if (matches.length !== condition.count) return [];
      }
      if (!getSpecialSummonSourceEligibility(context, state, state.activePlayerId, {
        card, playerId: state.activePlayerId, zone: "hand", zoneIndex: handIndex,
      }, "special_summon", { handProcedure: true }).allowed) return [];
      const payments = handPayments(context, state, card, condition);
      return payments.flatMap(payment => {
        const released = payment?.method === "banish" && payment.sourceZone === "monster_zone" ? [payment.card] : [];
        return emptyMainMonsterIndices(player, released).flatMap(zoneIndex =>
          positions.map(position => ({ card, effect, zoneIndex, position, ...(payment && { payment }) }))
        );
      });
    });
  });
}

function handPayments(
  context: RuleContext, state: PlayingGameState, source: CardInstance,
  condition: Extract<UnclassifiedMonsterEffect["ruleAction"], { type: "special_summon_self" }>["condition"],
): readonly UnclassifiedSpecialSummonOption["payment"][] {
  if (typeof condition === "object" && condition.type === "banish_member_monster") {
    const player = state.players[state.activePlayerId];
    return (["hand", "monster_zone", "graveyard"] as const).flatMap(sourceZone => {
      if (sourceZone === "graveyard" && graveyardBanishProhibited(context, state, state.activePlayerId)) return [];
      const cards = sourceZone === "monster_zone" ? monsterSlots(player) : player[sourceZone];
      return cards.flatMap((card, sourceZoneIndex) => {
        if (!card || card.instanceId === source.instanceId ||
            ("position" in card && card.position === "face_down_defense")) return [];
        const definition = context.cardsById.get(card.definitionId);
        if (definition?.cardType !== "monster" || !definition.cardFields?.includes(condition.fieldId)) return [];
        return [{ card, method: "banish" as const, sourceZone, sourceZoneIndex }];
      });
    });
  }
  if (typeof condition !== "object" ||
      (condition.type !== "send_hand_monster_to_grave" && condition.type !== "discard_hand_monster")) return [undefined];
  const banishInstead = ([0, 1] as const).some(id => hasContinuousInfluence(context, state, id,
    op => op.type === "banish_instead_of_hand_summon_to_grave"));
  const discard = condition.type === "discard_hand_monster";
  if (banishInstead && !discard) return [];
  return state.players[state.activePlayerId].hand.flatMap(card => {
    if (card.instanceId === source.instanceId) return [];
    const monster = context.cardsById.get(card.definitionId);
    if (monster?.cardType !== "monster" ||
        (discard && condition.attribute !== undefined && monster.attribute !== condition.attribute)) return [];
    if (!discard && (condition.maxLevel !== undefined || condition.lowerLevelByPayment)) {
      if (!hasLevel(monster) || (condition.maxLevel !== undefined && monster.level > condition.maxLevel)) return [];
      return [{ card, method: "move", banishInstead,
        ...(condition.lowerLevelByPayment && { levelReduction: monster.level }) }];
    }
    return [{ card, method: discard ? "discard" : "move", banishInstead }];
  });
}
