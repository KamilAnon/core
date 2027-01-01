import { z } from "zod";

declare const cardInstanceIdBrand: unique symbol;
declare const zoneVersionBrand: unique symbol;

/** Opaque entity identity that remains stable for one card throughout a game. */
export type CardInstanceId = string & {
  readonly [cardInstanceIdBrand]?: "CardInstanceId";
};

/** Non-negative version of one card's current occurrence in a zone. */
export type ZoneVersion = number & {
  readonly [zoneVersionBrand]?: "ZoneVersion";
};

export interface CardObjectId {
  readonly instanceId: CardInstanceId;
  readonly zoneVersion: ZoneVersion;
}

export const cardInstanceIdSchema: z.ZodType<CardInstanceId> = z.string().min(1);
export const zoneVersionSchema: z.ZodType<ZoneVersion> = z.number().int().nonnegative()
  .max(Number.MAX_SAFE_INTEGER);
export const cardObjectIdSchema: z.ZodType<CardObjectId> = z.strictObject({
  instanceId: cardInstanceIdSchema,
  zoneVersion: zoneVersionSchema,
});

export function cardObjectIdOf(card: CardObjectId): CardObjectId {
  return { instanceId: card.instanceId, zoneVersion: card.zoneVersion };
}

export function isSameCardObject(left: CardObjectId, right: CardObjectId): boolean {
  return left.instanceId === right.instanceId && left.zoneVersion === right.zoneVersion;
}

export function nextZoneVersion(current: ZoneVersion): ZoneVersion {
  const parsed = zoneVersionSchema.parse(current);
  if (parsed === Number.MAX_SAFE_INTEGER) {
    throw new RangeError("Card zone version cannot exceed Number.MAX_SAFE_INTEGER");
  }
  return zoneVersionSchema.parse(parsed + 1);
}
