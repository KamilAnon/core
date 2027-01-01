import { emptyMainMonsterIndices, monsterAt, monsterSlots } from "../../domain/monster-zones.js";
import { compileRitualRecipe, materialCandidate } from "../materials/compile.js";
import { leveledMonster } from "../materials/level.js";
import { enumerate, exists, pickedMembers, validateExact } from "../materials/matching.js";
import type { MaterialCandidate } from "../materials/selection-contract.js";
import type { ResolutionAction } from "../../domain/card.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { ritualResolutionForSlots, type ritualResolutionSchema, type ResolutionEffectAction } from "../../domain/input.js";
import type { EventCause } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import { GameRuleError } from "../errors.js";
import { graveyardDestination } from "../graveyard.js";
import { cardEventReference, createEventGroup, type GroupedState, type PlayingStateCopy } from "../timeline.js";
import type { CardInState } from "../../domain/card-filter.js";
import type { CardInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import { canTribute } from "../rules/summon.js";
import type { RuleContext } from "../rules/context.js";
import { getSpecialSummonSourceEligibility } from "./special-summon.js";

type RitualAction = Extract<ResolutionAction, { actionType: "ritual_summon" }>;

interface Material extends MaterialCandidate {
  readonly zone: "monster_zone" | "hand" | "deck";
  readonly card: CardInstance;
  readonly zoneIndex: number;
  readonly level: number;
}

export interface RitualSolution {
  readonly target: CardInState;
  readonly tributes: readonly Material[];
  readonly resolution: ReturnType<typeof ritualResolutionSchema.parse>;
}

function ritualMaterials(context: RuleContext, state: PlayingGameState, playerId: PlayerId, action: RitualAction) {
  const { hand, deck } = state.players[playerId];
  const materials: Material[] = [];
  function add(card: CardInstance, zone: Material["zone"], zoneIndex: number) {
    const material = leveledMonster(context, card);
    if (material) materials.push({ ...materialCandidate(card, material, "ritual_summon"),
      card, zone, zoneIndex, level: material.level });
  }
  if (action.ritualMaterialSource === "deck") {
    // Remove from the end first to keep the selected deck indexes valid.
    for (let i = deck.length - 1; i >= 0; i--) add(deck[i]!, "deck", i);
    return materials;
  }
  monsterSlots(state.players[playerId]).forEach((card, i) => {
    if (card && canTribute(context.cardsById, state, playerId, card, "ritual_summon")) add(card, "monster_zone", i);
  });
  if (action.ritualMaterialSource === "hand_or_field") {
    // Descending removals preserve the original indexes of later hand tributes.
    for (let i = hand.length - 1; i >= 0; i--) add(hand[i]!, "hand", i);
  }
  return materials;
}

function* ritualTargets(state: PlayingGameState, playerId: PlayerId, action: RitualAction) {
  const zones = action.ritualMonsterSource === "hand_or_graveyard"
    ? ["hand", "graveyard"] as const : ["hand"] as const;
  for (const zone of zones) {
    for (const [zoneIndex, card] of state.players[playerId][zone].entries()) {
      yield { card, playerId, zoneIndex, zone };
    }
  }
}

function matchingRitualMonster(context: Pick<RuleContext, "cardsById">, card: CardInstance, action: RitualAction) {
  const monster = leveledMonster(context, card);
  const filter = action.ritualMonsterFilter;
  if (!monster || (filter?.cardIds && !filter.cardIds.includes(monster.id)) ||
      (filter?.attribute && filter.attribute !== monster.attribute) ||
      (filter?.race && filter.race !== monster.race) ||
      (filter?.trait && !monster.monsterTraits.includes(filter.trait))) return;
  return monster;
}

export function validateRecordedRitual(context: Pick<RuleContext, "cardsById">, action: RitualAction,
  target: CardInstance, tributes: readonly CardInstance[]) {
  const monster = matchingRitualMonster(context, target, action);
  if (!monster) return false;
  const pool = tributes.flatMap(card => {
    const definition = leveledMonster(context, card);
    return definition ? [materialCandidate(card, definition, "ritual_summon")] : [];
  });
  return validateExact({ recipe: compileRitualRecipe(action, monster.level), pool, picked: tributes.map(cardObjectIdOf) });
}

function* ritualQueries(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  action: RitualAction, materials = ritualMaterials(context, state, playerId, action), targetId?: CardObjectId) {
  const player = state.players[playerId];
  // An extra monster can be tributed but cannot create a main-zone landing.
  const requireOneOf = emptyMainMonsterIndices(player).length ? undefined :
    materials.filter(m => m.zone === "monster_zone" && emptyMainMonsterIndices(player, [m.id]).length).map(m => m.id);
  for (const target of ritualTargets(state, playerId, action)) {
    const { card } = target;
    if (context.hiddenPaymentCards?.has(card.instanceId)) continue;
    if (targetId && !isSameCardObject(targetId, card)) continue;
    const monster = matchingRitualMonster(context, card, action);
    if (!monster) continue;
    const eligibility = getSpecialSummonSourceEligibility(context, state, playerId, target, "ritual_summon", action);
    if (!eligibility.allowed) continue;
    const pool = materials.filter(item => item.id.instanceId !== card.instanceId);
    yield { target: eligibility.target, input: { recipe: compileRitualRecipe(action, monster.level),
      pool, picked: [], ...(requireOneOf && { requireOneOf }) } };
  }
}

export function hasRitualSolution(context: RuleContext, state: PlayingGameState,
  playerId: PlayerId, action: RitualAction): boolean {
  for (const { input } of ritualQueries(context, state, playerId, action)) {
    if (exists(input)) return true;
  }
  return false;
}

export function* ritualSolutions(context: RuleContext, state: PlayingGameState,
  playerId: PlayerId, action: RitualAction): Generator<RitualSolution> {
  const player = state.players[playerId];
  for (const { target, input } of ritualQueries(context, state, playerId, action)) {
    const { card } = target;
    for (const tributes of enumerate(input)) {
      for (const destination of emptyMainMonsterIndices(player, tributes.map(item => item.id))) {
        for (const position of ["attack", "face_up_defense"] as const) {
          yield { target, tributes, resolution: [
            { type: "choose_cards", selectionID: 0, cardInstanceIds: [card.instanceId], zoneVersions: [card.zoneVersion] },
            { type: "choose_cards", selectionID: 1, cardInstanceIds: tributes.map(item => item.card.instanceId),
              zoneVersions: tributes.map(item => item.card.zoneVersion) },
            { type: "choose_zone", zone: "monster_zone", zoneIndex: destination },
            { type: "choose_position", position },
          ] };
        }
      }
    }
  }
}

export function selectRitualSolution(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  action: RitualAction, selections: readonly ResolutionEffectAction[]): RitualSolution | undefined {
  if (!selections.length && !hasRitualSolution(context, state, playerId, action)) return undefined;
  const materials = ritualMaterials(context, state, playerId, action);
  const slots = context.ruleset.zones.monster.slots;
  const parsed = ritualResolutionForSlots(slots, materials.length).safeParse(selections);
  if (parsed.success) {
    const [monster, selection, destination] = parsed.data;
    const targetId = { instanceId: monster.cardInstanceIds[0]!, zoneVersion: monster.zoneVersions[0]! };
    const picked = selection.cardInstanceIds.map((instanceId, i) => ({ instanceId, zoneVersion: selection.zoneVersions[i]! }));
    for (const { target, input } of ritualQueries(context, state, playerId, action, materials, targetId)) {
      const query = { ...input, picked };
      const tributes = pickedMembers(query);
      if (!tributes || tributes.some((m, i) => !isSameCardObject(m.id, picked[i]!)) || !validateExact(query)) continue;
      if (emptyMainMonsterIndices(state.players[playerId], tributes.map(m => m.id)).includes(destination.zoneIndex))
        return { target, tributes, resolution: parsed.data };
    }
  }
  throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected one complete current Ritual Summon choice");
}

export function releaseRitualMaterials(context: Pick<RuleContext, "cardsById">, state: PlayingGameState,
  playerId: PlayerId, solution: RitualSolution, cause: EventCause): GroupedState<PlayingStateCopy> {
  const { target, tributes } = solution;
  const selected = [target, ...tributes].map(({ card, zone, zoneIndex }, i) => ({
    type: "card_selected" as const, cause, card: cardEventReference(card), selectionId: i === 0 ? 0 : 1,
    location: { playerId, zone, zoneIndex },
    disclosure: { type: "selecting_player_only" as const, selectingPlayerId: playerId },
  }));
  let players = state.players;
  const moves = tributes.map(({ card, zone, zoneIndex }) => {
    const moved = moveCardObject(players,
      { objectId: cardObjectIdOf(card), playerId, zone, zoneIndex },
      zone === "monster_zone" && monsterAt(players[playerId], zoneIndex)?.banishOnLeave
        ? { playerId: card.ownerId, zone: "banished", zoneIndex: players[card.ownerId].banishedCards.length,
            presentation: "face_up", banishReason: "effect_resolution" }
        : graveyardDestination(players, card, zone, context));
    players = moved.players;
    return cardMovedEvent({ movement: moved.movement, cause, method: zone === "deck" ? "move" : "tribute",
      movementCause: "effect_resolution", disclosure: { type: "public" } });
  });
  return { state: { ...state, players }, groups: [createEventGroup(selected), createEventGroup(moves)] };
}
