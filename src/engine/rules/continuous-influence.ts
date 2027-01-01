import { columnNegation } from "../../domain/column-negation.js";
import { retainsTrapType } from "../../domain/monster-properties.js";
import { blocksOtherSpellTrap } from "../effects/spell-trap-immunity.js";
import { currentLevel, hasLevel } from "../materials/level.js";
import { isPendingFlip } from "./summon-eligibility.js";
import { firstTrapSuppressor } from "../../domain/trap-suppression.js";
import { originalNameNegation, sharesOriginalName } from "../../domain/original-name.js";
import { hasEquippedGeminiStatus } from "../../domain/monster-stat.js";
import { monsterDeclarations } from "./monster-acquisition.js";
import { counterCount } from "../../domain/card-counters.js";
import type { CardInState, CardZone } from "../../domain/card-filter.js";
import { counterNegations } from "../../domain/counter-negation.js";
import { fieldProtection, statZoneCards, statZoneDependencies } from "../../domain/stat-zone-count.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { locateMonsterObject, monsterSlots } from "../../domain/monster-zones.js";
import { fieldRaceChange } from "../../domain/monster-race.js";
import type { CardDefinition, ContinuousSpellTrapEffect, MonsterAttribute, MonsterCardDefinition } from "../../domain/card.js";
import { isNegatedCardActivationSource } from "../../domain/chain.js";
import { equippedMonster, hasFaceUpEquipMonster } from "../../domain/equip.js";
import { getOpponentPlayerId, type CardInstance, type GameState, type MonsterInstance, type PlayingGameState, type PlayerId, type SpellTrapInstance } from "../../domain/state.js";
import type { RuleContext } from "./context.js";

type InfluenceBoard = Pick<PlayingGameState, "players" | "pendingSummon" | "chainLifecycle" | "battleContinuation" | "equipRelations">;
type Cards = Pick<RuleContext, "cardsById">;

export function hasFieldProtection(context: Cards, state: InfluenceBoard, card: CardObjectId,
  against: "battle_destruction" | "spell_trap_effects") {
  if (!statZoneDependencies(context.cardsById).protection || !locateMonsterObject(state.players, card)) return false;
  const members = new Map(statZoneCards(state.players, context.cardsById));
  const calculation = state.battleContinuation?.calculation;
  if (calculation?.status === "calculated") for (const pending of calculation.pendingDestruction) {
    const member = members.get(pending.card.instanceId);
    if (member?.monster?.zoneVersion === pending.card.zoneVersion) member.frozenStats = pending.current;
  }
  return fieldProtection(context.cardsById, members, card.instanceId, against);
}

export function fieldCounterNegations(context: Cards, state: InfluenceBoard) {
  if (!statZoneDependencies(context.cardsById).counterSuppression) return () => undefined;
  const calculation = state.battleContinuation?.calculation;
  return counterNegations(context.cardsById, statZoneCards(state.players, context.cardsById), undefined, card =>
    calculation?.status === "calculated" && calculation.pendingDestruction.some(entry => isSameCardObject(entry.card, card)));
}

export function monsterCounterNegation(context: Cards, state: PlayingGameState, card: CardObjectId) {
  const host = locateMonsterObject(state.players, card)?.monster;
  if (host?.counters && host.position !== "face_down_defense")
    return fieldCounterNegations(context, state)(host.definitionId, host);
}

function* eligibleMonsterSources(context: Cards, state: InfluenceBoard, playerId: PlayerId,
  purpose: "continuous" | "gemini_identity" = "continuous") {
  const calculation = state.battleContinuation?.calculation;
  let negated: ReturnType<typeof fieldCounterNegations> | undefined;
  for (const [zoneIndex, source] of monsterSlots(state.players[playerId]).entries()) {
    if (!source || source.targetNegation || source.position === "face_down_defense" || isPendingFlip(state, source)) continue;
    if (originalNameNegation(context.cardsById, state.players, source.definitionId)) continue;
    if (deckSummonRestriction(context, state, source, "negate_deck_summoned_monster_effects")) continue;
    // Determination stops continuous effects, but Gemini identity lasts until departure.
    if (purpose === "continuous" && calculation?.status === "calculated" && calculation.pendingDestruction.some(
      object => object.playerId === playerId && isSameCardObject(object.card, source))) continue;
    if (source.counters && (negated ??= fieldCounterNegations(context, state))(source.definitionId, source)) continue;
    for (const definition of monsterDeclarations(context.cardsById, source)) yield { source, definition, zone: "monster_zone" as const, zoneIndex };
  }
}

