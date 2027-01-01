import { mainMonsterSlotCount, monsterAt, monsterSlots } from "../../domain/monster-zones.js";
import { matchesMonsterFilter } from "../card-filter.js";
import { additionalSummonResources, ordinarySummonAvailable } from "./additional-summon.js";
import { activeContinuousEffects, entryProhibited, hasContinuousInfluence, monsterCountAllowance } from "./continuous-influence.js";
import { conflictsWithFaceUpName } from "./unique-face-up-name.js";
import { hasMonsterTrait } from "../../domain/card.js";
import { type BattlePosition, type CardInstance, type PlayingGameState } from "../../domain/state.js";
import type {
  NormalSummonForm,
  NormalSummonPositionPermission,
  NormalSummonProvenance,
  NormalSummonTributeOption,
} from "../../domain/normal-summon.js";
import type { RuleContext } from "./context.js";
import { hasDuelUsage } from "./effect-turn-usage.js";
import { matchesSummonMonsterDistribution, requiredTributes } from "./summon.js";

export interface NormalSummonTributeOptionCandidate {
  readonly forms: readonly NormalSummonForm[];
  readonly requiredTributes: 0 | 1 | 2 | 3;
  readonly provenance: NormalSummonTributeOption;
}

export interface NormalSummonPositionPermissionCandidate {
  readonly form: NormalSummonForm;
  readonly position: BattlePosition;
  readonly provenance: NormalSummonPositionPermission;
}

export interface NormalSummonOption {
  readonly requiredTributes: 0 | 1 | 2 | 3;
  readonly position: BattlePosition;
  readonly provenance: NormalSummonProvenance;
}

export function combineNormalSummonOptions(
  tributeOptions: readonly NormalSummonTributeOptionCandidate[],
  positionPermissions: readonly NormalSummonPositionPermissionCandidate[],
): readonly NormalSummonOption[] {
  return tributeOptions.flatMap((tributeOption) => tributeOption.forms.flatMap((form) =>
    positionPermissions.flatMap((permission): readonly NormalSummonOption[] =>
      permission.form !== form ? [] : [{
        requiredTributes: tributeOption.requiredTributes,
        position: permission.position,
        provenance: {
          resource: { type: "default" },
          form,
          tributeOption: tributeOption.provenance,
          positionPermission: permission.provenance,
        },
      }]
    )
  ));
}

function normalSummonProhibited(state: PlayingGameState, definitionId: number) {
  return state.players[state.immediateTribute?.playerId ?? state.activePlayerId].currentInfluences.some(({ operation }) =>
    operation.type === "prohibit_declared_name_normal_summon" && operation.declaredNameId === definitionId);
}

// A Gemini Summon stays on the field, so entry-only prohibitions do not apply.
export function geminiSummonOptions(context: RuleContext, state: PlayingGameState, zoneIndex: number): NormalSummonOption[] {
  if (state.immediateTribute) return [];
  const playerId = state.activePlayerId;
  const player = state.players[playerId];
  if (zoneIndex >= mainMonsterSlotCount(player)) return [];
  const card = monsterAt(player, zoneIndex);
  if (!card || card.geminiSummoned || card.position === "face_down_defense") return [];
  const definition = context.cardsById.get(card.definitionId);
  if (definition?.cardType !== "monster" || !definition.geminiSummon ||
      !hasMonsterTrait(definition, "gemini") || normalSummonProhibited(state, card.definitionId) ||
      !matchesMonsterFilter(context, playerId, { anyOf: [{ allOf: [
        { type: "monster_trait", trait: "normal", negated: false },
      ] }] }, { card, playerId, zoneIndex }, state)) return [];
  const resources = additionalSummonResources(context, state, card, zoneIndex).summon;
  if (ordinarySummonAvailable(context, state))
    resources.unshift({ type: "default" });
  return resources.map(resource => ({ position: card.position, requiredTributes: 0,
    provenance: { resource, form: "summon", tributeOption: { type: "standard" }, positionPermission: { type: "default" } } }));
}

