import type { MonsterAttribute } from "../../domain/monster-attribute.js";
import { activeMonsterSources, currentMonsterAttributes } from "../rules/continuous-influence.js";
import type { StatZonePlayer } from "../../domain/stat-zone-count.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import type { CardInstance, MonsterInstance, PlayingGameState, SpecialSummonPosition } from "../../domain/state.js";
import type { RuleContext } from "../rules/context.js";
import { compileSynchroRecipe, fieldMaterialAtk, materialPlayers, materialCandidate, fieldAtkRequirements, thawMaterialAtk, type FrozenMaterialAtk } from "./compile.js";
import { fieldLandings, fieldTargets, type ExactSelection, type ExtraTarget, type Field, type FieldMaterial } from "./field.js";
import { monsterZoneDefinition } from "../../domain/monster-properties.js";
import { currentLevel, hasLevel, leveledMonster } from "./level.js";
import { enumerate, pickedMembers, querySolutions, validateExact } from "./matching.js";

type Opponent = StatZonePlayer;
type Catalog = Pick<RuleContext, "cardsById">;
type SynchroContext = Catalog & { readonly state?: PlayingGameState };
type SynchroField = Field & StatZonePlayer;

export interface SynchroMaterial extends FieldMaterial {
  readonly tuner: boolean;
  readonly currentAttributes?: readonly MonsterAttribute[];
  readonly currentAtk?: number;
  readonly originalAtk?: number;
}

export type SynchroTarget = ExtraTarget;

export interface SynchroSolution {
  readonly target: SynchroTarget;
  readonly readsAtk: ReturnType<typeof fieldAtkRequirements>;
  readonly materials: readonly SynchroMaterial[];
  readonly landings: readonly { readonly zoneIndex: number; readonly position: SpecialSummonPosition }[];
}

function targetRecipe(context: Catalog, card: CardInstance) {
  const definition = leveledMonster(context, card);
  if (!definition?.synchroMaterials) return;
  return { recipe: compileSynchroRecipe(definition.synchroMaterials, definition.level),
    namedTunerInField(definitionId: number, fieldId: string, declaredFieldId?: string) {
      const named = context.cardsById.get(definitionId);
      if (!named) return declaredFieldId === fieldId;
      return named.cardType === "monster" && named.monsterTraits.includes("tuner") &&
        !!named.cardFields?.includes(fieldId);
    },
    target: { race: definition.race, cardFields: definition.cardFields ?? [] } };
}

function member(context: SynchroContext, card: CardInstance, position: SpecialSummonPosition,
  live?: { monster: MonsterInstance; players: ReturnType<typeof materialPlayers> }) {
  // Both live candidates and frozen materials describe the object before it left the Monster Zone.
  const definition = monsterZoneDefinition(context.cardsById.get(card.definitionId));
  if (definition?.cardType !== "monster" || !hasLevel(definition) || definition.monsterTraits.includes("pendulum")) return;
  if (live && context.state && definition.effects?.some(e =>
      "influence" in e && e.influence.type === "prohibit_self_synchro_material")) {
    for (const { source } of activeMonsterSources(context, context.state, live.players.controller))
      if (isSameCardObject(source, card)) return;
  }
  const attributes = live && context.state &&
    currentMonsterAttributes(context, context.state, live.players.controller, card, definition);
  return { ...materialCandidate(card, definition, "synchro_summon", true), position,
    ...(attributes && (attributes.length > 1 || attributes[0] !== definition.attribute) && { currentAttributes: attributes }),
    ...(live && fieldMaterialAtk(context, definition, live.monster, live.players)),
    level: currentLevel(card, definition.level), tuner: definition.monsterTraits.includes("tuner") };
}

/** A move proves face-up presentation only. The transaction checks the original battle position. */
export function validateSynchroMaterials(context: Catalog, target: CardInstance,
  materials: readonly (FrozenMaterialAtk & {
    card: CardInstance; position: SpecialSummonPosition; levelGain?: number | undefined; level: number; tuner: boolean;
    materialAttributes?: readonly MonsterAttribute[] | undefined;
  })[]) {
  const profile = targetRecipe(context, target);
  if (!profile) return false;
  const pool = [];
  const readsAtk = fieldAtkRequirements(profile.recipe);
  for (const material of materials) {
    const { card, position, level, tuner } = material;
    const stats = thawMaterialAtk(material, readsAtk, true);
    if (!stats) return false;
    if (position !== "attack" && position !== "face_up_defense") return false;
    const facts = member(context, card, position);
    if (!facts || facts.level + (material.levelGain ?? 0) !== level || facts.tuner !== tuner) return false;
    pool.push({ ...facts, level, ...stats,
      ...(material.materialAttributes && { currentAttributes: material.materialAttributes }) });
  }
  return validateExact({ ...profile, pool, picked: pool.map(m => m.id) });
}

function candidates(context: SynchroContext, player: SynchroField, opponent: Opponent) {
  const players = materialPlayers(player, opponent);
  return monsterSlots(player).flatMap((card, zoneIndex) => {
    if (!card || card.position === "face_down_defense") return [];
    const facts = member(context, card, card.position, { monster: card, players });
    return facts ? [{ ...facts, card, zoneIndex, playerId: player.id }] : [];
  });
}

/** The caller checks source permission, independent of which materials leave the field. */
export function synchroSolutions(context: SynchroContext, player: SynchroField, opponent: Opponent,
  permits: (target: SynchroTarget) => boolean, exact?: ExactSelection): SynchroSolution[] {
  const pool = candidates(context, player, opponent);
  const solutions: SynchroSolution[] = [];
  for (const target of fieldTargets(player, exact)) {
    const profile = targetRecipe(context, target.card);
    if (!profile || !permits(target)) continue;
    const input = { ...profile, pool, picked: exact?.materials ?? [] };
    const readsAtk = fieldAtkRequirements(profile.recipe);
    const selected = exact && pickedMembers(input);
    if (exact && (!selected || !validateExact(input))) continue;
    for (const materials of selected ? [selected] : enumerate(input)) {
      const landings = fieldLandings(player, opponent, materials);
      if (landings.length) solutions.push({ target, materials, landings, readsAtk });
    }
  }
  return solutions;
}

/** Filter complete solutions, so no pick can lead into a dead end. */
export function querySynchroSelection(solutions: readonly SynchroSolution[], target: CardObjectId,
  picked: readonly CardObjectId[]) {
  const result = querySolutions(solutions.filter(s => isSameCardObject(target, s.target.card)),
    picked, s => s.materials, m => m.zoneIndex);
  return { ...result, landings: result.complete?.landings ?? [] };
}
