import { monsterZoneDefinition } from "../../domain/monster-properties.js";
import { equippedMonster } from "../../domain/equip.js";
import { getOpponentPlayerId } from "../../domain/state.js";
import type { StatZonePlayer } from "../../domain/stat-zone-count.js";
import { extraDeckSummonIndices, monsterSlots } from "../../domain/monster-zones.js";
import { fusionMaterialZones, type ResolutionAction, type FusionRecipe, type MonsterCardDefinition } from "../../domain/card.js";
import { cardObjectIdOf, type CardObjectId } from "../../domain/card-object.js";
import type { CardInstance, MonsterInstance, PlayerId, PlayingGameState, PlayerState } from "../../domain/state.js";
import type { MonsterAttribute } from "../../domain/monster-attribute.js";
import { currentMonsterAttributes, currentMonsterName, entryProhibited, graveyardBanishProhibited } from "../rules/continuous-influence.js";
import { GameRuleError } from "../errors.js";
import { redirectsFaceUpSelfToDeckTop } from "../graveyard.js";
import type { RuleContext } from "../rules/context.js";
import { compileFusionRecipe, fieldMaterialAtk, materialPlayers, materialCandidate, fieldAtkRequirements, thawMaterialAtk, type FrozenMaterialAtk } from "./compile.js";
import { exists, pickedMembers, query, validateExact } from "./matching.js";

export type FusionAction = Extract<ResolutionAction, { actionType: "fusion_summon_with_materials" }>;
export type FusionMaterialSource = FusionAction["materialSource"];

type Opponent = StatZonePlayer;
type Catalog = Pick<RuleContext, "cardsById">;
export type FusionBlocker = (monster: MonsterInstance, controller: PlayerId) => boolean;
type FusionContext = Catalog & {
  readonly state?: PlayingGameState;
  readonly fieldForbidden?: FusionBlocker | undefined;
  readonly offFieldForbidden?: (definitionId: number) => boolean;
};

// A monster still on the field predates the declaration. An off-field copy
// (even one that just left play) must pass the active original-name ban.
export function liveFusionQuery(context: Catalog, state: PlayingGameState, playerId: PlayerId,
  requirements: FusionRecipe, action: FusionAction, fieldForbidden?: FusionBlocker) {
  const source = action.materialSource;
  const blocked = source === "field_or_graveyard" && action.materialDestination === "banished" &&
    graveyardBanishProhibited(context, state, playerId);
  const rules: FusionContext = { cardsById: context.cardsById, state, fieldForbidden,
    offFieldForbidden: id => blocked || entryProhibited(context, state, id) };
  return [rules, requirements, state.players[playerId], state.players[getOpponentPlayerId(playerId)], source] as const;
}

type MaterialPlayer = StatZonePlayer & Pick<PlayerState, "id" | "deck">;

function monsters<T extends CardInstance>(context: FusionContext, cards: readonly (T | null)[],
  stats?: (definition: MonsterCardDefinition, card: T) => ReturnType<typeof fieldMaterialAtk>,
  faceUp?: (card: T, index: number) => boolean, controller?: PlayerId) {
  return cards.flatMap((card, zoneIndex) => {
    if (!card) return [];
    const printed = context.cardsById.get(card.definitionId);
    const visible = faceUp?.(card, zoneIndex);
    const definition = visible ? monsterZoneDefinition(printed) : printed;
    if (!definition) throw new Error("Missing Fusion material definition");
    if (definition.cardType !== "monster" || definition.cannotBeFusionMaterial) return [];
    const name = visible && context.state && controller !== undefined
      ? currentMonsterName(context, context.state, controller, card) : card.currentNameId ?? definition.id;
    const attributes = visible && context.state && controller !== undefined
      ? currentMonsterAttributes(context, context.state, controller, card, definition) : undefined;
    return [{ ...materialCandidate(card, definition, "fusion_summon", visible),
      ...(attributes && (attributes.length > 1 || attributes[0] !== definition.attribute) && { currentAttributes: attributes }),
      ...(name !== definition.id && { currentNameId: name }), ...stats?.(definition, card), card, zoneIndex }];
  });
}

