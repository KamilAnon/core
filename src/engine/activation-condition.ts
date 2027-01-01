import { retainsTrapType } from "../domain/monster-properties.js";
import { currentMonsterName } from "./rules/continuous-influence.js";
import { instantiateCardFilter } from "../domain/card-filter.js";
import { currentLevel } from "./materials/level.js";
import { readMonsterStat } from "../domain/monster-stat.js";
import { emptyMainMonsterIndices, mainMonsterSlotCount, monsterSlots } from "../domain/monster-zones.js";
import { activationConditionSchema, type ActivationCondition } from "../domain/activation-condition.js";
import { activationHistoryQuerySchema } from "../domain/activation-history-query.js";
import { isSameCardObject, type CardObjectId } from "../domain/card-object.js";
import type { PlayingDuelState } from "../domain/duel-state.js";
import { compareNumeric } from "../domain/numeric-comparison.js";
import { getOpponentPlayerId, type PlayerId, type PlayerState } from "../domain/state.js";
import { evaluateActivationHistoryQuery } from "./activation-history-query.js";
import { filterCards, selectionName } from "./card-filter.js";
import { assertKnownCardDefinitions } from "./history-validation.js";
import { getCardDefinition } from "./rules/shared.js";
import type { RuleContext } from "./rules/context.js";

type SpellSource = {
  readonly objectId: CardObjectId;
  readonly zone: "hand" | "spell_trap_zone";
  readonly zoneIndex: number;
};

export function fieldCardCount(player: PlayerState): number {
  return monsterSlots(player).filter(Boolean).length + player.spellTrapZone.filter(Boolean).length +
    (player.fieldZone == null ? 0 : 1);
}

export function hasNoOtherCardsInHandOrOnField(player: PlayerState, source: CardObjectId): boolean {
  const absentOrSource = (card: CardObjectId | null | undefined) => card == null || isSameCardObject(card, source);
  return player.hand.every(absentOrSource) && monsterSlots(player).every(absentOrSource) &&
    player.spellTrapZone.every(absentOrSource) && absentOrSource(player.fieldZone);
}

export function meetsLifePointsCondition(state: PlayingDuelState["state"], playerId: PlayerId,
  declaration: Extract<ActivationCondition, { type: "life_points" }>): boolean {
  const subject = declaration.relativePlayer === "self" ? playerId : getOpponentPlayerId(playerId);
  return compareNumeric(state.players[subject].lifePoints, declaration.operator, declaration.value);
}

export function meetsEmptyZoneCondition(context: Pick<RuleContext, "cardsById">, player: PlayerState,
  condition: Extract<ActivationCondition, { type: "zone_empty" }>): boolean {
  if (condition.zone === "pendulum_zone") return player.spellTrapZone.every(slot => slot?.pendulumZone === undefined);
  if (condition.zone === "spell_trap_and_field") {
    return !player.fieldZone && player.spellTrapZone.every(slot => slot === null) &&
      !monsterSlots(player).some(card => card && retainsTrapType(context.cardsById.get(card.definitionId)));
  }
  if (condition.zone === "main_monster_zone") return emptyMainMonsterIndices(player).length === mainMonsterSlotCount(player);
  return condition.zone === "hand" ? player.hand.length === 0 : monsterSlots(player).every(slot => slot === null);
}

