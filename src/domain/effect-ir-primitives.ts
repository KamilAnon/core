import { counterTypeSchema } from "./card-counters.js";
import { triggeringBattleOpponentSourceSchema } from "./battle-damage-trigger-contract.js";
import { triggeringAttackerSourceSchema } from "./attack-trigger-contract.js";
import { z } from "zod";
import { cardFilterTemplateSchema, type CardZone, type RelativePlayer } from "./card-filter.js";

export const effectResolutionResultIdSchema = z.string().regex(/^[a-z][a-z0-9_-]*$/);
export const effectResolutionDependencySchema = z.strictObject({
  type: z.literal("action_succeeded"),
  resultID: effectResolutionResultIdSchema,
});

export const dieFaceSchema = z.int().min(1).max(6);
export const dieResultSchema = z.strictObject({
  type: z.literal("die_result"),
  resultID: effectResolutionResultIdSchema,
  faces: z.array(dieFaceSchema).min(1).readonly(),
});

export const discardedDifferentNameSchema = z.strictObject({
  type: z.literal("discarded_different_name"),
  resultID: effectResolutionResultIdSchema,
});

export const equippedMonsterSourceSchema = z.strictObject({ type: z.literal("equipped_monster") });
export const respondedEffectSourceSchema = z.strictObject({ type: z.literal("responded_effect_source") });

export const negatedActivationSourceSchema = z.strictObject({
  type: z.literal("negated_activation_source"), resultID: effectResolutionResultIdSchema,
});

const effectCardReferenceBranches = [
  z.strictObject({ type: z.literal("effect_source") }),
  z.strictObject({ type: z.literal("target"), targetID: z.number().int().nonnegative() }),
  z.strictObject({ type: z.literal("selection"), selectionID: z.number().int().nonnegative() }),
] as const;
export const effectCardReferenceSchema = z.discriminatedUnion("type", [...effectCardReferenceBranches, triggeringAttackerSourceSchema, triggeringBattleOpponentSourceSchema]);

const relativePlayers = ["self", "opponent"] as const satisfies readonly RelativePlayer[];
export const effectPlayerReferenceSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("relative_player"), relativePlayer: z.enum(relativePlayers) }),
  z.strictObject({ type: z.literal("player_selection"), selectionID: z.number().int().nonnegative() }),
]);

export const allFaceUpMonstersSchema = z.strictObject({ type: z.literal("all_face_up_monsters") });
export const otherOwnFieldCardsSchema = z.strictObject({ type: z.literal("other_own_field_cards") });
export const opponentFieldSurplusSchema = z.strictObject({
  type: z.literal("opponent_field_surplus"), selectionID: z.number().int().nonnegative(),
});
export const ownDeckSurplusSchema = z.strictObject({ type: z.literal("own_deck_surplus") });

/** Shared values; each executable action narrows this union to its supported branches. */
export const triggeringDestroyedMonsterSourceSchema = z.strictObject({ type: z.literal("triggering_destroyed_monster"), position: z.literal("as_destroyed") });
export const triggeringSummonsSourceSchema = z.strictObject({ type: z.literal("triggering_summons") });
/** Optional all-or-none revival of the Synchro monsters used for the sent target's current summon. */
export const synchroMaterialGroupSourceSchema = z.strictObject({
  type: z.literal("synchro_material_group"), selectionID: z.number().int().nonnegative(),
});
export const effectCardSourceSchema = z.discriminatedUnion("type", [
  ...effectCardReferenceBranches,
  z.strictObject({
    type: z.literal("deck_top"),
    player: effectPlayerReferenceSchema,
    count: z.union([z.number().int().positive(), z.strictObject({ type: z.literal("synchro_non_tuner_count") }),
      z.strictObject({ type: z.literal("source_counter_count"), counterType: counterTypeSchema })]),
  }),
  z.strictObject({ type: z.literal("matching"), filter: cardFilterTemplateSchema }),
  triggeringAttackerSourceSchema,
  triggeringBattleOpponentSourceSchema,
  triggeringSummonsSourceSchema,
  negatedActivationSourceSchema,
  respondedEffectSourceSchema,
  equippedMonsterSourceSchema,
  ownDeckSurplusSchema,
  synchroMaterialGroupSourceSchema,
  triggeringDestroyedMonsterSourceSchema,
  otherOwnFieldCardsSchema,
  opponentFieldSurplusSchema,
  allFaceUpMonstersSchema,
]);

const ownerZones = ["hand", "graveyard", "banished"] as const satisfies readonly CardZone[];
const playerZones = ["hand", "monster_zone"] as const satisfies readonly CardZone[];
export const effectCardDestinationSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("owner_zone"), zone: z.enum(ownerZones) }),
  z.strictObject({
    type: z.literal("player_zone"), relativePlayer: z.enum(relativePlayers), zone: z.enum(playerZones),
  }),
]);

export type EffectResolutionResultId = z.infer<typeof effectResolutionResultIdSchema>;
export type EffectResolutionDependency = z.infer<typeof effectResolutionDependencySchema>;
export type EffectCardReference = z.infer<typeof effectCardReferenceSchema>;
export type EffectPlayerReference = z.infer<typeof effectPlayerReferenceSchema>;
export type EffectCardSource = z.infer<typeof effectCardSourceSchema>;
export type EffectCardDestination = z.infer<typeof effectCardDestinationSchema>;
