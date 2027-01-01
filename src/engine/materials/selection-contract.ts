import type { CardObjectId } from "../../domain/card-object.js";
import type { MaterialRecipe, MaterialUse, MaterialWhere } from "../../domain/material-recipe.js";
import type { MonsterAttribute } from "../../domain/monster-attribute.js";
import type { MonsterTrait, PrintedMonsterStat } from "../../domain/monster-properties.js";
import type { MonsterRace } from "../../domain/monster-race.js";

/** One occurrence in source order. The adapter owns the original slot, player and movement. */
export type MaterialCandidate = Readonly<{
  id: CardObjectId;
  definitionId: number;
  /** Omitted when the material retains its original name. */
  currentNameId?: number;
  attribute: MonsterAttribute;
  /** Omitted while the printed attribute is the only one. */
  currentAttributes?: readonly MonsterAttribute[];
  race: MonsterRace;
  monsterTraits: readonly MonsterTrait[];
  cardFields: readonly string[];
  level?: number;
  /** Static definition values, independent of battle modifiers. */
  atk: PrintedMonsterStat;
  def?: PrintedMonsterStat;
  /** Effective ATK when the source has a face-up field value. */
  currentAtk?: number;
  originalAtk?: number;
  zone?: MaterialWhere["zone"] | "spell_trap_zone";
  position?: "attack" | "face_up_defense" | "face_down_defense";
  /** Scoped by the adapter to this use of this instance. */
  use?: MaterialUse;
}>;

/** Picks constrain members, never their group assignments. */
export type MaterialQuery<T extends MaterialCandidate = MaterialCandidate> = Readonly<{
  recipe: MaterialRecipe;
  pool: readonly T[];
  picked: readonly CardObjectId[];
  namedTunerInField?: (definitionId: number, fieldId: string, declaredFieldId?: string) => boolean;
  target?: Pick<MaterialCandidate, "race" | "cardFields">;
  /** At least one of these exact occurrences must be used, e.g. to free a slot. */
  requireOneOf?: readonly CardObjectId[];
  /** Apply to complete sets before reporting feasibility or additional members. */
  accepts?: (members: readonly MaterialCandidate[]) => boolean;
}>;

export type MaterialResult = Readonly<{
  possible: boolean;
  canFinish: boolean;
  /** All unpicked members that can extend this selection, in pool order. */
  next: readonly CardObjectId[];
}>;

export type MaterialSolver = (query: MaterialQuery) => MaterialResult;
