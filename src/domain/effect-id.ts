import { z } from "zod";

export const effectIdSchema = z.number().int().positive();

// A printed monster effect may have multiple separately executable members.
export const declaredCardTypeSchema = z.enum(["monster", "spell", "trap"]);
export const effectIdentitySchema = z.strictObject({
  printedEffectId: effectIdSchema,
  declaredCardType: declaredCardTypeSchema.optional(),
}).readonly();
export type EffectIdentity = z.infer<typeof effectIdentitySchema>;

export function publicEffectIdentity({ effectIdentity }: {
  readonly effectId?: EffectId | undefined;
  readonly effectIdentity?: EffectIdentity | undefined;
}): { effectIdentity?: EffectIdentity } {
  return effectIdentity ? { effectIdentity: { ...effectIdentity } } : {};
}

export const resolutionActionPathSchema = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]).readonly();

export type EffectId = z.infer<typeof effectIdSchema>;