// Keep the fixed solver for legacy arrays. Even exact-size object branches
// use compressed capacities so freeing a slot never forces one graph per card.
function strategy(recipe: FusionRecipe) {
  return Array.isArray(recipe) ? "auto" : "capacity";
}

function currentQuery(context: FusionContext, requirements: FusionRecipe,
  player: MaterialPlayer, opponent: Opponent, source: FusionMaterialSource, picked: readonly CardObjectId[]) {
  const playerId = player.id;
  const recipe = compileFusionRecipe(requirements);
  const zones: readonly FusionSlot["zone"][] = fusionMaterialZones[source];
  const offField = zones.flatMap(zone => {
    if (zone === "monster_zone") return [];
    const cards = zone === "banished"
      ? player.banishedCards.map(entry => entry.presentation === "face_up" && entry.card.ownerId === playerId ? entry.card : null)
      : player[zone];
    const candidates = monsters(context, cards)
      .filter(c => !context.offFieldForbidden?.(c.card.definitionId))
      .map(c => ({ ...c, playerId, zone } as const));
    // Choice order must not disclose the deck order.
    return zone === "deck" ? candidates.sort((a, b) => a.card.instanceId < b.card.instanceId ? -1 : 1) : candidates;
  });
  const reads = fieldAtkRequirements(recipe);
  const players = materialPlayers(player, opponent);
  const field = zones.includes("monster_zone")
    ? monsters(context, monsterSlots(player).map(card => card && context.fieldForbidden?.(card, playerId) ? null : card),
      (definition, card) => fieldMaterialAtk(context, definition, card, players, reads),
      card => card.position !== "face_down_defense", playerId).map(c => ({
      ...c, playerId, zone: "monster_zone" as const, position: c.card.position,
    })) : [];
  const controller = getOpponentPlayerId(playerId);
  const opposing = source === "both_fields" ? monsters(context,
    monsterSlots(opponent).map(card => card && (card.position === "face_down_defense" || context.fieldForbidden?.(card, controller)) ? null : card),
    (definition, card) => fieldMaterialAtk(context, definition, card, { ...players, controller }, reads), () => true, controller)
    .map(c => ({ ...c, playerId: controller, zone: "monster_zone" as const, position: c.card.position })) : [];
  // Only a material on our field frees a legal slot for a face-down Extra Deck target.
  const full = !extraDeckSummonIndices(player, opponent, "face_down").length;
  return { recipe, pool: [...offField, ...field, ...opposing], picked,
    ...(full && { requireOneOf: field.map(m => m.id) }) };
}

export type FusionSlot = { playerId: number; zone: (typeof fusionMaterialZones)[FusionMaterialSource][number]; zoneIndex: number };

type MoveSlot = Omit<FusionSlot, "zone"> & { zone: FusionSlot["zone"] | "spell_trap_zone" };
/** Remove Deck cards before field redirects can shift their indices. */
export function fusionMoveOrder(a: MoveSlot, b: MoveSlot) {
  if (a.zone !== b.zone) {
    if (a.zone === "deck" || b.zone === "deck") return a.zone === "deck" ? -1 : 1;
    return a.zone === "monster_zone" ? -1 : 1;
  }
  if (a.playerId !== b.playerId) return a.playerId - b.playerId;
  return a.zone === "monster_zone" || a.zone === "spell_trap_zone"
    ? a.zoneIndex - b.zoneIndex : b.zoneIndex - a.zoneIndex;
}

function selectedMaterials(input: ReturnType<typeof currentQuery>) {
  const selected = pickedMembers(input);
  if (!selected) throw invalidSelection();
  return selected.sort(fusionMoveOrder);
}

function landings(player: MaterialPlayer, opponent: Opponent, selected: ReturnType<typeof selectedMaterials>) {
  const released = selected.filter(c => c.zone === "monster_zone").map(m => m.id);
  return extraDeckSummonIndices(player, opponent, "face_down", released).flatMap(zoneIndex =>
    [{ zoneIndex, position: "attack" as const }, { zoneIndex, position: "face_up_defense" as const }]);
}

