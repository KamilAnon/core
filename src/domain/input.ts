import { monsterAttributeSchema } from "./monster-attribute.js";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { counterTypeSchema, counterAmountSchema } from "./card-counters.js";
import { sendToGraveCostInputSchema } from "./attack-trigger-contract.js";
import { cardObjectIdSchema, zoneVersionSchema } from "./card-object.js";
import { z } from "zod";

import { effectIdentitySchema, effectIdSchema, type EffectId, type EffectIdentity } from "./effect-id.js";
import {
  normalSummonProvenanceSchema,
  type NormalSummonProvenance,
} from "./normal-summon.js";

import type {
  CardInstanceId,
  PlayerId,
  SpecialSummonPosition,
  SummonPosition,
} from "./state.js";

/** A zone position validated against the active ruleset at runtime. */
export type ZoneIndex = number;

export interface SummonMonsterInput {
  readonly type: "summon_monster";
  readonly playerId: PlayerId;
  readonly cardInstanceId: CardInstanceId;
  readonly zoneIndex: ZoneIndex;
  readonly tributeIds: readonly CardInstanceId[];
  readonly position: SummonPosition;
  readonly summonProvenance?: NormalSummonProvenance | undefined;
}

export interface SpecialSummonMonsterInput {
  readonly type: "special_summon_monster";
  readonly paymentCardId?: CardInstanceId | undefined;
  readonly playerId: PlayerId;
  readonly cardInstanceId: CardInstanceId;
  readonly effectId: EffectId;
  readonly zoneIndex: ZoneIndex;
  readonly position: SpecialSummonPosition;
}

export interface AttackMonsterInput {
  readonly type: "attack_monster";
  readonly playerId: PlayerId;
  readonly attackerId: CardInstanceId;
  readonly targetId: CardInstanceId;
}

export interface AttackPlayerInput {
  readonly type: "attack_player";
  readonly playerId: PlayerId;
  readonly attackerId: CardInstanceId;
}

export interface ReselectAttackTargetInput {
  readonly type: "reselect_attack_target";
  readonly playerId: PlayerId;
  readonly target: { readonly type: "monster"; readonly zoneIndex: ZoneIndex } | { readonly type: "player" };
}

export interface DeclineAttackInput {
  readonly type: "decline_attack";
  readonly playerId: PlayerId;
}

export interface EnterDamageStepInput {
  readonly type: "enter_damage_step";
  readonly playerId: PlayerId;
}

export interface PassInput {
  readonly type: "pass";
  readonly playerId: PlayerId;
}

export interface ChainPassInput {
  readonly type: "chain_pass";
  readonly playerId: PlayerId;
  readonly sequenceId: string;
  readonly chainNumber: number;
}

export interface SelectTriggerEffectInput {
  readonly type: "select_trigger_effect";
  readonly playerId: PlayerId;
  readonly scopeId: string;
  readonly layer: "turn_player_mandatory" | "non_turn_player_mandatory" |
    "turn_player_optional" | "non_turn_player_optional" | "hidden_optional";
  readonly eligibilityId: string;
}

export interface EndTurnInput {
  readonly type: "end_turn";
  readonly playerId: PlayerId;
}

export interface AdjustHandInput {
  readonly type: "adjust_hand";
  readonly playerId: PlayerId;
  readonly cardInstanceIds: readonly CardInstanceId[];
}

export interface ChangePositionInput {
  readonly type: "change_position";
  readonly playerId: PlayerId;
  readonly monsterId: CardInstanceId;
}

export interface ActivateSpellInput {
  readonly type: "activate_spell";
  readonly declaredNameId?: number | undefined;
  readonly effectId?: EffectId | undefined;
  readonly playerId: PlayerId;
  readonly cardInstanceId: CardInstanceId;
  readonly zoneIndex: ZoneIndex;
  readonly sourceZone?: "hand" | "spell_trap_zone" | "field_zone" | undefined;
  readonly effectSelection: SpellActivationEffectSelection;
}