const suppressors = new WeakMap<Cards["cardsById"], Set<number>>();

/** Check eligible sources before applying their suppression, never by recursing into activeMonsterSources. */
export function fieldMonsterInfluencesNegated(context: Cards, state: InfluenceBoard): boolean {
  let ids = suppressors.get(context.cardsById);
  if (!ids) {
    ids = new Set<number>();
    for (const card of context.cardsById.values()) {
      if (card.effects?.some(e => "influence" in e && e.influence.type === "negate_field_monster_influences"))
        ids.add(card.id);
    }
    suppressors.set(context.cardsById, ids);
  }
  if (!ids.size) return false;
  for (const playerId of [0, 1] as const) {
    for (const { definition } of activeSpellTrapSources(context, state, playerId))
      if (ids.has(definition.id)) return true;
    for (const { definition } of eligibleMonsterSources(context, state, playerId))
      if (ids.has(definition.id)) return true;
  }
  return false;
}

export type MonsterSource = {
  source: MonsterInstance;
  definition: MonsterCardDefinition;
  zone: "monster_zone";
  zoneIndex: number;
};

/** A continuous grant disappears with its source. Only actual summons set the stored flag. */
export function hasGeminiSummonStatus(context: Cards, state: InfluenceBoard, card: MonsterInstance) {
  if (card.geminiSummoned) return true;
  const target = context.cardsById.get(card.definitionId);
  if (target?.cardType !== "monster" || !target.monsterTraits.includes("gemini") || card.position === "face_down_defense")
    return false;
  if (hasEquippedGeminiStatus(context.cardsById, card,
    ref => !!originalNameNegation(context.cardsById, state.players, ref.definitionId))) return true;
  for (const id of [0, 1] as const)
    for (const { source, definition } of activeContinuousSources(context, state, id)) {
      if (card.otherEffectImmunity && !isSameCardObject(source, card)) continue;
      if (card.spellTrapImmunity && definition.cardType !== "monster") continue;
      if (definition.effects?.some(e => "influence" in e && e.influence.type === "treat_field_gemini_as_gemini_summoned"))
        return true;
    }
  return false;
}

/** The recipient gains an effect even when its own effects cannot apply. */
export function gainsPiercingEffect(context: Cards, state: InfluenceBoard, playerId: PlayerId,
  card: MonsterInstance, printed: MonsterCardDefinition) {
  if (card.position === "face_down_defense" || !hasLevel(printed)) return false;
  for (const { source, definition } of activeContinuousSources(context, state, playerId)) {
    if (card.otherEffectImmunity && !isSameCardObject(source, card)) continue;
    if (card.spellTrapImmunity && definition.cardType !== "monster") continue;
    if (definition.effects?.some(e => "influence" in e && e.influence.type === "grant_piercing_effect" &&
      printed.race === e.influence.originalRace && currentLevel(card, printed.level) >= e.influence.minimumLevel)) return true;
  }
  return false;
}

export function hasNegatedFieldMonster(context: Cards, state: InfluenceBoard) {
  const suppressed = fieldMonsterInfluencesNegated(context, state);
  for (const id of [0, 1] as const) {
    for (const card of monsterSlots(state.players[id])) {
      if (!card || card.position === "face_down_defense" || isPendingFlip(state, card)) continue;
      const printed = context.cardsById.get(card.definitionId);
      if (printed?.cardType !== "monster") continue;
      const identity = fieldMonsterIdentity(context, state, id, card, printed);
      if (!identity.effect) continue;
      if (identity.negatedByTarget || suppressed || originalNameNegation(context.cardsById, state.players, card.definitionId) ||
          deckSummonRestriction(context, state, card, "negate_deck_summoned_monster_effects") ||
          card.counters && fieldCounterNegations(context, state)(card.definitionId, card)) return true;
    }
  }
  return false;
}

