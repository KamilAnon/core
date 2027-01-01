import { currentGraveyardName } from "../domain/graveyard-name.js";
import { monsterZoneDefinition, retainsTrapType } from "../domain/monster-properties.js";
import { faceUpMonsterRace, fieldMonsterIdentity, currentMonsterName } from "./rules/continuous-influence.js";
import { monsterDeclarations } from "./rules/monster-acquisition.js";
import { currentLevel } from "./materials/level.js";
import { currentPendulumScale } from "./pendulum-zone.js";
import { counterCount, mentionsSelfPlacement } from "../domain/card-counters.js";
import { readPrintedMonsterStat, comparePrintedStats } from "../domain/monster-stat.js";
import { monsterSlots } from "../domain/monster-zones.js";
import { compareNumeric } from "../domain/numeric-comparison.js";
import { isNegatedCardActivationSource } from "../domain/chain.js";
import { equippedMonster } from "../domain/equip.js";
import { spellTypeOf } from "../domain/card.js";
import {
  publicTargetTypeMatch, readsCardDefinition, isHandAttackLimit, hasMonsterAttributeCondition, requiresFaceUpMonster, requiresOwnDeckOrGraveyard, requiresOwnGraveyard,
} from "../domain/card-filter.js";
import type {
  CardFilter,
  CardFilterClause,
  CardFilterTemplate,
  CardFilterCondition,
  CardInState,
} from "../domain/card-filter.js";
import type { GameState, MonsterInstance, PlayerId } from "../domain/state.js";
import { getOpponentPlayerId } from "../domain/state.js";
import { GameRuleError } from "./errors.js";
import type { RuleContext } from "./rules/context.js";

function requiredScope(clause: CardFilterClause) {
  const graveOnly = requiresOwnGraveyard(clause);
  const deckOrGrave = requiresOwnDeckOrGraveyard(clause);
  if (!graveOnly && !deckOrGrave) {
    const attribute = hasMonsterAttributeCondition(clause);
    if ((attribute || clause.allOf.some(c => c.type === "numeric")) && requiresFaceUpMonster(clause))
      return "face_up_monster" as const;
    if (!attribute) return undefined;
  }
  const locations = clause.allOf.filter((condition) => condition.type === "location");
  const zone = locations.find((location) => !location.negated && location.relativePlayer === "self")?.zone;
  // No permitted location or an empty intersection must prevent all lookups.
  if (graveOnly && zone !== "graveyard") return null;
  if (zone !== "deck" && zone !== "graveyard" && (deckOrGrave || zone !== "hand")) return null;
  return locations.every((location) =>
    (location.relativePlayer === "self" && location.zone === zone) !== location.negated,
  ) ? zone : null;
}

function isPublicTarget(candidate: CardInState): boolean {
  switch (candidate.zone) {
    case "graveyard": return true;
    case "hand": case "deck": return false;
    case "extra_deck": return candidate.extraDeckPresentation === "face_up";
    case "banished": return candidate.banishedPresentation === "face_up";
    case "monster_zone": return "position" in candidate.card && candidate.card.position !== "face_down_defense";
    case "spell_trap_zone": case "field_zone": return "presentation" in candidate.card && candidate.card.presentation === "face_up";
  }
}

