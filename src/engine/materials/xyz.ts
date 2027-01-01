import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { monsterSlots, type OpposingField } from "../../domain/monster-zones.js";
import type { MonsterRace } from "../../domain/monster-race.js";
import { faceUpMonsterRace } from "../rules/continuous-influence.js";
import type { CardInstance, PlayingGameState, SpecialSummonPosition } from "../../domain/state.js";
import type { RuleContext } from "../rules/context.js";
import { compileXyzRecipe, materialCandidate } from "./compile.js";
import { fieldLandings, fieldTargets, type ExactSelection, type ExtraTarget, type Field, type FieldMaterial } from "./field.js";
import { monsterZoneDefinition } from "../../domain/monster-properties.js";
import { currentLevel, hasLevel } from "./level.js";
import { enumerate, pickedMembers, querySolutions, validateExact } from "./matching.js";

type Catalog = Pick<RuleContext, "cardsById">;
export type XyzTarget = ExtraTarget;
export type XyzMaterial = FieldMaterial & { readonly changedRace?: MonsterRace };
export interface XyzSolution {
  readonly target: XyzTarget;
  readonly materials: readonly XyzMaterial[];
  readonly landings: readonly { readonly zoneIndex: number; readonly position: SpecialSummonPosition }[];
}

function targetRecipe(context: Catalog, card: CardInstance) {
  const definition = context.cardsById.get(card.definitionId);
  if (card.properlySummonedBy || definition?.cardType !== "monster" || !definition.xyzMaterials) return;
  return compileXyzRecipe(definition.xyzMaterials);
}

/** Read the material's Monster Zone form at overlay, including when replaying that choice. */
export function xyzMaterialDefinition(context: Catalog, card: CardInstance) {
  const definition = monsterZoneDefinition(context.cardsById.get(card.definitionId));
  if (definition?.cardType === "monster" && hasLevel(definition) &&
      !definition.token && !definition.monsterTraits.includes("pendulum")) return definition;
}

// Fixed Xyz recipes never read field stats or Synchro-only restrictions.
function member(context: Catalog, card: CardInstance, position: SpecialSummonPosition, state?: PlayingGameState) {
  const definition = xyzMaterialDefinition(context, card);
  if (!definition) return;
  const race = state ? faceUpMonsterRace(context, state, definition, card) : definition.race;
  return { ...materialCandidate(card, definition, "xyz_summon"), level: currentLevel(card, definition.level), position,
    race, ...(race !== definition.race && { changedRace: race }) };
}

/** Rebuild only from the frozen old occurrences. Placement and event order belong to the procedure. */
export function validateXyzMaterials(context: Catalog, target: CardInstance,
  materials: readonly { card: CardInstance; position: SpecialSummonPosition; level: number;
    levelGain?: number | undefined; changedRace?: MonsterRace | undefined }[]) {
  const recipe = targetRecipe(context, target);
  if (!recipe) return false;
  const pool = [];
  for (const { card, position, level, levelGain = 0, changedRace } of materials) {
    if (card.instanceId === target.instanceId || position !== "attack" && position !== "face_up_defense") return false;
    const facts = member(context, card, position);
    if (!facts || facts.level + levelGain !== level) return false;
    pool.push({ ...facts, level, race: changedRace ?? facts.race });
  }
  return validateExact({ recipe, pool, picked: pool.map(m => m.id) });
}

/** The caller checks source permissions before any landing is required. */
export function xyzSolutions(context: Catalog, player: Field, opponent: OpposingField,
  permits: (target: XyzTarget) => boolean, exact?: ExactSelection, state?: PlayingGameState): XyzSolution[] {
  const pool = monsterSlots(player).flatMap((card, zoneIndex) => {
    if (!card || card.position === "face_down_defense") return [];
    const facts = member(context, card, card.position, state);
    return facts ? [{ ...facts, card, zoneIndex, playerId: player.id }] : [];
  });
  const solutions: XyzSolution[] = [];
  for (const target of fieldTargets(player, exact)) {
    const recipe = targetRecipe(context, target.card);
    if (!recipe || !permits(target)) continue;
    const input = { recipe, pool, picked: exact?.materials ?? [] };
    const selected = exact && pickedMembers(input);
    if (exact && (!selected || !validateExact(input))) continue;
    for (const materials of selected ? [selected] : enumerate(input)) {
      const landings = fieldLandings(player, opponent, materials);
      if (landings.length) solutions.push({ target, materials, landings });
    }
  }
  return solutions;
}

export function queryXyzSelection(solutions: readonly XyzSolution[], target: CardObjectId,
  picked: readonly CardObjectId[]) {
  const result = querySolutions(solutions.filter(s => isSameCardObject(target, s.target.card)),
    picked, s => s.materials, m => m.zoneIndex);
  return { ...result, landings: result.complete?.landings ?? [] };
}
