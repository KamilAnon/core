import { fieldBaseStat } from "../../domain/monster-properties.js";
import { fusionMaterialGroups, type FusionMaterialRequirement, type FusionRecipe,
  type MonsterCardDefinition, type ResolutionAction, type SynchroRecipe, type XyzRecipe } from "../../domain/card.js";
import { cardObjectIdOf, type CardObjectId } from "../../domain/card-object.js";
import type { MaterialGroup, MaterialRecipe, MaterialWhere } from "../../domain/material-recipe.js";
import type { StatZonePlayer, StatZonePlayers } from "../../domain/stat-zone-count.js";
import { liveMonsterStatInputs, currentMonsterAtk, originalMonsterStat } from "../../domain/monster-stat.js";
import type { RuleContext } from "../rules/context.js";
import type { MonsterInstance, PlayerState } from "../../domain/state.js";
import { hasLevel } from "./level.js";
import type { MaterialCandidate } from "./selection-contract.js";

function fusionCondition(filter?: FusionMaterialRequirement): MaterialWhere {
  if (!filter) return {};
  if ("attribute" in filter) return { attributes: [filter.attribute] };
  if ("monsterTrait" in filter) return filter.monsterTrait === "tuner"
    ? { tuner: "required" } : { traitsAll: [filter.monsterTrait] };
  return filter;
}

/** Only validated card declarations enter the compilers. */
export function compileFusionRecipe(recipe: FusionRecipe): MaterialRecipe {
  if ("alternatives" in recipe) return recipe;
  const groups = fusionMaterialGroups(recipe).map(({ count, filter, same, different }) => ({
    min: count, max: count, where: fusionCondition(filter), ...(same && { same }), ...(different && { different }),
  }));
  return { alternatives: [{ groups }] };
}

/** A Synchro that happens to fill an unrestricted seat does not qualify the branch. */
export function eligibleFusionRecipe(definition: MonsterCardDefinition,
  action: Extract<ResolutionAction, { actionType: "fusion_summon_with_materials" }>): FusionRecipe | undefined {
  if (definition.extraDeckSpecialSummonRestriction === "send_field_fusion_materials") return;
  if (action.fusionMonsterFieldId && !definition.cardFields?.includes(action.fusionMonsterFieldId)) return;
  if (action.fusionMonsterRaces && !action.fusionMonsterRaces.includes(definition.race)) return;
  if (action.fusionMonsterAttributes && !action.fusionMonsterAttributes.includes(definition.attribute)) return;
  const recipe = definition.fusionMaterials;
  if (!recipe || !action.requiresSynchroMaterial) return recipe;
  // Only grouped recipes can explicitly require a Synchro.
  if (!("alternatives" in recipe)) return;
  const alternatives = recipe.alternatives.filter(branch =>
    branch.groups.some(group => group.where.traitsAll?.includes("synchro")));
  return alternatives.length ? { alternatives } : undefined;
}

// A mandatory name in a single tuner slot identifies the slot itself.
// Keep every other condition on the actual material.
function compileSynchroGroup(group: MaterialGroup): MaterialGroup {
  const { where, includes } = group;
  if (group.min !== 1 || group.max !== 1 || where.tuner !== "required" ||
      includes?.min !== 1 || includes.where.definitionId === undefined) return group;
  const { definitionId, namedTunerFieldId, ...filters } = includes.where;
  return { ...group, where: { ...where, definitionId, namedTunerFieldId: namedTunerFieldId ?? where.namedTunerFieldId },
    includes: { ...includes, where: filters } };
}

export function compileSynchroRecipe(recipe: SynchroRecipe, exactLevelSum: number): MaterialRecipe {
  if ("alternatives" in recipe) return {
    alternatives: recipe.alternatives.map(branch => ({ ...branch, groups: branch.groups.map(compileSynchroGroup) })),
    exactLevelSum,
  };
  return { alternatives: [{ groups: [
    { min: recipe.tuner.count, max: recipe.tuner.count, where: { tuner: "required" } },
    { min: recipe.others.min, where: { tuner: "forbidden" } },
  ] }], exactLevelSum };
}

