import type { DomainEventDraft } from "./timeline.js";

type Axis = "atk" | "def";
type Reading = { readonly specified?: number; readonly actual: number };
export type StatAmounts = Readonly<Partial<Record<Axis, Reading>>>;

/** Use the first successful host of the producing action, keeping both axes separate. */
export function freezeStatAmounts(events: readonly DomainEventDraft[]): StatAmounts | undefined {
  let amounts: Partial<Record<Axis, Reading>> | undefined;
  for (const event of events) {
    if (event.type !== "monster_stat_applied") continue;
    const { axis, amount } = event.modifier;
    amounts ??= {};
    amounts[axis] ??= { specified: Math.abs(amount), actual: Math.abs(event.after - event.before) };
  }
  return amounts;
}

export function readStatAmount(amounts: StatAmounts | undefined, ref: { axis: Axis; quantity: keyof Reading }) {
  const amount = amounts?.[ref.axis]?.[ref.quantity];
  if (amount === undefined) throw new Error("Missing frozen stat result");
  return amount;
}