export function hasFusionSelection(context: FusionContext, requirements: FusionRecipe,
  player: MaterialPlayer, opponent: Opponent, source: FusionMaterialSource) {
  return exists(currentQuery(context, requirements, player, opponent, source, []), strategy(requirements));
}

export function queryFusionSelection(context: FusionContext, requirements: FusionRecipe,
  player: MaterialPlayer, opponent: Opponent, source: FusionMaterialSource, picked: readonly CardObjectId[]) {
  const input = currentQuery(context, requirements, player, opponent, source, picked);
  const selected = selectedMaterials(input);
  const result = query(input, strategy(requirements));
  return { ...result, selected, landings: result.canFinish ? landings(player, opponent, selected) : [] };
}

export function exactFusionSelection(context: FusionContext, requirements: FusionRecipe,
  player: MaterialPlayer, opponent: Opponent, source: FusionMaterialSource, picked: readonly CardObjectId[]) {
  const input = currentQuery(context, requirements, player, opponent, source, picked);
  const selected = selectedMaterials(input);
  if (!validateExact(input, strategy(requirements))) return;
  return { selected, landings: landings(player, opponent, selected) };
}

/** A recorded choice has no current board. Source, order and movement are proved by its events. */
export function validateFusionMaterials(context: Catalog, requirements: FusionRecipe,
  selected: readonly (FrozenMaterialAtk & { materialAttributes?: readonly MonsterAttribute[] | undefined;
    materialNameId?: number | undefined; card: CardInstance; zone: FusionSlot["zone"]; faceUp?: boolean })[]) {
  const cards = selected.map(m => m.card);
  const recipe = compileFusionRecipe(requirements);
  const readsAtk = fieldAtkRequirements(recipe);
  const pool = [];
  for (const c of monsters(context, cards, undefined, (_, i) =>
    selected[i]!.zone === "monster_zone" && selected[i]!.faceUp === true)) {
    const choice = selected[c.zoneIndex]!;
    const stats = thawMaterialAtk(choice, readsAtk, choice.zone === "monster_zone" && choice.faceUp === true);
    if (!stats) return false;
    const name = choice.materialNameId;
    // An occurrence may already have a temporary name independent of field effects.
    if (name === c.definitionId) return false;
    const attributes = choice.materialAttributes;
    if (attributes && (choice.zone !== "monster_zone" || !choice.faceUp)) return false;
    pool.push({ ...c, zone: choice.zone, ...(attributes && { currentAttributes: attributes }),
      ...(name !== undefined && { currentNameId: name }), ...stats });
  }
  return validateExact({ recipe, pool,
    picked: cards.map(cardObjectIdOf) }, strategy(requirements));
}

export function invalidSelection() {
  return new GameRuleError("INVALID_EFFECT_SELECTION", "Invalid Fusion material selection");
}

/** A field procedure pays by reaching the Graveyard, before any response. */
export function fieldFusionPaymentQuery(context: FusionContext, requirements: FusionRecipe,
  player: MaterialPlayer, opponent: Opponent, exact?: readonly CardObjectId[]) {
  const input = currentQuery(context, requirements, player, opponent, "both_fields", exact ?? []);
  const field = input.pool.filter(m => m.zone === "monster_zone").filter(m => {
    const definition = context.cardsById.get(m.card.definitionId);
    return !m.card.token && !m.card.banishOnLeave &&
      definition?.cardType === "monster" && !definition.monsterTraits.includes("pendulum") &&
      (m.position === "face_down_defense" || !redirectsFaceUpSelfToDeckTop(definition));
  });
  const state = context.state;
  const equipment = state?.equipRelations?.length ? Object.values(state.players).flatMap(controller =>
    monsters(context, controller.spellTrapZone).flatMap(m => {
      const definition = context.cardsById.get(m.card.definitionId);
      if (m.card.presentation === "face_down" || !equippedMonster(state, m.card) ||
          definition?.cardType !== "monster" || definition.monsterTraits.includes("pendulum")) return [];
      return [{ ...m, playerId: controller.id, zone: "spell_trap_zone" as const }];
    })) : [];
  return { ...input, pool: [...field, ...equipment] };
}