/** Admission belongs to the authority boundary; declaration binding is shared by spell and trap paths. */
export function meetsActivationCondition(context: Pick<RuleContext, "cardsById" | "executionOptions">,
  duel: PlayingDuelState, playerId: PlayerId, condition: ActivationCondition | undefined,
  source?: SpellSource): boolean {
  if (duel.timeline === undefined) throw new Error("Activation eligibility requires explicit history");
  if (condition === undefined) return true;
  const declaration = activationConditionSchema.parse(condition);
  if (declaration.type === "own_monster_destroyed_opponent_after_calculation") {
    const damage = duel.state.battleContinuation;
    if (damage?.timing !== "after_calculation" || damage.target.type !== "monster" ||
        damage.calculation.status !== "calculated") return false;
    const [own, other] = damage.playerId === playerId
      ? [damage.attacker, damage.target.card] : [damage.target.card, damage.attacker];
    return damage.calculation.pendingDestruction.some(entry => isSameCardObject(entry.card, other)) &&
      filterCards(context, duel.state, instantiateCardFilter(declaration.filter, playerId)).some(candidate =>
        candidate.zone === "monster_zone" && candidate.playerId === playerId && isSameCardObject(candidate.card, own));
  }
  if (declaration.type === "no_matching_cards" || declaration.type === "matching_cards") {
    const matches = filterCards(context, duel.state, instantiateCardFilter(declaration.filter, playerId));
    return declaration.type === "matching_cards" ? matches.length > 0 : matches.length === 0;
  }
  if (declaration.type === "matching_distinct_card_names") {
    const matches = filterCards(context, duel.state, instantiateCardFilter(declaration.filter, playerId));
    const names = matches.map(match => match.zone === "monster_zone"
      ? currentMonsterName(context, duel.state, match.playerId, match.card)
      : selectionName(context, match));
    return new Set(names).size >= declaration.minimum;
  }
  if (declaration.type === "chain_distinct_card_names") {
    const chain = duel.state.chainLifecycle;
    if (chain?.status !== "chain_building" || chain.chains.length < declaration.minimumLinks) return false;
    const names = new Set(chain.chains.map(link => link.continuation.sourceCard.definitionId));
    return names.size === chain.chains.length;
  }
  if (declaration.type === "opponent_turn") {
    return duel.state.activePlayerId === getOpponentPlayerId(playerId);
  }
  if (declaration.type === "all_of")
    return declaration.conditions.every(atom => meetsActivationCondition(context, duel, playerId, atom, source));
  if (declaration.type === "battle_phase_end")
    return duel.state.phase === "battle" && duel.state.battleStep === "end";
  if (declaration.type === "opponent_has_more_field_cards")
    return fieldCardCount(duel.state.players[getOpponentPlayerId(playerId)]) > fieldCardCount(duel.state.players[playerId]);
  if (declaration.type === "battle_phase") return duel.state.phase === "battle";
  if (declaration.type === "damage_step") {
    return duel.state.phase === "battle" && duel.state.battleStep === "damage";
  }
  if (declaration.type === "main_phase") return duel.state.phase === "main1" || duel.state.phase === "main2";
  if (declaration.type === "self_main_phase") {
    const { activePlayerId, phase } = duel.state;
    return activePlayerId === playerId && (phase === "main1" || phase === "main2");
  }
  if (declaration.type === "no_monster_in_own_graveyard" || declaration.type === "no_trap_in_own_graveyard") {
    const excludedType = declaration.type === "no_monster_in_own_graveyard" ? "monster" : "trap";
    return duel.state.players[playerId].graveyard.every(card => getCardDefinition(context, card).cardType !== excludedType);
  }
  if (declaration.type === "own_face_up_die_effect_exists") {
    const player = duel.state.players[playerId];
    return [...monsterSlots(player), ...player.spellTrapZone, player.fieldZone].some(card => {
      if (!card) return false;
      const monster = "position" in card;
      if (monster ? card.position === "face_down_defense" : card.presentation !== "face_up") return false;
      const definition = getCardDefinition(context, card);
      const effects = definition.cardType !== "monster" || monster ? definition.effects
        : card.pendulumZone !== undefined ? definition.pendulumEffects : undefined;
      return effects?.some(effect => "resolution" in effect &&
        effect.resolution.some(step => step.actions.some(action => action.actionType === "roll_die")));
    });
  }
  if (declaration.type === "own_face_up_equip_spell_exists") {
    return filterCards(context, duel.state, {
      perspectivePlayerId: playerId,
      anyOf: [{ allOf: [
        { type: "location", relativePlayer: "self", zone: "spell_trap_zone", negated: false },
        { type: "face_up_card", negated: false },
        { type: "card_field", fieldId: declaration.fieldId, negated: false },
      ] }],
    }).some(({ card }) => {
      const definition = getCardDefinition(context, card);
      return definition.cardType === "spell" && definition.spellType === "equip";
    });
  }
  if (declaration.type === "own_face_up_monsters_all_present" ||
      declaration.type === "own_face_up_monster_exists" || declaration.type === "own_face_up_same_level_pair" ||
      declaration.type === "own_face_up_race_atk") {
    const monsters = filterCards(context, duel.state, {
      perspectivePlayerId: playerId,
      anyOf: [{ allOf: [
        { type: "location", relativePlayer: "self", zone: "monster_zone", negated: false },
        { type: "face_up_card", negated: false },
        ...(declaration.type === "own_face_up_monster_exists" && "trait" in declaration ? [
          { type: "monster_trait", trait: declaration.trait, negated: false } as const,
          { type: "numeric", property: "level", operator: "gte", value: declaration.minimumLevel, negated: false } as const,
        ] : []),
        ...(declaration.type === "own_face_up_monster_exists" && "fieldId" in declaration
          ? [{ type: "card_field", fieldId: declaration.fieldId, negated: false } as const] : []),
      ] }],
    });
    if (declaration.type === "own_face_up_monsters_all_present") {
      const present = new Set(monsters.map(({ card }) => card.definitionId));
      return declaration.cardIds.every(id => present.has(id));
    }
    if (declaration.type === "own_face_up_monster_exists") {
      if ("trait" in declaration) return monsters.length > 0;
      const matches = "cardId" in declaration
        ? monsters.filter(({ card }) => card.definitionId === declaration.cardId) : monsters;
      return "exact" in declaration ? matches.length === declaration.exact : matches.length >= (declaration.minimum ?? 1);
    }
    if (declaration.type === "own_face_up_race_atk") {
      return monsters.some(({ card }) => {
        const definition = getCardDefinition(context, card);
        if (definition.cardType !== "monster" || definition.race !== declaration.race) return false;
        const atk = readMonsterStat(context.cardsById, duel.state.players, card, "atk", "current");
        return atk.status === "value" && atk.value >= declaration.minimumAtk;
      });
    }
    const levels = new Set<number>();
    for (const { card } of monsters) {
      const definition = getCardDefinition(context, card);
      if (definition.cardType !== "monster" || definition.level === undefined) continue;
      const level = currentLevel(card, definition.level);
      if (!Number.isInteger(level) || level < 1 || level > 12) continue;
      if (levels.has(level)) return true;
      levels.add(level);
    }
    return false;
  }
  if (declaration.type === "no_other_cards_on_field") {
    if (!source) return false;
    const player = duel.state.players[playerId];
    if (source.zone === "hand") {
      const card = player.hand[source.zoneIndex];
      if (!card || !isSameCardObject(card, source.objectId)) return false;
    } else {
      const card = player.spellTrapZone[source.zoneIndex];
      if (card?.presentation !== "face_down" || !isSameCardObject(card, source.objectId)) return false;
    }
    return Object.values(duel.state.players).every(side =>
      side.fieldZone == null && monsterSlots(side).every(slot => slot === null) &&
      side.spellTrapZone.every((slot, index) => slot === null ||
        (side.id === playerId && source.zone === "spell_trap_zone" && index === source.zoneIndex)));
  }
  if (declaration.type === "opponent_monster_zone_full") {
    return emptyMainMonsterIndices(duel.state.players[getOpponentPlayerId(playerId)]).length === 0;
  }
  if (declaration.type === "zone_empty") return meetsEmptyZoneCondition(context, duel.state.players[playerId], declaration);
  if (declaration.type === "opponent_attack_position_count") {
    const monsters = filterCards(context, duel.state, {
      perspectivePlayerId: playerId,
      anyOf: [{ allOf: [
        { type: "location", relativePlayer: "opponent", zone: "monster_zone", negated: false },
        { type: "monster_position", position: "attack", negated: false },
      ] }],
    });
    return monsters.length >= declaration.minimum;
  }
  if (declaration.type === "zone_card_count") {
    const player = duel.state.players[playerId];
    switch (declaration.zone) {
      case "monster_zone": {
        const opponent = duel.state.players[getOpponentPlayerId(playerId)];
        const count = monsterSlots(player).filter(slot => slot !== null).length +
          monsterSlots(opponent).filter(slot => slot !== null).length;
        return compareNumeric(count, "gte", declaration.minimum);
      }
      case "graveyard": {
        const cards = "monsterAttribute" in declaration ? filterCards(context, duel.state, {
          perspectivePlayerId: playerId,
          anyOf: [{ allOf: [
            { type: "location", relativePlayer: "self", zone: "graveyard", negated: false },
            { type: "monster_attribute", attribute: declaration.monsterAttribute, negated: false },
          ] }],
        }) : player.graveyard;
        return compareNumeric(cards.length, "gte", declaration.minimum);
      }
      case "deck": return compareNumeric(player.deck.length, "gte", declaration.minimum);
      case "banished":
        return compareNumeric(player.banishedCards.length, "gte", declaration.minimum) &&
          (!declaration.requireEmptyGraveyard || player.graveyard.length === 0);
      case "hand": return compareNumeric(duel.state.players[getOpponentPlayerId(playerId)].hand.length, "gte", declaration.minimum);
    }
  }
  if (declaration.type === "life_points") {
    return meetsLifePointsCondition(duel.state, playerId, declaration);
  }
  if (declaration.type === "life_point_deficit") {
    const { players } = duel.state;
    const deficit = players[getOpponentPlayerId(playerId)].lifePoints - players[playerId].lifePoints;
    return compareNumeric(deficit, "gte", declaration.minimum);
  }
  const query = activationHistoryQuerySchema.parse({
    relativeToPlayerId: playerId, scope: { type: "turn", turnNumber: duel.state.turnNumber },
    allOf: declaration.allOf, resultPolicy: declaration.resultPolicy, aggregate: declaration.aggregate ?? "exists",
  });
  assertKnownCardDefinitions(context, query);
  return evaluateActivationHistoryQuery(context, duel.timeline, query, duel.state).value === true;
}