export function fieldMonsterIdentity(context: Cards, state: InfluenceBoard, playerId: PlayerId,
  card: MonsterInstance, printed: MonsterCardDefinition) {
  const gained = gainsPiercingEffect(context, state, playerId, card, printed);
  const asNormal = !gained && (!!card.acquiredDefinitionId || printed.effects?.some(e =>
    "influence" in e && e.influence.type === "treat_self_as_normal_on_field_and_in_graveyard")) &&
    hasNormalGeminiIdentity(context, state, playerId, card);
  const effect = gained || (!asNormal && printed.monsterTraits.includes("effect"));
  return { effect, normal: !!asNormal || (!gained && printed.monsterTraits.includes("normal")),
    negatedByTarget: effect && !!card.targetNegation };
}

export function hasNormalGeminiIdentity(context: Cards, state: InfluenceBoard, playerId: PlayerId, card: CardObjectId) {
  if (fieldMonsterInfluencesNegated(context, state)) return false;
  for (const { source, definition } of eligibleMonsterSources(context, state, playerId, "gemini_identity"))
    if (isSameCardObject(source, card) && !hasGeminiSummonStatus(context, state, source) &&
        definition.effects?.some(e => "influence" in e && e.influence.type === "treat_self_as_normal_on_field_and_in_graveyard"))
      return true;
  return false;
}

export function* activeMonsterSources(
  context: Cards, state: InfluenceBoard, playerId: PlayerId,
): Generator<MonsterSource, void, unknown> {
  if (!fieldMonsterInfluencesNegated(context, state)) yield* eligibleMonsterSources(context, state, playerId);
}

export function controlChangeProhibitions(context: Cards, state: GameState, playerId: PlayerId) {
  const blocked = new Set<CardInstance["instanceId"]>();
  if (state.status === "playing") {
    for (const { source, definition } of activeMonsterSources(context, state, playerId)) {
      if (definition.effects?.some(e => "influence" in e && e.influence.type === "prohibit_self_control_change"))
        blocked.add(source.instanceId);
    }
  }
  return blocked;
}

export function normalSummonProtected(context: Cards, state: InfluenceBoard, card: CardInstance) {
  const target = context.cardsById.get(card.definitionId);
  if (target?.cardType !== "monster") return false;
  for (const id of [0, 1] as const)
    for (const { source, definition } of activeMonsterSources(context, state, id))
      if (definition.effects?.some(e => "influence" in e && e.influence.type === "protect_normal_summon" &&
        target.monsterTraits.includes(e.influence.printedTrait) &&
        (!e.influence.afterGeminiSummon || hasGeminiSummonStatus(context, state, source)))) return true;
  return false;
}

/** A continuous override belongs to this face-up occurrence, never to its definition or next zone. */
export function currentMonsterName(context: Cards, state: PlayingGameState, playerId: PlayerId, card: CardInstance) {
  // Keep the calculation-time name without reactivating a defeated monster's continuous effects.
  const calculation = state.battleContinuation?.calculation;
  if (calculation?.status === "calculated") {
    const pending = calculation.pendingDestruction.find(entry => isSameCardObject(entry.card, card));
    if (pending) return pending.currentNameId ?? card.definitionId;
  }
  if ("acquiredDefinitionId" in card && typeof card.acquiredDefinitionId === "number") return card.acquiredDefinitionId;
  const definition = context.cardsById.get(card.definitionId);
  if (definition?.cardType === "monster") for (const effect of definition.effects ?? []) {
    if (!("influence" in effect) || effect.influence.type !== "change_self_name") continue;
    for (const { source } of activeMonsterSources(context, state, playerId))
      if (isSameCardObject(source, card) && (!effect.influence.afterGeminiSummon || hasGeminiSummonStatus(context, state, source)))
        return effect.influence.cardId;
  }
  return card.currentNameId ?? card.definitionId;
}

