import { fieldMonsterIdentity } from "../rules/continuous-influence.js";
import { normalIdentityBlocksCounter } from "./counter-supply.js";
import { isPendulumMonster } from "../pendulum-zone.js";
import { readStatAmount } from "../../domain/stat-result.js";
import type { EffectResolutionResult } from "../../domain/effect-resolution-result.js";
import { emptyMainMonsterIndices, monsterSlots } from "../../domain/monster-zones.js";
import { readMonsterStat } from "../../domain/monster-stat.js";
import { counterCount, qualifiesForCounter } from "../../domain/card-counters.js";
import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { isNegatedCardActivationSource } from "../../domain/chain.js";
import { getMonsterCardDefinition } from "../rules/shared.js";
import type { RuleContext } from "../rules/context.js";
import type { ChooseCardsSelection, ResolutionAction, ResolutionSegment } from "../../domain/card.js";
import { getOpponentPlayerId, type PlayerId, type PlayingGameState } from "../../domain/state.js";

type LifePointAmount = Extract<ResolutionAction, { actionType: "damage" | "recover_life_points" }>["amount"];
type Context = Pick<RuleContext, "cardsById">;
type Board = Pick<PlayingGameState, "players" | "chainLifecycle">;

export function graveyardSpellCount(context: Context, player: Board["players"][PlayerId]): number {
  return player.graveyard.filter(card => context.cardsById.get(card.definitionId)?.cardType === "spell").length;
}

export function resolveLifePointAmount(
  context: Context, state: Board, playerId: PlayerId, amount: LifePointAmount, declaringAttacker?: CardObjectId,
  source?: CardObjectId, result?: Extract<EffectResolutionResult, { succeeded: true }>, triggeringDamage?: number,
  battleOpponent?: { readonly definitionId: number },
): number {
  if (typeof amount === "number") return amount;
  if (amount.type === "destroyed_opponent_original_atk") {
    const opponent = battleOpponent && context.cardsById.get(battleOpponent.definitionId);
    if (opponent?.cardType !== "monster") throw new Error("Missing battle-destroyed opponent");
    return typeof opponent.atk === "number" ? opponent.atk : 0;
  }
  if (amount.type === "triggering_damage") {
    if (triggeringDamage === undefined) throw new Error("Missing damage behind the triggering summon");
    return triggeringDamage;
  }
  if (amount.type === "stat_result") return readStatAmount(result?.statAmounts, amount);
  if (amount.type === "confirmed_count") return (result?.confirmedCount ?? 0) * amount.multiplier;
  if (amount.type === "removed_counter_count") return (result?.removedCounters ?? 0) * amount.multiplier;
  if (amount.type === "returned_to_hand_count") {
    const counts = result?.returnedToHandCounts;
    if (!counts) return 0;
    const count = amount.recipient === "both" ? counts[0] + counts[1]
      : counts[amount.recipient === "self" ? playerId : getOpponentPlayerId(playerId)];
    return count * amount.multiplier;
  }
  if (amount.type === "destroyed_atk_total") return result?.destroyedAtkTotal ?? 0;
  if (amount.type === "declaring_attacker_atk") {
    if (!declaringAttacker) throw new Error("Attacker ATK requires the original declaration");
    const atk = readMonsterStat(context.cardsById, state.players, declaringAttacker, "atk", "current");
    return atk.status === "value" ? atk.value : 0;
  }
  return resolveCardCount(context, state, playerId, amount, source) * amount.multiplier;
}

type CardCount = Extract<LifePointAmount, { scope?: string | undefined }> |
  Exclude<NonNullable<ChooseCardsSelection["maximumBound"]>, { type: "constant" }>;

export function resolveCardCount(context: Context, state: Board, playerId: PlayerId,
  amount: CardCount, source?: CardObjectId): number {
  const opponent = getOpponentPlayerId(playerId);
  const sides = amount.scope === "both" ? [playerId, opponent] : [amount.scope === "opponent" ? opponent : playerId];
  return sides.reduce<number>((sum, id) => sum + countCards(context, state, id, amount, source), 0);
}