export interface ActivateSpellEffectInput {
  readonly type: "activate_spell_effect";
  readonly declaredNameId?: number | undefined;
  readonly playerId: PlayerId;
  readonly cardInstanceId: CardInstanceId;
  readonly effectId: EffectId;
  readonly effectSelection: SpellActivationEffectSelection;
}

export interface ActivateTrapInput {
  readonly type: "activate_trap";
  readonly playerId: PlayerId;
  readonly cardInstanceId: CardInstanceId;
  readonly effectId?: EffectId | undefined;
  readonly effectSelection: SpellActivationEffectSelection;
}

export interface ActivateTrapEffectInput {
  readonly type: "activate_trap_effect";
  readonly playerId: PlayerId;
  readonly cardInstanceId: CardInstanceId;
  readonly effectId: EffectId;
  readonly effectSelection: SpellActivationEffectSelection;
}

export interface SetSpellTrapInput {
  readonly type: "set_spell_trap";
  readonly playerId: PlayerId;
  readonly cardInstanceId: CardInstanceId;
  readonly zoneIndex: ZoneIndex;
}

export interface SetFieldSpellInput {
  readonly type: "set_field_spell";
  readonly playerId: PlayerId;
  readonly cardInstanceId: CardInstanceId;
}

export interface SpellActivationEffectSelection {
  readonly cost: readonly CostEffectAction[];
  readonly activation: readonly ActivationEffectAction[];
  readonly resolution: readonly [];
}

const replacementFields = {
  card: cardObjectIdSchema, effectId: effectIdSchema, index: z.number().int().nonnegative(),
};
const counterOffer = z.strictObject({ ...replacementFields, counterType: counterTypeSchema, before: counterAmountSchema });
const monsterOffer = z.strictObject({ ...replacementFields, substitute: cardObjectIdSchema });
const banishOffer = z.strictObject({ ...replacementFields, banish: cardObjectIdSchema });
const materialOffer = z.strictObject({ ...replacementFields, material: cardObjectIdSchema, protectedCard: cardObjectIdSchema.optional() });
export const counterReplacementOfferSchema = z.union([counterOffer, monsterOffer, materialOffer, banishOffer]);
export type ReplacementOffer = z.infer<typeof counterReplacementOfferSchema>;
export const counterReplacementAnswerSchema = z.union([
  counterOffer.extend({ replace: z.boolean() }), monsterOffer.extend({ replace: z.boolean() }),
  materialOffer.extend({ replace: z.boolean() }), banishOffer.extend({ replace: z.boolean() }),
]);
export type CounterReplacementAnswer = z.infer<typeof counterReplacementAnswerSchema>;

/** Continues one already committed spell activation; it never activates an effect itself. */
export interface ResolvePendingEffectInput {
  readonly type: "resolve_pending_effect";
  readonly playerId: PlayerId;
  readonly continuationId: string;
  readonly uniqueNameKeep?: import("./card-object.js").CardObjectId | undefined;
  readonly presenceKeep?: import("./card-object.js").CardObjectId | undefined;
  readonly handLimitLast?: import("./card-object.js").CardObjectId | undefined;
  readonly counterReplacement?: CounterReplacementAnswer | undefined;
  readonly resolution: readonly ResolutionEffectAction[];
}

export interface ActivateMonsterEffectInput {
  readonly type: "activate_monster_effect";
  readonly declaredNameId?: number | undefined;
  readonly declaredAttribute?: import("./monster-attribute.js").MonsterAttribute | undefined;
  readonly acquiredDefinitionId?: number | undefined;
  readonly effectIdentity?: EffectIdentity | undefined;
  readonly playerId: PlayerId;
  readonly monsterId: CardInstanceId;
  readonly effectId: EffectId;
  readonly effectSelection: MonsterEffectActivationSelection;
}

export interface MonsterEffectActivationSelection {
  readonly cost: readonly CostEffectAction[];
  readonly activation: readonly ActivationEffectAction[];
  readonly resolution: readonly [];
}

export interface EffectSelection {
  readonly cost: readonly CostEffectAction[];
  readonly activation: readonly ActivationEffectAction[];
  readonly resolution: readonly ResolutionEffectAction[];
}