export function filterCards(
  context: Pick<RuleContext, "cardsById" | "hiddenPaymentCards">,
  state: GameState,
  filter: CardFilter,
  usage?: "hand_reveal" | "hand_discard" | "target" | "face_up_field",
): readonly CardInState[] {
  // Scope the entire clause before looking up definitions, regardless of atom order.
  const handOnly = usage === "hand_reveal" || usage === "hand_discard" && isHandAttackLimit(filter);
  const clauses = filter.anyOf.map(clause => {
    if (usage === "face_up_field") return { clause, scope: "face_up_field" as const };
    if (usage === "target") return {
      scope: "target" as const,
      publicConditions: clause.allOf.filter(c => !readsCardDefinition(c)),
      definitions: clause.allOf.filter(readsCardDefinition),
    };
    return { clause, scope: handOnly ? "hand" as const : requiredScope(clause) };
  });
  return cardsInState(state).filter((candidate) =>
    !(candidate.zone === "graveyard" && context.hiddenPaymentCards?.has(candidate.card.instanceId)) &&
    !((candidate.zone === "spell_trap_zone" || candidate.zone === "field_zone") &&
      isNegatedCardActivationSource(state.status === "playing" ? state.chainLifecycle : undefined, candidate.card)) &&
    clauses.some(branch => {
      const matches = (condition: CardFilterCondition) => matchesCondition(context, candidate, filter.perspectivePlayerId, condition, state);
      if (branch.scope === "target") {
        if (!branch.publicConditions.every(matches)) return false;
        if (!branch.definitions.length) return true;
        // An unavailable fact is not false: never apply negation to it.
        const visible = candidate.playerId === filter.perspectivePlayerId || isPublicTarget(candidate);
        return branch.definitions.every(c => visible ? matches(c) : publicTargetTypeMatch(candidate.zone, c) === true);
      }
      const { clause, scope } = branch;
      if (scope === "face_up_field") {
        if ((candidate.zone !== "monster_zone" && candidate.zone !== "spell_trap_zone") || !isPublicTarget(candidate))
          return false;
      } else if (scope === "face_up_monster") {
        if (candidate.zone !== "monster_zone" || !("position" in candidate.card) || candidate.card.position === "face_down_defense")
          return false;
        if (clause.allOf.some(c => c.type === "location" && matchesLocation(candidate, filter.perspectivePlayerId, c) === c.negated))
          return false;
      } else if (scope !== undefined && (candidate.zone !== scope || candidate.playerId !== filter.perspectivePlayerId)) {
        return false;
      }
      return clause.allOf.every(matches);
    }),
  );
}

export function cardsInState(state: GameState): readonly CardInState[] {
  return ([0, 1] as const).flatMap((playerId) => {
    const player = state.players[playerId];
    return [
      ...player.deck.map((card, zoneIndex) => ({
        card,
        playerId,
        zone: "deck" as const,
        zoneIndex,
      })),
      ...(player.extraDeck ?? []).map(({ card, presentation }, zoneIndex) => ({
        card, playerId, zone: "extra_deck" as const, zoneIndex,
        extraDeckPresentation: presentation,
      })),
      ...player.hand.map((card, zoneIndex) => ({
        card,
        playerId,
        zone: "hand" as const,
        zoneIndex,
      })),
      ...monsterSlots(player).flatMap((card, zoneIndex) =>
        card === null
          ? []
          : [{ card, playerId, zone: "monster_zone" as const, zoneIndex }],
      ),
      ...player.spellTrapZone.flatMap((card, zoneIndex) =>
        card === null
          ? []
          : [{ card, playerId, zone: "spell_trap_zone" as const, zoneIndex }],
      ),
      ...(player.fieldZone === undefined || player.fieldZone === null
        ? []
        : [{ card: player.fieldZone, playerId, zone: "field_zone" as const, zoneIndex: 0 }]),
      ...player.graveyard.map((card, zoneIndex) => ({
        card,
        playerId,
        zone: "graveyard" as const,
        zoneIndex,
      })),
      ...player.banishedCards.map(({ card, presentation }, zoneIndex) => ({
        card,
        playerId,
        zone: "banished" as const,
        zoneIndex,
        banishedPresentation: presentation,
      })),
    ];
  });
}

type CardLocation = Pick<CardInState, "playerId" | "zone">;

function matchesLocation(
  candidate: CardLocation,
  perspectivePlayerId: PlayerId,
  condition: Extract<CardFilterCondition, { type: "location" }>,
): boolean {
  const playerId = condition.relativePlayer === "self" ? perspectivePlayerId : getOpponentPlayerId(perspectivePlayerId);
  return candidate.playerId === playerId && candidate.zone === condition.zone;
}

// Project only location atoms. Presentation and definition checks belong to selection.
export function matchesDestroyTargetLocation(
  filter: CardFilterTemplate,
  perspectivePlayerId: PlayerId,
  candidate: CardLocation,
): boolean {
  const { zone } = candidate;
  if (zone !== "monster_zone" && zone !== "spell_trap_zone" && zone !== "field_zone") return false;
  // Legacy direct resolution inputs without locations never grant Field Zone access.
  if (!filter.anyOf.length) return zone !== "field_zone";
  return filter.anyOf.some(({ allOf }) =>
    (zone !== "field_zone" || allOf.some(c => c.type === "location" && !c.negated)) &&
    allOf.every(c => c.type !== "location" || matchesLocation(candidate, perspectivePlayerId, c) !== c.negated),
  );
}

