import { z } from "zod";

/** Kept separate until its producer and resolver are both available. */
export const opponentAttackDeclaredConditionSchema = z.strictObject({ type: z.literal("opponent_attack_declared") });
export const triggeringAttackerSourceSchema = z.strictObject({ type: z.literal("triggering_attacker") });
export const spellTrapSendToGraveCostSchema = z.strictObject({
  actionType: z.literal("send_to_grave"),
  card: z.strictObject({ type: z.literal("spell_trap_zone_selection"), costID: z.number().int().nonnegative(), count: z.literal(1),
    faceUpEquipOnly: z.literal(true).optional(), faceUpContinuousTrapOnly: z.literal(true).optional() })
    .or(z.strictObject({ type: z.literal("face_up_field_selection"), costID: z.number().int().nonnegative(),
      relativePlayer: z.literal("self"), count: z.literal(1), monsterOnly: z.literal(true).optional(),
      faceUpContinuousTrapOnly: z.literal(true).optional() })),
  destination: z.strictObject({ type: z.literal("owner_zone"), zone: z.literal("graveyard") }),
});
export const sendToGraveCostInputSchema = z.strictObject({
  type: z.literal("send_to_grave"), costID: z.number().int().nonnegative(), cardInstanceIds: z.array(z.string().min(1)).length(1),
});

export function allowsTriggeringAttacker(effect: {
  readonly activationType?: string | undefined;
  readonly activationLocation?: string | undefined;
  readonly optional?: boolean | undefined;
  readonly spellSpeed?: number | undefined;
  readonly triggerTiming?: string | undefined;
  readonly triggerCondition?: { readonly type: string } | undefined;
}): boolean {
  return effect.activationType === "trigger" && effect.activationLocation === "monster_zone" &&
    effect.optional === true && effect.spellSpeed === 1 && effect.triggerTiming === "when" &&
    effect.triggerCondition?.type === "opponent_attack_declared";
}

export function isDeclarationCardActivationEffect(effect: {
  readonly activationKind?: string | undefined;
  readonly activationEligibility?: { readonly type: string } | undefined;
}): boolean {
  return effect.activationKind === "card_activation" && effect.activationEligibility?.type === "event_response";
}

export function bindsAttackTarget(condition: { readonly type: string; readonly targetAtk?: string | undefined } | undefined) {
  return condition?.type === "self_attack_declared" && condition.targetAtk !== undefined;
}