export type ActivationEffectAction = {
  /** Targets are chosen when the effect is activated. */
  readonly type: "target";
  readonly target: {
    readonly type: "cards";
    readonly destinationZoneIndex?: number | undefined;
    readonly cardInstanceIds: readonly CardInstanceId[];
  };
};

export type CostEffectAction = CounterPayment | { readonly type: "send_to_grave" | "tribute" | "banish" | "reveal" | "return_to_owner_hand" | "return_to_owner_deck"; readonly costID: number; readonly cardInstanceIds: readonly CardInstanceId[] } | {
  readonly type: "discard";
  readonly costID: number;
  readonly cardInstanceIds: readonly CardInstanceId[];
};

export type ResolutionEffectAction =
  | {
      readonly type: "choose_number";
      readonly selectionID: number;
      readonly value: number;
    }
  | {
      readonly type: "choose_player";
      readonly selectionID: number;
      readonly playerId: PlayerId;
    }
  | {
      readonly type: "choose_zone";
      readonly zone: "monster_zone" | "spell_trap_zone";
      readonly zoneIndex: ZoneIndex;
    }
  | {
      readonly type: "choose_position";
      readonly position: SpecialSummonPosition;
    }
  | {
      readonly type: "choose_cards";
      readonly zoneVersions?: readonly number[] | undefined;
      /** Unselected inspected cards from the new top down. */
      readonly remainingDeckOrder?: readonly CardInstanceId[] | undefined;
      readonly selectionID: number;
      readonly cardInstanceIds: readonly CardInstanceId[];
    };

export type PlayerInput =
  | z.infer<typeof battleMaterialInputSchema>
  | ReselectAttackTargetInput
  | DeclineAttackInput
  | EnterDamageStepInput
  | ActivateSpellInput
  | ActivateSpellEffectInput
  | ActivateTrapInput
  | ActivateTrapEffectInput
  | SetSpellTrapInput
  | SetFieldSpellInput
  | ResolvePendingEffectInput
  | ActivateMonsterEffectInput
  | LinkSummonInput
  | ContactSummonInput
  | SynchroSummonInput
  | XyzSummonInput
  | PendulumSummonInput
  | SpecialSummonMonsterInput
  | SummonMonsterInput
  | AttackMonsterInput
  | AttackPlayerInput
  | z.infer<typeof returnDeckBatchSchema>
  | z.infer<typeof expireSpellSchema>
  | z.infer<typeof expireAcquisitionSchema>
  | z.infer<typeof returnBanishedInputSchema>
  | z.infer<typeof returnControlInputSchema>
  | z.infer<typeof endPhaseRecoveryInputSchema>
  | z.infer<typeof endPhaseDestructionInputSchema>
  | z.infer<typeof standbyMaintenanceInputSchema>
  | ChangePositionInput
  | EndTurnInput
  | AdjustHandInput
  | ChainPassInput
  | SelectTriggerEffectInput
  | PassInput;

export const playerIdSchema = z.union([z.literal(0), z.literal(1)]);
export const zoneIndexSchema = z.number().int().nonnegative();

const cardInstanceIdSchema = z.string().min(1);
const returnDeckBatchSchema = z.strictObject({
  type: z.literal("return_end_phase_batch"), playerId: playerIdSchema, monsters: z.array(cardObjectIdSchema).min(1).readonly(),
});
const expireSpellSchema = z.strictObject({
  type: z.literal("expire_spell"), playerId: playerIdSchema, cardInstanceId: cardInstanceIdSchema,
  zoneVersion: zoneVersionSchema,
});
const expireAcquisitionSchema = z.strictObject({
  type: z.literal("expire_monster_acquisition"), playerId: playerIdSchema, monsterId: cardInstanceIdSchema,
});

