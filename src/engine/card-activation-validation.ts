import type { ChainReference } from "../domain/chain.js";
import type { CardNameCardActivationTurnUsage } from "../domain/card-activation-usage.js";
import type { DomainEvent, TimingPoint } from "../domain/timeline.js";
import { sameHistoryIdentity as same } from "./history-binding.js";
import type { RuleContext } from "./rules/context.js";

type Reserve = Extract<DomainEvent, { type: "card_name_card_activation_reserved" }>;
type Reservation = Pick<Reserve, "activation" | "card" | "turnNumber" | "playerId" | "maximumActivationsPerTurn">;
type Result = Extract<DomainEvent, { type: "chain_resolved" | "chain_activation_negated" }>;
const key = (ref: Pick<ChainReference, "sequenceId" | "chainNumber">) => `${ref.sequenceId}:${ref.chainNumber}`;

/** Check both directions, including results whose quota fact and ledger update are both absent. */
export function assertQuotaResponsibilities(context: Pick<RuleContext, "cardsById">, points: readonly TimingPoint[],
  initial: readonly CardNameCardActivationTurnUsage[] = []): void {
  const pending = new Map<string, Reservation>();
  for (const entry of initial) for (const reservation of entry.reservations)
    pending.set(key(reservation.activation), { ...entry, ...reservation });
  const due = new Map<string, Result>();
  for (const point of points) for (const group of point.eventGroups) {
    const original = group.events.find(e => e.type === "spell_activated" || e.type === "trap_activated");
    const definition = original && context.cardsById.get(original.card.definitionId);
    const limit = definition?.cardType !== "monster" && definition?.cardActivationLimit;
    const reserves = group.events.filter(e => e.type === "card_name_card_activation_reserved");
    if (reserves.length !== (limit ? 1 : 0)) throw new Error("Quota reservation must match the card activation declaration");
    if (limit && original) {
      const reserve = reserves[0]!;
      const member = group.events.find(e => e.type === "chain_added");
      const ref = reserve.activation;
      if (!member || key(ref) !== key(member) || pending.has(key(ref)) ||
          !same(ref.activationEvent, { timingPointId: point.timingPointId, eventGroupId: group.eventGroupId, eventId: original.eventId }) ||
          !same(original.card, reserve.card) || original.playerId !== reserve.playerId || !same(original.cause, reserve.cause) ||
          reserve.turnNumber !== original.activationContext.turnNumber || reserve.cardDefinitionId !== original.card.definitionId ||
          reserve.maximumActivationsPerTurn !== limit.maximumActivationsPerTurn)
        throw new Error("Quota reservation must bind its exact card activation and member");
    }
    for (const event of group.events) {
      if (event.type === "card_name_card_activation_reserved") pending.set(key(event.activation), event);
      if (event.type === "chain_resolved" || event.type === "chain_activation_negated") {
        const id = key(event.type === "chain_resolved" ? event : event.target);
        const reserve = pending.get(id);
        if (!reserve) continue;
        if (due.has(id) || (event.type === "chain_activation_negated" && !same(event.target, reserve.activation)))
          throw new Error("Quota reservation has conflicting results");
        due.set(id, event);
      }
      if (event.type !== "card_name_card_activation_consumed" && event.type !== "card_name_card_activation_released") continue;
      const id = key(event.activation);
      const reserve = pending.get(id);
      const result = due.get(id);
      if (!reserve || !result || !same(reserve.activation, event.activation) || !same(reserve.card, event.card) ||
          reserve.playerId !== event.playerId || reserve.turnNumber !== event.turnNumber || event.cardDefinitionId !== reserve.card.definitionId ||
          reserve.maximumActivationsPerTurn !== event.maximumActivationsPerTurn || !same(event.cause, result.cause) ||
          (result.type === "chain_resolved") !== (event.type === "card_name_card_activation_consumed"))
        throw new Error("Quota completion requires its exact reservation and earlier result");
      pending.delete(id);
      due.delete(id);
    }
  }
  if (due.size) throw new Error("Missing quota completion for a resolved or negated card activation");
}