// A selection event records identity and location, but not counters, field position or set status.
export function matchesSelectionBinding(
  context: Pick<RuleContext, "cardsById">, filter: CardFilterTemplate, perspectivePlayerId: PlayerId, card: CardInState,
): boolean {
  return filter.anyOf.some(({ allOf }) => allOf.every(c =>
    c.type === "has_even_pendulum_scale" || c.type === "level_between_pendulum_scales" ||
    c.type === "counter_count" || c.type === "monster_position" || c.type === "set_card" || c.type === "face_up_card" ||
    (c.type === "pendulum_zone_card" && card.zone === "spell_trap_zone") ||
    (c.type === "extra_deck_presentation" && card.extraDeckPresentation === undefined) ||
    (c.type === "banished_presentation" && card.banishedPresentation === undefined) ||
    matchesCondition(context, card, perspectivePlayerId, c)));
}

// A frozen reference retains the original zone, side and definition, but not e.g. battle position.
export function matchesReturnTargetBinding(
  context: Pick<RuleContext, "cardsById">, filter: CardFilterTemplate, perspectivePlayerId: PlayerId, target: CardInState,
): boolean {
  return filter.anyOf.some(({ allOf }) => allOf.every(c =>
    (c.type !== "location" && c.type !== "card_type" && c.type !== "banished_presentation") ||
    // The frozen reference does not record whether a monster card was equipped at selection.
    (target.zone === "spell_trap_zone" && c.type === "card_type" && c.cardType === "spell" &&
      context.cardsById.get(target.card.definitionId)?.cardType === "monster") ||
    matchesCondition(context, target, perspectivePlayerId, c)));
}

/** The containing action supplies the public field location, including in historical facts. */
export function matchesFaceUpMonsterFilter(
  context: Pick<RuleContext, "cardsById">, perspectivePlayerId: PlayerId, filter: CardFilterTemplate,
  candidate: { card: MonsterInstance; playerId: PlayerId; zoneIndex: number },
  state?: GameState,
): boolean {
  return candidate.card.position !== "face_down_defense" &&
    matchesMonsterFilter(context, perspectivePlayerId, filter, candidate, state);
}

export function matchesMonsterFilter(
  context: Pick<RuleContext, "cardsById">, perspectivePlayerId: PlayerId, filter: CardFilterTemplate,
  candidate: { card: MonsterInstance; playerId: PlayerId; zoneIndex: number },
  state?: GameState,
): boolean {
  return matchesCandidateFilter(context, perspectivePlayerId, filter, { ...candidate, zone: "monster_zone" }, state);
}

/** Caller supplies a candidate already visible to the evaluating player. */
export function matchesCandidateFilter(context: Pick<RuleContext, "cardsById">, perspectivePlayerId: PlayerId,
  filter: CardFilterTemplate, candidate: CardInState, state?: GameState): boolean {
  return filter.anyOf.some(({ allOf }) =>
    allOf.every(condition => matchesCondition(context, candidate, perspectivePlayerId, condition, state)));
}

export function selectionName(context: Pick<RuleContext, "cardsById">, { zone, card }: CardInState) {
  return zone === "graveyard" ? currentGraveyardName(context.cardsById, card) : card.currentNameId ?? card.definitionId;
}

function candidateDefinition(context: Pick<RuleContext, "cardsById">, candidate: CardInState, readTrapType = false) {
  const raw = context.cardsById.get(candidate.card.definitionId);
  if (readTrapType && retainsTrapType(raw)) return raw;
  return candidate.zone === "monster_zone" ? monsterZoneDefinition(raw) : raw;
}