export const returnBanishedInputSchema = z.strictObject({
  type: z.literal("return_banished"), playerId: playerIdSchema,
  ownerId: playerIdSchema, banishedIndex: z.number().int().nonnegative(),
  zoneIndex: z.number().int().nonnegative(), turnNumber: z.number().int().positive(),
});
export const returnControlInputSchema = z.strictObject({
  type: z.literal("return_control"), playerId: playerIdSchema,
  // Omit the destination only when the return cannot place the monster.
  fromZoneIndex: zoneIndexSchema, zoneIndex: zoneIndexSchema.optional(), turnNumber: z.number().int().positive(),
});
const endPhaseRecoveryInputSchema = z.strictObject({
  type: z.literal("process_end_phase_recovery"), playerId: playerIdSchema,
  index: z.number().int().nonnegative(), turnNumber: z.number().int().positive(),
  amount: z.number().int().positive(), optional: z.boolean(),
});
const standbyMaintenanceInputSchema = z.strictObject({
  type: z.literal("process_standby_maintenance"),
  playerId: playerIdSchema,
  cardInstanceId: cardInstanceIdSchema,
  zoneVersion: z.int().nonnegative(),
  turnNumber: z.int().positive(),
});
const endPhaseDestructionInputSchema = z.strictObject({
  type: z.literal("process_end_phase_destruction"),
  playerId: playerIdSchema,
  monsterId: cardInstanceIdSchema,
  zoneVersion: zoneVersionSchema,
  turnNumber: z.number().int().positive(),
  originalTarget: z.literal(true).optional(),
  companions: z.array(cardObjectIdSchema).min(1).readonly().optional(),
  replacements: z.array(counterReplacementAnswerSchema).readonly(),
});

// Keep the four choices in player-visible order. continuationId binds the enclosing Link.
const materialSelection = <Id extends number>(id: Id) => z.strictObject({
  type: z.literal("choose_cards"),
  selectionID: z.literal(id),
  cardInstanceIds: z.array(cardInstanceIdSchema).min(1),
  zoneVersions: z.array(zoneVersionSchema).min(1),
}).refine(choice => choice.cardInstanceIds.length === choice.zoneVersions.length);

const materialInputs = [
  materialSelection(0).refine(choice => choice.cardInstanceIds.length === 1),
  materialSelection(1),
  z.strictObject({ type: z.literal("choose_zone"), zone: z.literal("monster_zone"), zoneIndex: zoneIndexSchema }),
  z.strictObject({ type: z.literal("choose_position"), position: z.enum(["attack", "face_up_defense"]) }),
] as const;
function distinctMaterials(monster: { cardInstanceIds: string[] }, materials: { cardInstanceIds: string[] }) {
  const ids = [...monster.cardInstanceIds, ...materials.cardInstanceIds];
  return new Set(ids).size === ids.length;
}
export const materialResolutionSchema = z.tuple(materialInputs)
  .refine(([monster, materials]) => distinctMaterials(monster, materials));

export const materialPrefixChoiceSchema = z.strictObject({
  type: z.literal("choose_cards"),
  selectionID: z.number().int().nonnegative(),
  cardInstanceIds: z.tuple([cardInstanceIdSchema]),
});
// Versioned choices form one indivisible material decision wherever it occurs.
export const resolutionAnswersSchema = z.array(z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("choose_number"),
    selectionID: z.number().int().nonnegative(),
    value: z.number().int().nonnegative(),
  }),
  z.strictObject({
    type: z.literal("choose_player"),
    selectionID: z.number().int().nonnegative(),
    playerId: playerIdSchema,
  }),
  z.strictObject({
    type: z.literal("choose_zone"),
    zone: z.enum(["monster_zone", "spell_trap_zone"]),
    zoneIndex: zoneIndexSchema,
  }),
  z.strictObject({
    type: z.literal("choose_position"),
    position: z.enum(["attack", "face_up_defense"]),
  }),
  z.strictObject({
    type: z.literal("choose_cards"),
    selectionID: z.number().int().nonnegative(),
    cardInstanceIds: z.array(cardInstanceIdSchema),
    zoneVersions: z.array(zoneVersionSchema).optional(),
    remainingDeckOrder: z.array(cardInstanceIdSchema).optional(),
  }),
])).superRefine((answers, context) => {
  for (let i = 0; i < answers.length; i++) {
    const answer = answers[i]!;
    if (answer.type !== "choose_cards" || !answer.zoneVersions) continue;
    if (!materialResolutionSchema.safeParse(answers.slice(i, i + materialInputs.length)).success)
      context.addIssue({ code: "custom", path: [i], message: "Invalid material decision" });
    i += materialInputs.length - 1;
  }
});
export const ritualResolutionSchema = materialResolutionSchema;