function countCards(context: Context, state: Board, id: PlayerId,
  amount: CardCount, source?: CardObjectId): number {
  const player = state.players[id];
  switch (amount.type) {
    case "empty_main_monster_zone_count": return emptyMainMonsterIndices(player).length;
    case "counter_qualified_card_count":
    case "counter_count":
    case "counter_holder_count": {
      let count = 0;
      for (const card of [...monsterSlots(player), ...player.spellTrapZone, player.fieldZone]) {
        if (!card || ("position" in card ? card.position === "face_down_defense" :
          card.presentation === "face_down" || isNegatedCardActivationSource(state.chainLifecycle, card))) continue;
        if ("effectSource" in amount && amount.effectSource && (amount.effectSource === "only") !==
            (source !== undefined && isSameCardObject(card, source))) continue;
        if (amount.type === "counter_qualified_card_count") {
          const definition = context.cardsById.get(card.definitionId);
          const zone = "position" in card ? "monster_zone" : card === player.fieldZone ? "field_zone" : "spell_trap_zone";
          if (!definition || !qualifiesForCounter(definition, zone, amount.counterType, player)) continue;
          if ("position" in card && normalIdentityBlocksCounter(context, state, id, card, amount.counterType)) continue;
          count++;
          continue;
        }
        const stock = counterCount(card, amount.counterType);
        count += amount.type === "counter_count" ? stock : Number(stock > 0);
      }
      return count;
    }
    case "face_up_extra_pendulum_count":
      return player.extraDeck?.filter(entry => entry.presentation === "face_up" &&
        isPendulumMonster(context.cardsById.get(entry.card.definitionId))).length ?? 0;
    case "hand_count": return player.hand.length;
    case "graveyard_card_count": return player.graveyard.length;
    case "banished_card_count": return player.banishedCards.length;
    case "graveyard_spell_count":
      return graveyardSpellCount(context, player);
    case "graveyard_monster_race_count":
      return player.graveyard.filter(card => {
        const definition = context.cardsById.get(card.definitionId);
        return definition?.cardType === "monster" && definition.race === amount.race;
      }).length;
    case "field_monster_count": return monsterSlots(player).filter(Boolean).length;
    case "field_spell_trap_count":
    case "field_card_count":
    case "hand_and_field_card_count": {
      const spells = [...player.spellTrapZone, player.fieldZone].filter(card =>
        card && !isNegatedCardActivationSource(state.chainLifecycle, card)).length;
      if (amount.type === "field_spell_trap_count") return spells;
      return spells + monsterSlots(player).filter(Boolean).length +
        (amount.type === "hand_and_field_card_count" ? player.hand.length : 0);
    }
    default:
      return monsterSlots(player).filter(card => {
        if (!card || card.position === "face_down_defense") return false;
        const definition = getMonsterCardDefinition(context, card);
        switch (amount.type) {
          case "face_up_effect_monster_count":
            return fieldMonsterIdentity(context, state, id, card, definition).effect;
          case "face_up_non_token_normal_monster_count": return !definition.token && fieldMonsterIdentity(context, state, id, card, definition).normal;
          case "face_up_attribute_monster_count": return definition.attribute === amount.attribute;
          case "face_up_field_monster_count":
            return !("effectSource" in amount && amount.effectSource === "exclude" && source && isSameCardObject(card, source)) &&
              definition.cardFields?.some(id => typeof amount.fieldId === "string"
                ? id === amount.fieldId : amount.fieldId.includes(id));
          case "face_up_race_monster_count": return definition.race === amount.race;
        }
      }).length;
  }
}

// Other actions can apply independently or change the count before the LP action resolves.
export function hasOnlyZeroLifePointActions(context: Context, state: Board, actor: PlayerId,
  effect: { readonly resolution: readonly ResolutionSegment[] }, source: CardObjectId, attacker?: CardObjectId): boolean {
  return effect.resolution.length > 0 && effect.resolution.every(segment => segment.actions.every(action =>
    (action.actionType === "damage" || action.actionType === "recover_life_points") &&
    resolveLifePointAmount(context, state, actor, action.amount, attacker, source) === 0));
}