function matchesCondition(
  context: Pick<RuleContext, "cardsById">,
  candidate: CardInState,
  perspectivePlayerId: PlayerId,
  condition: CardFilterCondition,
  state?: GameState,
): boolean {
  if (condition.type === "monster_trait") {
    const definition = candidateDefinition(context, candidate);
    if (definition?.cardType !== "monster") return condition.negated;
    const trait = condition.trait;
    if (condition.basis !== "original" && (trait === "normal" || trait === "effect")) {
      if (candidate.zone === "monster_zone" && state?.status === "playing" && "position" in candidate.card)
        return fieldMonsterIdentity(context, state, candidate.playerId, candidate.card as MonsterInstance, definition)[trait] !== condition.negated;
      // A selection event does not preserve the grant source or the current level.
      if (!state && candidate.zone === "monster_zone" && !definition.monsterTraits.includes("effect") &&
          [...context.cardsById.values()].some(d => d.effects?.some(e => "influence" in e &&
            e.influence.type === "grant_piercing_effect" && e.influence.originalRace === definition.race))) return true;
      const declarations = candidate.zone === "monster_zone" && "acquiredDefinitionId" in candidate.card
        ? monsterDeclarations(context.cardsById, candidate.card) : [definition];
      if (!declarations.some(d => d.effects?.some(e => "influence" in e &&
          e.influence.type === "treat_self_as_normal_on_field_and_in_graveyard")))
        return definition.monsterTraits.includes(trait) !== condition.negated;
      if (candidate.zone === "graveyard") {
        return (trait === (candidate.card.graveIdentityNegated ? "effect" : "normal")) !== condition.negated;
      }
      if (candidate.zone === "monster_zone" && !state) return true;
    }
    return definition.monsterTraits.includes(trait) !== condition.negated;
  }
  if (condition.type === "card_name") {
    const field = candidate.zone === "monster_zone" && condition.basis === "current";
    // Historical selections without a board do not establish continuous effects.
    if (field && !state) return true;
    const name = field && state?.status === "playing"
      ? currentMonsterName(context, state, candidate.playerId, candidate.card)
      : condition.basis === "current" ? selectionName(context, candidate) : candidate.card.definitionId;
    return (name === condition.cardId) !== condition.negated;
  }
  if (condition.type === "counter_count") {
    if ((candidate.zone !== "monster_zone" && candidate.zone !== "spell_trap_zone" &&
        candidate.zone !== "field_zone") || !isPublicTarget(candidate)) return false;
    return compareNumeric(counterCount(candidate.card, condition.counterType), condition.operator, condition.value)
      !== condition.negated;
  }
  const matched = matchesPositiveCondition(
    context,
    candidate,
    perspectivePlayerId,
    condition,
    state,
  );
  return condition.negated ? !matched : matched;
}

// An equipped monster card remains a monster card and is also treated as an Equip Spell.
function isMonsterEquipment(candidate: CardInState, state: GameState | undefined) {
  return candidate.zone === "spell_trap_zone" && isPublicTarget(candidate) &&
    state !== undefined && equippedMonster(state, candidate.card) !== undefined;
}

function isPendulumZoneCard(candidate: CardInState): boolean {
  return candidate.zone === "spell_trap_zone" && "pendulumZone" in candidate.card && candidate.card.pendulumZone !== undefined;
}