export function ritualResolutionForSlots(slots: number, materialLimit = slots) {
  return materialResolutionSchema.refine(([, materials, zone]) =>
    materials.cardInstanceIds.length <= materialLimit && zone.zoneIndex < slots);
}

export const counterPaymentSchema = z.strictObject({
  substitute: z.literal(true).optional(),
  depletionReplacementEffectId: effectIdSchema.optional(),
  type: z.literal("remove_counter"), costID: z.number().int().nonnegative(), counterType: counterTypeSchema,
  cardInstanceIds: z.array(cardInstanceIdSchema).min(1).readonly(),
  cards: z.array(z.strictObject({
    playerId: playerIdSchema, zone: z.enum(["monster_zone", "spell_trap_zone", "field_zone"]),
    zoneIndex: zoneIndexSchema, zoneVersion: zoneVersionSchema, amount: counterAmountSchema,
  })).min(1).readonly(),
}).refine(({ cards, cardInstanceIds }) => cards.length === cardInstanceIds.length &&
  new Set(cardInstanceIds).size === cards.length, "Counter payment requires one entry per distinct host")
  .refine(payment => payment.depletionReplacementEffectId === undefined || payment.substitute,
    "Depletion replacement requires a substitute payment");
export type CounterPayment = z.infer<typeof counterPaymentSchema>;

export const effectSelectionSchema: z.ZodType<EffectSelection> =
  z.strictObject({
    cost: z.array(z.union([counterPaymentSchema, z.strictObject({
      type: z.enum(["reveal", "return_to_owner_hand", "return_to_owner_deck"]), costID: z.number().int().nonnegative(),
      cardInstanceIds: z.array(cardInstanceIdSchema).length(1),
    }), z.strictObject({
      type: z.literal("banish"), costID: z.number().int().nonnegative(),
      cardInstanceIds: z.array(cardInstanceIdSchema).min(1).refine(ids => new Set(ids).size === ids.length),
    }), z.strictObject({
      type: z.literal("tribute"), costID: z.number().int().nonnegative(),
      cardInstanceIds: z.array(cardInstanceIdSchema).min(1).max(2).refine(ids => new Set(ids).size === ids.length),
    }), sendToGraveCostInputSchema, z.strictObject({
      type: z.literal("discard"),
      costID: z.number().int().nonnegative(),
      cardInstanceIds: z.array(cardInstanceIdSchema).min(1),
    })])),
    activation: z.array(z.strictObject({
        type: z.literal("target"),
        target: z.strictObject({
          type: z.literal("cards"),
          destinationZoneIndex: z.int().nonnegative().optional(),
          cardInstanceIds: z.array(cardInstanceIdSchema).min(1),
        }),
      })),
    resolution: z.array(z.discriminatedUnion("type", [
        z.strictObject({
          type: z.literal("choose_number"),
          selectionID: z.number().int().nonnegative(),
          value: z.number().int().nonnegative(),
        }),
        z.strictObject({
          type: z.literal("choose_player"),
          selectionID: z.number().int().nonnegative(),
          playerId: playerIdSchema,
        }),
        z.strictObject({
          type: z.literal("choose_zone"),
          zone: z.literal("monster_zone"),
          zoneIndex: zoneIndexSchema,
        }),
        z.strictObject({
          type: z.literal("choose_position"),
          position: z.enum(["attack", "face_up_defense"]),
        }),
        z.strictObject({
          type: z.literal("choose_cards"),
          selectionID: z.number().int().nonnegative(),
          cardInstanceIds: z.array(cardInstanceIdSchema),
        }),
      ])),
  });

const spellActivationEffectSelectionSchema = effectSelectionSchema
  .refine(
    ({ resolution }) => resolution.length === 0,
    { message: "Spell activation cannot include resolution selections", path: ["resolution"] },
  )
  .transform((selection): SpellActivationEffectSelection => ({
    cost: selection.cost,
    activation: selection.activation,
    resolution: [],
  }));