/** A field-wide replacement only affects the live face-up occurrence, including either Extra Monster Zone. */
export function currentMonsterAttributes(context: Cards, state: PlayingGameState, playerId: PlayerId,
  card: CardInstance, definition: MonsterCardDefinition): readonly MonsterAttribute[] {
  const target = locateMonsterObject(state.players, card)?.monster;
  if (!target || target.position === "face_down_defense" || isPendingFlip(state, target)) return [definition.attribute];
  for (const id of [0, 1] as const) {
    for (const { source, effect } of activeContinuousEffects(context, state, id)) {
      if (effect.influence.type !== "set_face_up_monster_attribute") continue;
      if (target.otherEffectImmunity && !isSameCardObject(source, target)) continue;
      if (blocksOtherSpellTrap(context, target.spellTrapImmunity, source) ||
          context.cardsById.get(source.definitionId)?.cardType !== "monster" &&
          hasFieldProtection(context, state, target, "spell_trap_effects")) continue;
      return [effect.influence.attribute];
    }
  }
  if (target.turnAttribute) return [target.turnAttribute];
  let attributes = [definition.attribute];
  let active = false;
  for (const effect of definition.effects ?? []) {
    if (!("influence" in effect) || effect.influence.type !== "change_self_attribute") continue;
    if (!active) {
      for (const { source } of activeMonsterSources(context, state, playerId))
        if (isSameCardObject(source, card)) { active = true; break; }
      if (!active) break;
    }
    const { mode, attribute } = effect.influence;
    if (mode === "replace") attributes = [attribute];
    else if (!attributes.includes(attribute)) attributes.push(attribute);
  }
  return attributes;
}

type ContinuousSource =
  | MonsterSource
  | { readonly source: SpellTrapInstance; readonly definition: Exclude<CardDefinition, { cardType: "monster" }>;
      readonly zone: "field_zone" | "spell_trap_zone"; readonly zoneIndex: number };

// Source lifetime is independent of which player, race or count an operation applies to.
export function* activeContinuousSources(
  context: Cards, state: InfluenceBoard, playerId: PlayerId,
): Generator<ContinuousSource, void, unknown> {
  yield* activeMonsterSources(context, state, playerId);
  yield* activeSpellTrapSources(context, state, playerId);
}

// Read established copies before filtering suppressed traps. A later copy stays
// established and can take over immediately when the earliest one leaves.
function* establishedTraps(context: Cards, state: InfluenceBoard): Generator<[{ playerId: PlayerId; zoneIndex: number }, SpellTrapInstance]> {
  for (const playerId of [0, 1] as const) {
    for (const [zoneIndex, source] of state.players[playerId].spellTrapZone.entries()) {
      if (!source || source.targetNegation || source.presentation !== "face_up" || source.continuousCardActivation !== "resolved" ||
          isNegatedCardActivationSource(state.chainLifecycle, source)) continue;
      if (columnNegation(state.players, playerId, zoneIndex, source) || originalNameNegation(context.cardsById, state.players, source.definitionId)) {
        const definition = context.cardsById.get(source.definitionId);
        if (definition?.cardType !== "trap" || definition.negationProtection?.scope !== "card") continue;
      }
      yield [{ playerId, zoneIndex }, source];
    }
  }
}

export function fieldTrapNegation(context: Cards, state: InfluenceBoard, target: CardObjectId) {
  const first = firstTrapSuppressor(context.cardsById, establishedTraps(context, state));
  if (!first || isSameCardObject(first.source, target)) return;
  return { ...first.key, effectId: first.effectId, definitionId: first.source.definitionId, zone: "spell_trap_zone" as const };
}

function* activeSpellTrapSources(context: Cards, state: InfluenceBoard, playerId: PlayerId, trapsOnly = false) {
  const { spellTrapZone, fieldZone } = state.players[playerId];
  for (const [index, source] of [...spellTrapZone, fieldZone].entries()) {
    if (!source || source.targetNegation || source.presentation !== "face_up" ||
        isNegatedCardActivationSource(state.chainLifecycle, source)) continue;
    const definition = context.cardsById.get(source.definitionId);
    if (!definition || definition.cardType === "monster" || trapsOnly && definition.cardType !== "trap") continue;
    if (definition.negationProtection?.scope !== "card" &&
        (columnNegation(state.players, playerId, index, source) || originalNameNegation(context.cardsById, state.players, source.definitionId))) continue;
    if (definition.cardType === "spell" && definition.spellType === "equip") {
      const target = equippedMonster(state, source);
      if (source === fieldZone || !target || !hasFaceUpEquipMonster(state.players, target)) continue;
    } else {
      if (source.continuousCardActivation !== "resolved") continue;
      const persistent = source === fieldZone
        ? definition.cardType === "spell" && definition.spellType === "field"
        : definition.cardType === "spell" && definition.spellType === "continuous" ||
          definition.cardType === "trap" && definition.trapType === "continuous";
      if (!persistent) continue;
      if (definition.cardType === "trap" && fieldTrapNegation(context, state, source)) continue;
      if (definition.cardType === "spell" && definition.spellType === "continuous" &&
          continuousSpellInfluencesNegated(context, state)) continue;
    }
    const zone = source === fieldZone ? "field_zone" : "spell_trap_zone";
    yield { source, definition, zone, zoneIndex: source === fieldZone ? 0 : index } as const;
  }
}

