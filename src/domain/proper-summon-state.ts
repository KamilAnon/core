import { z } from "zod";

export const properSummonStateSchema = z.union([
  z.strictObject({ before: z.literal("xyz_summon"), after: z.null(), reason: z.literal("returned_to_deck") }),
  z.strictObject({ before: z.null(), after: z.literal("xyz_summon"), reason: z.literal("xyz_summon") }),
  z.strictObject({ before: z.literal("xyz_summon"), after: z.literal("xyz_summon"),
    reason: z.literal("carried_across_zone_change") }),
  z.strictObject({ before: z.literal("link_summon"), after: z.null(), reason: z.literal("returned_to_deck") }),
  z.strictObject({ before: z.null(), after: z.literal("link_summon"), reason: z.literal("link_summon") }),
  z.strictObject({ before: z.literal("link_summon"), after: z.literal("link_summon"),
    reason: z.literal("carried_across_zone_change") }),
  z.strictObject({ before: z.literal("contact_summon"), after: z.null(), reason: z.literal("returned_to_deck") }),
  z.strictObject({ before: z.null(), after: z.literal("contact_summon"), reason: z.literal("contact_summon") }),
  z.strictObject({ before: z.literal("contact_summon"), after: z.literal("contact_summon"),
    reason: z.literal("carried_across_zone_change") }),
  z.strictObject({ before: z.literal("synchro_summon"), after: z.null(), reason: z.literal("returned_to_deck") }),
  z.strictObject({ before: z.null(), after: z.literal("synchro_summon"), reason: z.literal("synchro_summon") }),
  z.strictObject({ before: z.literal("synchro_summon"), after: z.literal("synchro_summon"),
    reason: z.literal("carried_across_zone_change") }),
  z.strictObject({ before: z.literal("ritual_summon"), after: z.null(),
    reason: z.enum(["returned_to_deck", "returned_to_hand"]) }),
  z.strictObject({
    before: z.literal("ritual_summon").nullable(),
    after: z.literal("ritual_summon"),
    reason: z.literal("ritual_summon"),
  }),
  z.strictObject({
    before: z.literal("ritual_summon"),
    after: z.literal("ritual_summon"),
    reason: z.literal("carried_across_zone_change"),
  }),
  z.strictObject({ before: z.literal("fusion_summon"), after: z.null(),
    reason: z.literal("returned_to_deck") }),
  z.strictObject({
    before: z.literal("fusion_summon").nullable(),
    after: z.literal("fusion_summon"),
    reason: z.literal("fusion_summon"),
  }),
  z.strictObject({
    before: z.literal("fusion_summon"),
    after: z.literal("fusion_summon"),
    reason: z.literal("carried_across_zone_change"),
  }),
]);

export type ProperSummonState = z.infer<typeof properSummonStateSchema>;

export function validProperSummonDestination(event: {
  readonly properSummonState?: ProperSummonState | undefined;
  readonly fromObject?: { readonly zone: string; readonly presentation?: string | undefined };
  readonly cause?: object;
  readonly movementCause?: string;
  readonly toObject: { readonly zone: string; readonly presentation?: string | undefined };
  readonly method: string;
}): boolean {
  if (event.properSummonState?.reason === "link_summon" || event.properSummonState?.reason === "contact_summon" || event.properSummonState?.reason === "synchro_summon" || event.properSummonState?.reason === "xyz_summon")
    return event.cause !== undefined && "inputType" in event.cause && event.cause.inputType === event.properSummonState.reason &&
      event.movementCause === "summon_procedure" && event.fromObject?.zone === "extra_deck" &&
      event.fromObject.presentation === "face_down" && event.toObject.zone === "monster_zone" && event.method === "move";
  if ((event.properSummonState?.before === "link_summon" || event.properSummonState?.before === "contact_summon" || event.properSummonState?.before === "synchro_summon" || event.properSummonState?.before === "xyz_summon") && event.properSummonState.after === null)
    return event.toObject.zone === "extra_deck" && event.toObject.presentation === "face_down" && event.method === "move";
  if ((event.properSummonState?.before === "link_summon" || event.properSummonState?.before === "contact_summon" || event.properSummonState?.before === "synchro_summon" || event.properSummonState?.before === "xyz_summon") && event.toObject.zone === "extra_deck") return false;
  if (event.properSummonState?.reason === "ritual_summon" &&
      !(event.fromObject?.zone === "graveyard" ||
        (event.fromObject?.zone === "hand" && event.properSummonState.before === null))) return false;
  if (event.properSummonState?.reason === "returned_to_deck")
    return ["deck", "extra_deck"].includes(event.toObject.zone) && event.method === "move";
  if (event.properSummonState?.reason === "returned_to_hand")
    return event.toObject.zone === "hand" && event.method === "move";
  return (event.properSummonState?.reason !== "fusion_summon" &&
    event.properSummonState?.reason !== "ritual_summon") ||
    (event.toObject.zone === "monster_zone" && event.method === "move");
}