const monsterEffectActivationSelectionSchema = effectSelectionSchema
  .refine(
    ({ resolution }) => resolution.length === 0,
    { message: "Monster effect activation cannot include resolution selections", path: ["resolution"] },
  )
  .transform((selection): MonsterEffectActivationSelection => ({
    cost: selection.cost,
    activation: selection.activation,
    resolution: [],
  }));

export const synchroSummonInputSchema = z.strictObject({
  type: z.literal("synchro_summon"),
  playerId: playerIdSchema,
  target: cardObjectIdSchema,
  materials: z.array(cardObjectIdSchema).readonly(),
  zoneIndex: zoneIndexSchema,
  position: z.enum(["attack", "face_up_defense"]),
});
export type SynchroSummonInput = z.infer<typeof synchroSummonInputSchema>;
const pendulumSummonInputSchema = z.strictObject({
  type: z.literal("pendulum_summon"), playerId: playerIdSchema,
  additionalPendulum: z.literal(true).optional(),
  members: z.array(z.strictObject({ target: cardObjectIdSchema, zoneIndex: zoneIndexSchema,
    position: z.enum(["attack", "face_up_defense"]) })).min(1).max(6).readonly(),
});
export type PendulumSummonInput = z.infer<typeof pendulumSummonInputSchema>;
export const linkSummonInputSchema = synchroSummonInputSchema.extend({
  type: z.literal("link_summon"), materials: z.array(cardObjectIdSchema).min(1).readonly(), position: z.literal("attack"),
});
export const contactSummonInputSchema = synchroSummonInputSchema.extend({ type: z.literal("contact_summon") });
export type LinkSummonInput = z.infer<typeof linkSummonInputSchema>;
export type ContactSummonInput = z.infer<typeof contactSummonInputSchema>;
export const xyzSummonInputSchema = synchroSummonInputSchema.extend({ type: z.literal("xyz_summon") });
export type XyzSummonInput = z.infer<typeof xyzSummonInputSchema>;