// Read established traps directly, without asking whether a Spell is itself active.
function continuousSpellInfluencesNegated(context: Cards, state: InfluenceBoard) {
  for (const id of [0, 1] as const) {
    for (const { definition } of activeSpellTrapSources(context, state, id, true))
      if (definition.effects?.some(e => "influence" in e && e.influence.type === "negate_continuous_spell_influences"))
        return true;
  }
  return false;
}

export function declaresEntryBan(definition: CardDefinition) {
  return definition.effects?.some(e => "influence" in e && e.influence.type === "prohibit_declared_name_entry") === true;
}

// Only check attempts to enter play (including summoning equipment). Cards
// already in play when a ban starts or resumes retain their existing actions.
export function entryProhibited(context: Cards, state: PlayingGameState, originalNameId: number) {
  for (const id of [0, 1] as const) {
    if (!state.players[id].spellTrapZone.some(s => s?.declaredNameId !== undefined)) continue;
    for (const { source, definition } of activeSpellTrapSources(context, state, id)) {
      if (source.declaredNameId === undefined || !declaresEntryBan(definition)) continue;
      const declared = context.cardsById.get(source.declaredNameId);
      const entering = context.cardsById.get(originalNameId);
      if (declared && entering && sharesOriginalName(declared, entering)) return true;
    }
  }
  return false;
}

// Entry is impossible under an active declaration, so any source still on
// the field necessarily predates its application (including a resumption).
// Use the location before costs, never the source's location at resolution.
export function declaredNameForbidsEffect(
  context: Cards, state: PlayingGameState, originalNameId: number,
  sourceZone: CardZone,
) {
  return sourceZone !== "monster_zone" && sourceZone !== "spell_trap_zone" && sourceZone !== "field_zone" &&
    entryProhibited(context, state, originalNameId);
}

export function* activeContinuousEffects(context: Cards, state: PlayingGameState, playerId: PlayerId) {
  for (const { source, definition } of activeContinuousSources(context, state, playerId)) {
    for (const effect of definition.effects ?? []) {
      if ("influence" in effect) yield { source, effect };
    }
  }
}

// Bind only sources established at summon success. Immunity and suppression
// are checked again on every use without losing the original occurrence.
export function deckSummonSources(context: Cards, state: InfluenceBoard) {
  const sources: CardObjectId[] = [];
  for (const playerId of [0, 1] as const) {
    for (const { source, definition } of activeSpellTrapSources(context, state, playerId)) {
      if (definition.effects?.some(e => "influence" in e &&
          (e.influence.type === "negate_deck_summoned_monster_effects" || e.influence.type === "prohibit_deck_summoned_attacks")))
        sources.push(cardObjectIdOf(source));
    }
  }
  return sources.length ? sources : undefined;
}

export function deckSummonRestriction(context: Cards, state: InfluenceBoard, target: MonsterInstance,
  type: "negate_deck_summoned_monster_effects" | "prohibit_deck_summoned_attacks") {
  if (!target.deckSummonSources || target.position === "face_down_defense" || target.otherEffectImmunity ||
      hasFieldProtection(context, state, target, "spell_trap_effects")) return;
  for (const playerId of [0, 1] as const) {
    for (const { source, definition, zone, zoneIndex } of activeSpellTrapSources(context, state, playerId)) {
      if (!target.deckSummonSources.some(ref => isSameCardObject(ref, source)) ||
          target.spellTrapImmunity && !isSameCardObject(target.spellTrapImmunity, source)) continue;
      for (const effect of definition.effects ?? []) {
        if ("influence" in effect && effect.influence.type === type)
          return { definitionId: definition.id, effectId: effect.effectId, playerId, zone, zoneIndex };
      }
    }
  }
}