export function compileXyzRecipe({ count, level, attribute, race }: XyzRecipe): MaterialRecipe {
  const where: MaterialWhere = { level, ...(attribute && { attributes: [attribute] }), ...(race && { race }) };
  return { alternatives: [{ groups: [{ min: count, max: count, where }] }] };
}

export function compileRitualRecipe(action: Extract<ResolutionAction, { actionType: "ritual_summon" }>,
  level: number): MaterialRecipe {
  const filter = action.ritualMaterialFilter;
  const where: MaterialWhere = {
    ...(filter?.attribute && { attributes: [filter.attribute] }),
    ...(filter?.race && { race: filter.race }),
    ...(filter?.trait && { traitsAll: [filter.trait] }),
  };
  return {
    alternatives: [{ groups: [{ min: 1, where }] }],
    ...(action.levelRequirement === "exact" ? { exactLevelSum: level } : { irredundantLevelThreshold: level }),
  };
}

/** Freeze just the field inputs the recipe can inspect, including group quotas. */
export function fieldAtkRequirements(recipe: MaterialRecipe) {
  const reads = (key: "atkMax" | "originalAtk") => recipe.alternatives.some(branch => branch.groups.some(group =>
    (group.where.zone === undefined || group.where.zone === "monster_zone") && (group.where[key] !== undefined || group.includes?.where[key] !== undefined)));
  return { current: reads("atkMax"), original: reads("originalAtk") };
}

type Requirements = ReturnType<typeof fieldAtkRequirements>;
export type FrozenMaterialAtk = { materialAtk?: number | undefined; materialOriginalAtk?: number | undefined };

export function materialPlayers(player: StatZonePlayer & Pick<PlayerState, "id">,
  opponent: StatZonePlayer) {
  const players: StatZonePlayers = player.id === 0 ? [player, opponent] : [opponent, player];
  return { players, controller: player.id };
}

export function fieldMaterialAtk(context: Pick<RuleContext, "cardsById">, definition: MonsterCardDefinition, monster: MonsterInstance,
  { players, controller }: ReturnType<typeof materialPlayers>, reads: Requirements = { current: true, original: true }) {
  if (monster.position === "face_down_defense" || !reads.current && !reads.original) return {};
  const equipment = liveMonsterStatInputs(context.cardsById, monster, players, controller);
  return {
    ...(reads.current && { currentAtk: currentMonsterAtk(definition, monster.statModifiers, equipment) }),
    ...(reads.original && { originalAtk: originalMonsterStat(definition, "atk", monster.statModifiers, equipment) }),
  };
}

export function thawMaterialAtk(member: FrozenMaterialAtk, reads: Requirements, faceUp: boolean) {
  const { materialAtk, materialOriginalAtk } = member;
  if ((materialAtk !== undefined) !== (faceUp && reads.current) ||
      (materialOriginalAtk !== undefined) !== (faceUp && reads.original)) return undefined;
  return {
    ...(materialAtk !== undefined && { currentAtk: materialAtk }),
    ...(materialOriginalAtk !== undefined && { originalAtk: materialOriginalAtk }),
  };
}

/** Callers supply position separately from the current slot or frozen event, never from the hand. */
export function materialCandidate(id: CardObjectId,
  definition: MonsterCardDefinition,
  method: "fusion_summon" | "synchro_summon" | "ritual_summon" | "xyz_summon", faceUp = false): MaterialCandidate {
  const { attribute, race, monsterTraits, atk, def, cardFields = [], synchroMaterialUse } = definition;
  return {
    id: cardObjectIdOf(id), definitionId: definition.id, attribute, race, monsterTraits, cardFields, atk: faceUp ? fieldBaseStat(atk) : atk,
    ...(hasLevel(definition) && { level: definition.level }),
    ...(def !== undefined && { def: faceUp ? fieldBaseStat(def) : def }),
    ...(method === "synchro_summon" && synchroMaterialUse && { use: synchroMaterialUse }),
  };
}