const battleMaterialInputSchema = z.strictObject({
  type: z.literal("replace_battle_destruction"), playerId: playerIdSchema, host: cardObjectIdSchema,
  substitute: cardObjectIdSchema.optional(),
  declarationPoint: z.number().int().nonnegative(), materialIndex: z.number().int().nonnegative().nullable(),
});
export const playerInputSchema: z.ZodType<PlayerInput> = z.discriminatedUnion("type", [
  battleMaterialInputSchema,
  z.strictObject({ type: z.literal("reselect_attack_target"), playerId: playerIdSchema, target: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("monster"), zoneIndex: z.number().int().nonnegative() }),
    z.strictObject({ type: z.literal("player") }),
  ]) }),
  z.strictObject({ type: z.literal("decline_attack"), playerId: playerIdSchema }),
  z.strictObject({ type: z.literal("enter_damage_step"), playerId: playerIdSchema }),
  z.strictObject({
    type: z.literal("adjust_hand"),
    playerId: playerIdSchema,
    cardInstanceIds: z.array(cardInstanceIdSchema).min(1).superRefine((ids, context) => {
      if (new Set(ids).size !== ids.length) {
        context.addIssue({ code: "custom", message: "Hand adjustment cards must be unique" });
      }
    }).readonly(),
  }),
  z.strictObject({
    type: z.literal("select_trigger_effect"),
    playerId: playerIdSchema,
    scopeId: z.string().min(1),
    layer: z.enum([
      "turn_player_mandatory", "non_turn_player_mandatory",
      "turn_player_optional", "non_turn_player_optional", "hidden_optional",
    ]),
    eligibilityId: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal("activate_spell_effect"),
    declaredNameId: cardDefinitionIdSchema.optional(),
    playerId: playerIdSchema,
    cardInstanceId: cardInstanceIdSchema,
    effectId: effectIdSchema,
    effectSelection: spellActivationEffectSelectionSchema,
  }),
  z.strictObject({
    type: z.literal("chain_pass"),
    playerId: playerIdSchema,
    sequenceId: z.string().min(1),
    chainNumber: z.number().int().positive(),
  }),
  z.strictObject({
    type: z.literal("activate_spell"),
    declaredNameId: cardDefinitionIdSchema.optional(),
    effectId: effectIdSchema.optional(),
    playerId: playerIdSchema,
    cardInstanceId: cardInstanceIdSchema,
    zoneIndex: zoneIndexSchema,
    sourceZone: z.enum(["hand", "spell_trap_zone", "field_zone"]).optional(),
    effectSelection: spellActivationEffectSelectionSchema,
  }),
  z.strictObject({
    type: z.literal("activate_trap"),
    playerId: playerIdSchema,
    cardInstanceId: cardInstanceIdSchema,
    effectId: effectIdSchema.optional(),
    effectSelection: spellActivationEffectSelectionSchema,
  }),
  z.strictObject({
    type: z.literal("activate_trap_effect"),
    playerId: playerIdSchema,
    cardInstanceId: cardInstanceIdSchema,
    effectId: effectIdSchema,
    effectSelection: spellActivationEffectSelectionSchema,
  }),
  z.strictObject({
    type: z.literal("set_spell_trap"),
    playerId: playerIdSchema,
    cardInstanceId: cardInstanceIdSchema,
    zoneIndex: zoneIndexSchema,
  }),
  z.strictObject({
    type: z.literal("set_field_spell"),
    playerId: playerIdSchema,
    cardInstanceId: cardInstanceIdSchema,
  }),
  z.strictObject({
    type: z.literal("resolve_pending_effect"),
    playerId: playerIdSchema,
    continuationId: z.string().min(1),
    resolution: resolutionAnswersSchema,
    uniqueNameKeep: cardObjectIdSchema.optional(),
    presenceKeep: cardObjectIdSchema.optional(),
    handLimitLast: cardObjectIdSchema.optional(),
    counterReplacement: counterReplacementAnswerSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("activate_monster_effect"),
    declaredNameId: cardDefinitionIdSchema.optional(),
    declaredAttribute: monsterAttributeSchema.optional(),
    acquiredDefinitionId: cardDefinitionIdSchema.optional(),
    effectIdentity: effectIdentitySchema.optional(),
    playerId: playerIdSchema,
    monsterId: cardInstanceIdSchema,
    effectId: effectIdSchema,
    effectSelection: monsterEffectActivationSelectionSchema,
  }),
  linkSummonInputSchema,
  contactSummonInputSchema,
  synchroSummonInputSchema,
  xyzSummonInputSchema,
  pendulumSummonInputSchema,
  z.strictObject({
    type: z.literal("special_summon_monster"),
    paymentCardId: cardInstanceIdSchema.optional(),
    playerId: playerIdSchema,
    cardInstanceId: cardInstanceIdSchema,
    effectId: effectIdSchema,
    zoneIndex: zoneIndexSchema,
    position: z.enum(["attack", "face_up_defense"]),
  }),
  z.strictObject({
    type: z.literal("summon_monster"),
    playerId: playerIdSchema,
    cardInstanceId: cardInstanceIdSchema,
    zoneIndex: zoneIndexSchema,
    tributeIds: z.array(cardInstanceIdSchema).max(3),
    position: z.enum(["attack", "face_up_defense", "face_down_defense"]),
    summonProvenance: normalSummonProvenanceSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("attack_monster"),
    playerId: playerIdSchema,
    attackerId: cardInstanceIdSchema,
    targetId: cardInstanceIdSchema,
  }),
  z.strictObject({
    type: z.literal("attack_player"),
    playerId: playerIdSchema,
    attackerId: cardInstanceIdSchema,
  }),
  returnDeckBatchSchema,
  expireSpellSchema,
  expireAcquisitionSchema,
  returnBanishedInputSchema,
  returnControlInputSchema,
  endPhaseRecoveryInputSchema,
  standbyMaintenanceInputSchema,
  endPhaseDestructionInputSchema,
  z.strictObject({
    type: z.literal("change_position"),
    playerId: playerIdSchema,
    monsterId: cardInstanceIdSchema,
  }),
  z.strictObject({
    type: z.literal("end_turn"),
    playerId: playerIdSchema,
  }),
  z.strictObject({
    type: z.literal("pass"),
    playerId: playerIdSchema,
  }),
]);