function matchesPositiveCondition(
  context: Pick<RuleContext, "cardsById">,
  candidate: CardInState,
  perspectivePlayerId: PlayerId,
  condition: Exclude<CardFilterCondition, { type: "counter_count" | "card_name" | "monster_trait" }>,
  state?: GameState,
): boolean {
  switch (condition.type) {
    case "special_summoned":
      return candidate.zone === "monster_zone" && "specialSummoned" in candidate.card && candidate.card.specialSummoned === true;
    case "normal_summoned":
      return candidate.zone === "monster_zone" && "normalSummonProvenance" in candidate.card &&
        (candidate.card as MonsterInstance).normalSummonProvenance?.form === "summon";
    case "monster_position":
      return candidate.zone === "monster_zone" &&
        "position" in candidate.card && candidate.card.position === condition.position;
    case "location":
      return matchesLocation(candidate, perspectivePlayerId, condition);
    case "card_type": {
      const definition = candidateDefinition(context, candidate, condition.cardType === "trap");
      if (definition === undefined) {
        throw new GameRuleError(
          "UNKNOWN_CARD_DEFINITION",
          `Unknown card definition: ${candidate.card.definitionId}`,
        );
      }
      return definition.cardType === condition.cardType ||
        condition.cardType === "spell" && definition.cardType === "monster" &&
          (isMonsterEquipment(candidate, state) || isPendulumZoneCard(candidate));
    }
    case "card_id":
      return candidate.card.definitionId === condition.cardId;
    case "card_field": {
      const definition = candidateDefinition(context, candidate);
      if (definition === undefined) {
        throw new GameRuleError(
          "UNKNOWN_CARD_DEFINITION",
          `Unknown card definition: ${candidate.card.definitionId}`,
        );
      }
      return (definition.cardFields ?? []).includes(condition.fieldId);
    }
    case "declared_die_effect": {
      const definition = candidateDefinition(context, candidate);
      if (!definition) throw new GameRuleError("UNKNOWN_CARD_DEFINITION",
        `Unknown card definition: ${candidate.card.definitionId}`);
      const pendulum = definition.cardType === "monster" ? definition.pendulumEffects : undefined;
      return [...(definition.effects ?? []), ...(pendulum ?? [])].some(effect =>
        "resolution" in effect && effect.resolution.some(segment =>
          segment.actions.some(action => action.actionType === "roll_die")));
    }
    case "monster_trait_mention":
      return !!candidateDefinition(context, candidate)?.mentionedMonsterTraits?.includes(condition.trait);
    case "card_name_mention": {
      const definition = candidateDefinition(context, candidate);
      if (definition === undefined) {
        throw new GameRuleError(
          "UNKNOWN_CARD_DEFINITION",
          `Unknown card definition: ${candidate.card.definitionId}`,
        );
      }
      return (definition.mentionedCardIds ?? []).includes(condition.cardId);
    }
    case "extra_deck_presentation":
      return candidate.zone === "extra_deck" &&
        candidate.extraDeckPresentation === condition.presentation;
    case "set_card":
      return candidate.zone === "monster_zone"
        ? "position" in candidate.card && candidate.card.position === "face_down_defense"
        : (candidate.zone === "spell_trap_zone" || candidate.zone === "field_zone") &&
          "presentation" in candidate.card && candidate.card.presentation === "face_down";
    case "pendulum_zone_card": return isPendulumZoneCard(candidate);
    case "has_even_pendulum_scale": {
      if (!state) return false;
      const zone = state.players[perspectivePlayerId].spellTrapZone;
      return [0, 4].some(index => {
        const scale = currentPendulumScale(zone, index, context.cardsById);
        return scale !== undefined && scale % 2 === 0;
      });
    }
    case "level_between_pendulum_scales": {
      const definition = candidateDefinition(context, candidate);
      if (!state || definition?.cardType !== "monster" || definition.level === undefined) return false;
      const zone = state.players[perspectivePlayerId].spellTrapZone;
      const left = currentPendulumScale(zone, 0, context.cardsById);
      const right = currentPendulumScale(zone, 4, context.cardsById);
      if (left === undefined || right === undefined) return false;
      const level = currentLevel(candidate.card, definition.level);
      return Math.min(left, right) < level && level < Math.max(left, right);
    }
    case "face_up_card":
      return candidate.zone === "monster_zone"
        ? "position" in candidate.card && candidate.card.position !== "face_down_defense"
        : (candidate.zone === "spell_trap_zone" || candidate.zone === "field_zone") &&
          "presentation" in candidate.card && candidate.card.presentation === "face_up";
    case "banished_presentation":
      return candidate.zone === "banished" &&
        candidate.banishedPresentation === condition.presentation;
    case "trap_type": {
      const definition = candidateDefinition(context, candidate, true);
      return definition?.cardType === "trap" && definition.trapType === condition.trapType;
    }
    case "spell_type": {
      const definition = candidateDefinition(context, candidate);
      return definition?.cardType === "spell" ? spellTypeOf(definition) === condition.spellType :
        condition.spellType === "equip" && definition?.cardType === "monster" && isMonsterEquipment(candidate, state);
    }
    case "monster_attribute": {
      const definition = candidateDefinition(context, candidate);
      return definition?.cardType === "monster" && definition.attribute === condition.attribute;
    }
    case "counter_self_placement": {
      const definition = candidateDefinition(context, candidate);
      return !!definition && mentionsSelfPlacement(definition, condition.counterType);
    }
    case "monster_race": {
      const definition = candidateDefinition(context, candidate);
      if (definition?.cardType !== "monster") return false;
      const race = state?.status === "playing" && candidate.zone === "monster_zone" && isPublicTarget(candidate)
        ? faceUpMonsterRace(context, state, definition, candidate.card) : definition.race;
      return race === condition.race;
    }
    case "numeric": {
      const definition = candidateDefinition(context, candidate);
      if (definition?.cardType !== "monster") return false;
      if (condition.property === "rank" || condition.property === "link_rating") {
        const value = condition.property === "rank" ? definition.rank : definition.linkArrows?.length;
        return value !== undefined && compareNumeric(value, condition.operator, condition.value);
      }
      if (condition.property === "level")
        return definition.level !== undefined && compareNumeric(currentLevel(candidate.card, definition.level), condition.operator, condition.value);
      return comparePrintedStats(readPrintedMonsterStat(definition, condition.property), condition.operator,
        { status: "value", value: condition.value });
    }
    default:
      return assertNever(condition);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unsupported card filter condition: ${JSON.stringify(value)}`);
}
