import { z } from "zod";
export const timingEventReferenceSchema = z.strictObject({
  timingPointId: z.number().int().nonnegative(),
  eventGroupId: z.number().int().nonnegative(),
  eventId: z.number().int().nonnegative(),
});


export type TimingEventReference = z.infer<typeof timingEventReferenceSchema>;