export function getNormalSummonOptions(
  context: RuleContext,
  state: PlayingGameState,
  card: CardInstance,
): readonly NormalSummonOption[] {
  // This entry retains the legacy Link placeholder, unlike material eligibility.
  const definition = context.cardsById.get(card.definitionId);
  if (definition?.cardType !== "monster" || definition.level === undefined) return [];
  if (hasMonsterTrait(definition, "ritual") || hasMonsterTrait(definition, "special_summon_only")) return [];
  if (entryProhibited(context, state, card.definitionId) || normalSummonProhibited(state, card.definitionId)) return [];
  const immediate = state.immediateTribute;
  const playerId = immediate?.playerId ?? state.activePlayerId;
  if (immediate?.permission.race && definition.race !== immediate.permission.race) return [];
  const standardTributes = definition.requiredNormalTributes ?? requiredTributes(definition.level);
  const tributeOptions: NormalSummonTributeOptionCandidate[] = [{
    forms: ["summon", "set"],
    requiredTributes: standardTributes,
    provenance: { type: "standard" },
  }];
  for (const effect of immediate ? [] : definition.effects ?? []) {
    if (!("effectType" in effect) || effect.effectType !== "unclassified" ||
        effect.ruleAction.type !== "normal_summon_self_without_tribute" ||
        effect.ruleAction.condition && !matchesSummonMonsterDistribution(state, effect.ruleAction.condition)) continue;
    if (effect.duelLimit && hasDuelUsage(state, state.activePlayerId, definition.id, effect.duelLimit.usageGroupId)) continue;
    tributeOptions.push({
      forms: effect.ruleAction.summonForm ? [effect.ruleAction.summonForm] : ["summon", "set"], requiredTributes: 0,
      provenance: { type: "self_effect", effectId: effect.effectId },
    });
  }
  for (const { source, effect } of activeContinuousEffects(context, state, playerId)) {
    if (effect.influence.type !== "provide_normal_summon_tribute_option" ||
        effect.influence.monsterLevel !== definition.level) continue;
    tributeOptions.push({
      forms: [effect.influence.summonForm],
      requiredTributes: effect.influence.requiredTributes,
      provenance: {
        type: "continuous_effect",
        sourceObjectId: { instanceId: source.instanceId, zoneVersion: source.zoneVersion },
        sourceDefinitionId: source.definitionId,
        effectId: effect.effectId,
      },
    });
  }
  const options = combineNormalSummonOptions(tributeOptions, [
    { form: "summon", position: "attack", provenance: { type: "default" } },
    { form: "set", position: "face_down_defense", provenance: { type: "default" } },
  ]);
  // Only an arrival adds a monster of this race. Gemini Summons stay in place.
  const raceConflict = definition.race && monsterSlots(state.players[playerId]).some(other => {
    if (!other || other.position === "face_down_defense") return false;
    const existing = context.cardsById.get(other.definitionId);
    return existing?.cardType === "monster" && existing.race === definition.race;
  }) && ([0, 1] as const).some(id => hasContinuousInfluence(context, state, id,
    op => op.type === "prohibit_normal_summon_of_existing_race"));
  const faceUpRestricted = raceConflict || conflictsWithFaceUpName(context, state, card, playerId);
  // Hand summons bring in a new monster after tributes. In-place Gemini Summons bypass this check.
  const allowance = monsterCountAllowance(context, state, playerId);
  const permitted = options.filter(option =>
    (!faceUpRestricted || option.provenance.form === "set") &&
    1 - option.requiredTributes <= allowance);
  if (immediate) return permitted.filter(option => option.provenance.form === "summon" && option.requiredTributes > 0)
    .map(option => ({ ...option, provenance: { ...option.provenance, resource: { type: "after_effect" } } }));
  const ordinary = ordinarySummonAvailable(context, state);
  const additional = additionalSummonResources(context, state, card);
  if (!additional.summon.length) return ordinary ? permitted : [];
  return [
    ...(ordinary ? permitted : []),
    ...permitted.flatMap(option =>
      additional[option.provenance.form].map(resource => ({ ...option, provenance: { ...option.provenance, resource } }))),
  ];
}
