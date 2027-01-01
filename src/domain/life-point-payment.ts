import { z } from "zod";

export const lifePointPaymentFields = {
  amount: z.number().int().nonnegative(),
  previousLifePoints: z.number().int().nonnegative(),
  newLifePoints: z.number().int().nonnegative(),
  paymentKind: z.enum(["half", "remaining"]).optional(),
};

export function validLifePointPayment(event: {
  amount: number; previousLifePoints: number; newLifePoints: number; paymentKind?: "half" | "remaining" | undefined;
}): boolean {
  return event.newLifePoints === event.previousLifePoints - event.amount &&
    (event.paymentKind === "half"
      ? event.previousLifePoints >= 1 && event.amount === Math.floor(event.previousLifePoints / 2)
      : event.amount > 0 && (event.paymentKind !== "remaining" || event.newLifePoints > 0));
}