/** A field activation is suppressed only while its original occurrence remains face up. */
export function fieldActivationNegation(context: Cards, state: PlayingGameState,
  card: CardObjectId, activatingPlayerId: PlayerId) {
  const target = locateMonsterObject(state.players, card)?.monster;
  if (!target || target.position === "face_down_defense") return;
  return deckSummonRestriction(context, state, target, "negate_deck_summoned_monster_effects")
    ?? fieldNegationSource(context, state, { target, activatingPlayerId });
}

export function consumingSpellNegation(context: Cards, state: PlayingGameState, playerId: PlayerId) {
  for (const { definition, zone, zoneIndex } of activeSpellTrapSources(context, state, playerId)) {
    for (const effect of definition.effects) {
      if ("influence" in effect && effect.influence.type === "negate_opponent_field_spell_and_send_self_to_grave")
        return { definitionId: definition.id, effectId: effect.effectId, playerId, zone, zoneIndex };
    }
  }
}

export function fieldNegationSource(context: Cards, state: PlayingGameState,
  request: { target: MonsterInstance; activatingPlayerId: PlayerId } | "negate_field_activated_pendulum_effects" | "negate_field_activated_spell_effects" |
    "negate_banished_monster_mandatory_graveyard_recovery") {
  for (const playerId of [0, 1] as const) {
    for (const { definition, zone, zoneIndex } of activeContinuousSources(context, state, playerId)) {
      for (const effect of definition.effects ?? []) {
        if (!("influence" in effect)) continue;
        const op = effect.influence;
        if (typeof request === "string") {
          if (op.type !== request) continue;
        } else {
          if (op.type !== "negate_field_activated_monster_effects") continue;
          const side = request.activatingPlayerId === playerId ? "self" : "opponent";
          if (op.activatingPlayer && op.activatingPlayer !== side) continue;
          if (op.counterType && !counterCount(request.target, op.counterType)) continue;
        }
        return { definitionId: definition.id, effectId: effect.effectId, playerId, zone, zoneIndex };
      }
    }
  }
}

export function protectedSpellTrap(context: Cards, state: PlayingGameState, candidate: CardInState): boolean {
  const { card, zone, playerId } = candidate;
  // An activation-negated card may still occupy a slot pending cleanup.
  if (zone === "monster_zone") {
    if (!retainsTrapType(context.cardsById.get(card.definitionId))) return false;
  } else if ((zone !== "spell_trap_zone" && zone !== "field_zone") ||
      isNegatedCardActivationSource(state.chainLifecycle, card)) return false;
  return hasContinuousInfluence(context, state, playerId,
    op => op.type === "protect_own_spell_traps_from_effect_destruction");
}

function publicFieldIds(context: Cards, state: PlayingGameState, { zone, card }: CardInState) {
  if (zone === "monster_zone") {
    if (!("position" in card) || card.position === "face_down_defense") return;
  } else if ((zone !== "spell_trap_zone" && zone !== "field_zone") ||
      !("presentation" in card) || card.presentation !== "face_up" ||
      isNegatedCardActivationSource(state.chainLifecycle, card)) return;
  return context.cardsById.get(card.definitionId)?.cardFields;
}

// The restriction follows the activating player's opponent, even for targets on the activator's field.
function protectedByAttribute(context: Cards, state: PlayingGameState, playerId: PlayerId, candidate: CardInState) {
  const { zone, card } = candidate;
  if (zone !== "monster_zone" || !("position" in card) || card.position === "face_down_defense" ||
      isPendingFlip(state, card)) return false;
  const opponent = getOpponentPlayerId(playerId);
  for (const { source, definition } of activeMonsterSources(context, state, opponent)) {
    if (!definition.effects?.some(e => "influence" in e &&
        e.influence.type === "protect_same_attribute_monsters_from_opponent_targeting")) continue;
    if (isSameCardObject(source, card)) return true;
    const host = context.cardsById.get(source.definitionId);
    const target = context.cardsById.get(card.definitionId);
    if (host?.cardType !== "monster" || target?.cardType !== "monster") continue;
    const attributes = currentMonsterAttributes(context, state, opponent, source, host);
    if (currentMonsterAttributes(context, state, candidate.playerId, card, target)
        .some(attribute => attributes.includes(attribute))) return true;
  }
  return false;
}

export function protectedFromEffect(
  context: Cards, state: PlayingGameState, playerId: PlayerId, candidate: CardInState,
  against: "targeting" | "effect_destruction",
): boolean {
  if (against === "targeting" && protectedByAttribute(context, state, playerId, candidate)) return true;
  const fields = candidate.playerId !== playerId ? publicFieldIds(context, state, candidate) : undefined;
  if (!candidate.card.counters && !fields?.length) return false;
  for (const { source, effect: { influence } } of activeContinuousEffects(context, state, candidate.playerId)) {
    if (influence.type === "protect_other_own_cards_from_opponent" &&
        fields?.includes(influence.fieldId) && influence.against.includes(against) &&
        !isSameCardObject(source, candidate.card)) return true;
    if ((influence.type === "protect_self_with_counter" ||
        (candidate.playerId !== playerId && influence.type === "protect_self_from_opponent_with_counter")) &&
        influence.against.includes(against) &&
        isSameCardObject(source, candidate.card) && counterCount(source, influence.counterType) >= influence.minimum)
      return true;
  }
  return false;
}

export function faceUpMonsterRace(context: Cards, state: PlayingGameState, definition: MonsterCardDefinition, card: CardObjectId) {
  for (const id of [0, 1] as const)
    for (const source of activeContinuousSources(context, state, id)) {
      const race = fieldRaceChange(source.definition);
      if (race) return race;
    }
  if (definition.raceAfterGeminiSummon) {
    const host = locateMonsterObject(state.players, card);
    if (host && hasGeminiSummonStatus(context, state, host.monster))
      for (const { source } of activeMonsterSources(context, state, host.playerId))
        if (isSameCardObject(source, card)) return definition.raceAfterGeminiSummon;
  }
  return definition.race;
}

/** Net growth allowed on this board. Tributes can offset an existing excess. */
export function monsterCountAllowance(context: Cards, state: PlayingGameState, playerId: PlayerId) {
  const opponent = getOpponentPlayerId(playerId);
  const cap = monsterSlots(state.players[opponent]).filter(Boolean).length;
  if (!cap || !hasContinuousInfluence(context, state, opponent,
    op => op.type === "limit_opponent_normal_summon_by_monster_count")) return Infinity;
  return cap - monsterSlots(state.players[playerId]).filter(Boolean).length;
}

export function hasContinuousInfluence(
  context: Cards, state: PlayingGameState, playerId: PlayerId,
  matches: (operation: ContinuousSpellTrapEffect["influence"]) => boolean,
): boolean {
  for (const { effect } of activeContinuousEffects(context, state, playerId)) {
    if (matches(effect.influence)) return true;
  }
  return false;
}

export function fieldTemporaryBanishProhibited(context: Cards, state: PlayingGameState): boolean {
  const matches = (op: ContinuousSpellTrapEffect["influence"]) => op.type === "prohibit_field_temporary_banishment";
  return hasContinuousInfluence(context, state, 0, matches) || hasContinuousInfluence(context, state, 1, matches);
}

export function graveyardBanishProhibited(context: Cards, state: GameState, actor: PlayerId): boolean {
  return state.status === "playing" && (hasContinuousInfluence(context, state, getOpponentPlayerId(actor),
    op => op.type === "prohibit_opponent_graveyard_banishment" || op.type === "prohibit_graveyard_banishment") ||
    hasContinuousInfluence(context, state, actor, op => op.type === "prohibit_graveyard_banishment"));
}

export function fieldReturnToDeckProhibited(context: Cards, state: PlayingGameState): boolean {
  const matches = (op: ContinuousSpellTrapEffect["influence"]) => op.type === "prohibit_field_return_to_deck";
  return hasContinuousInfluence(context, state, 0, matches) || hasContinuousInfluence(context, state, 1, matches);
}

export function specialSummonsProhibited(context: Cards, state: PlayingGameState): boolean {
  const matches = (op: ContinuousSpellTrapEffect["influence"]) => op.type === "prohibit_both_special_summons";
  return hasContinuousInfluence(context, state, 0, matches) || hasContinuousInfluence(context, state, 1, matches);
}

export function hasUnlimitedHand(context: Cards, state: PlayingGameState): boolean {
  const matches = (op: ContinuousSpellTrapEffect["influence"]) => op.type === "remove_both_hand_limits";
  return hasContinuousInfluence(context, state, state.activePlayerId, matches) ||
    hasContinuousInfluence(context, state, getOpponentPlayerId(state.activePlayerId), matches);
}
