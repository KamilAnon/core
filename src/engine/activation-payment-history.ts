import { meetsTargetDistribution } from "./effects/target.js";
import { isMandatorySetDestruction, resolutionActionsOf, type ActivatedMonsterEffect, type CostAction, type SpellEffect, type SpellTrapIndependentEffect, type TrapIndependentEffect } from "../domain/card.js";
import { isCounterReplacement } from "../domain/card-counters.js";
import { inCounterScope } from "./effects/counter-distribution.js";
import { isFixedTrapBanishTarget, isMandatoryMovementTarget, isMandatoryGraveyardRecovery } from "./effects/target.js";
import { isSameCardObject } from "../domain/card-object.js";
import type { PendingEffectResolution } from "../domain/pending-effect.js";
import type { DomainEvent, GameTimeline, TimingPoint } from "../domain/timeline.js";
import { assertContinuationHistoryIdentity, sameHistoryIdentity as same, type ActivationEvent } from "./history-binding.js";
import { redirectsFaceUpSelfToDeckTop } from "./graveyard.js";
import type { RuleContext } from "./rules/context.js";

type Definitions = Pick<RuleContext, "cardsById">;
type Move = Extract<DomainEvent, { readonly type: "card_moved" }>;
type PaymentEffect = SpellEffect | ActivatedMonsterEffect | SpellTrapIndependentEffect | TrapIndependentEffect;

type MovementCost = Exclude<CostAction, { actionType: "pay_life_points" | "reveal" | "remove_counter" }>;

function movesCard(cost: CostAction): cost is MovementCost {
  return cost.actionType !== "pay_life_points" && cost.actionType !== "reveal" && cost.actionType !== "remove_counter";
}

function needsProcedureCheck(effect: PaymentEffect) {
  return effect.cost.some(c => movesCard(c) || c.actionType === "remove_counter" ||
    c.actionType === "reveal" && c.card.type === "hand_selection") ||
    effect.activation.some(a => isFixedTrapBanishTarget(effect, a.selection.target)) ||
    resolutionActionsOf(effect).some(action =>
    (action.actionType === "destroy" || action.actionType === "return_to_owner_hand" ||
     action.actionType === "return_to_owner_graveyard" || action.actionType === "return_to_owner_deck") &&
    action.source.type === "target");
}

export function assertPaidContinuation(context: Definitions, effect: PaymentEffect, pending: PendingEffectResolution, timeline: GameTimeline) {
  if (pending.completionStrategy !== "resolve_equip_spell" && !needsProcedureCheck(effect)) return;
  const activation = assertContinuationHistoryIdentity(pending, timeline);
  const point = timeline.timingPoints.find(p => p.timingPointId === pending.activationEvent.timingPointId);
  if (!point || point.closedBy !== "effect_activated") throw new Error("Missing payment history");
  assertActivationPayments(context, point, activation, effect, { pending });
}

export function assertActivationPayments(context: Definitions, point: TimingPoint, activation: ActivationEvent,
  effect: PaymentEffect | undefined, history: { pending: PendingEffectResolution } |
    { events: readonly DomainEvent[]; member: Extract<DomainEvent, { type: "chain_added" }>; equipActivation: boolean }) {
  const equipActivation = "pending" in history
    ? history.pending.completionStrategy === "resolve_equip_spell" : history.equipActivation;
  const hasCounterCost = effect?.cost.some(c => c.actionType === "remove_counter");
  if (!hasCounterCost && point.eventGroups.some(g => g.events.some(e => e.type === "counters_removed")))
    throw new Error("Unexpected counter payment");
  if (!effect || !equipActivation && !needsProcedureCheck(effect)) {
    if (point.eventGroups.some(g => g.events.some(e => e.type === "card_moved" && e.movementCause === "effect_cost")))
      throw new Error("Unexpected movement cost without declaration");
    return;
  }
  // A completed local history can supply just the activation and Chain facts.
  // Live continuations and points containing any procedure details stay strict.
  if (!hasCounterCost && "events" in history && point.eventGroups.every(group => group.events.every(event =>
      event === activation || event.type === "chain_started" || event.type === "chain_added"))) {
    const { events, member } = history;
    if (events.some(e => e.type === "chain_resolved" && e.sequenceId === member.sequenceId &&
          e.chainNumber === member.chainNumber) &&
        events.some(e => e.type === "chain_ended" && e.sequenceId === member.sequenceId)) return;
  }
  assertMovementPayments(context, point, activation, effect, "pending" in history ? history.pending : undefined);
}

function paymentZone(cost: MovementCost, activation: ActivationEvent) {
  switch (cost.card.type) {
    case "hand_or_field_selection": return "hand_or_field";
    case "controlled_monster_selection":
    case "face_up_field_selection": return "field";
    case "graveyard_selection": return "graveyard";
    case "hand_selection": return "hand";
    case "xyz_material_selection": return "xyz_material";
    case "monster_zone_selection":
    case "equipped_monster": return "monster_zone";
    case "spell_trap_zone_selection": return "spell_trap_zone";
    case "deck_selection":
    case "deck_top": return "deck";
    case "effect_source": return activation.sourceZone;
  }
}

function assertPayment(context: Definitions, move: Move, cost: MovementCost, activation: ActivationEvent, sourceIndex: number) {
  const { fromObject: from, toObject: to, card } = move;
  const method = cost.actionType === "tribute" || cost.actionType === "discard" ? cost.actionType : "move";
  const zone = paymentZone(cost, activation);
  const validSource = zone === "hand_or_field"
    ? ["hand", "monster_zone", "spell_trap_zone", "field_zone"].includes(from.zone)
    : zone === "field" ? from.zone === "monster_zone" ||
    cost.card.type === "face_up_field_selection" && !cost.card.monsterOnly &&
      (from.zone === "spell_trap_zone" || from.zone === "field_zone") : from.zone === zone;
  if (zone === "hand_or_field" && card.instanceId === activation.card.instanceId)
    throw new Error("Hand or field payment excludes the source");
  if (move.method !== method || !validSource ||
      from.playerId !== activation.playerId || to.playerId !== card.ownerId ||
      from.objectId.instanceId !== card.instanceId || to.objectId.instanceId !== card.instanceId ||
      to.objectId.zoneVersion !== from.objectId.zoneVersion + 1 ||
      cost.card.type === "deck_top" && from.zoneIndex !== 0 ||
      (cost.actionType === "return_to_owner_deck" ? to.zone !== "deck" || to.zoneIndex !== 0
        : cost.actionType === "return_to_owner_hand" ? to.zone !== "hand"
        : cost.actionType === "banish" ? to.zone !== "banished" || to.presentation !== cost.presentation
        : to.zone === "banished" && cost.actionType === "discard" ? cost.requiresGraveyard || to.presentation !== "face_up"
        : to.zone === "banished" ? cost.actionType !== "tribute" || from.zone !== "monster_zone" || to.presentation !== "face_up"
        : to.zone === "disappeared" ? cost.actionType !== "tribute" || from.zone !== "monster_zone"
        : cost.actionType === "tribute" && from.zone === "monster_zone" && from.presentation !== "face_down" &&
          redirectsFaceUpSelfToDeckTop(context.cardsById.get(card.definitionId)) ? to.zone !== "deck" || to.zoneIndex !== 0
        : to.zone !== "graveyard"))
    throw new Error("Movement cost must match its declared payment and order");
  if ((cost.card.type === "effect_source" || card.instanceId === activation.card.instanceId) &&
      (!isSameCardObject(from.objectId, activation.card) || card.definitionId !== activation.card.definitionId ||
        card.ownerId !== activation.card.ownerId || from.zone !== activation.sourceZone || from.zoneIndex !== sourceIndex))
    throw new Error("Movement cost requires the exact effect source");
  if (cost.card.type === "graveyard_selection" && cost.card.excludeSource && !cost.card.withSource && isSameCardObject(from.objectId, activation.card))
    throw new Error("Graveyard payment excludes the source");
  if (cost.card.type === "monster_zone_selection" &&
      (cost.card.faceUpDefinitionId !== undefined && cost.card.faceUpDefinitionId !== card.definitionId ||
        cost.card.excludeSource && isSameCardObject(from.objectId, activation.card) ||
        cost.card.excludeSourceDefinition && card.definitionId === activation.card.definitionId))
    throw new Error("Tribute must identify its declared monster");
}

/** Check the ordered movement costs, then the declared target groups. Rule cleanup
 * (such as releasing materials with their host) is not another payment. */
export function assertMovementPayments(context: Definitions, point: TimingPoint, activation: ActivationEvent,
  effect: PaymentEffect, pending?: PendingEffectResolution) {
  const activationIndex = point.eventGroups.findIndex(group => group.events.includes(activation));
  const steps = point.eventGroups.flatMap((group, index) => {
    const events = group.events.filter(e => e.type === "target_selected" ||
      e.type === "cards_revealed" || e.type === "life_points_paid" || e.type === "counters_removed" && !isCounterReplacement(e) ||
      e.type === "card_moved" && e.movementCause === "effect_cost");
    if (!events.length) return [];
    if (index >= activationIndex || events.some(event => !same(event.cause, activation.cause)))
      throw new Error("Cost and target events must precede their own activation");
    return [events];
  });
  let next = 0;
  const paidCards = [];
  const paid = new Map<string, { move: Move; zoneIndex: number }>();
  let sourceIndex = activation.zoneIndex;
  for (const cost of effect.cost) {
    if (cost.actionType === "remove_counter") {
      const group = steps[next++];
      if (cost.card.type !== "effect_source") {
        const { scope } = cost.card;
        if (!group?.length || !group.every(e => e.type === "counters_removed") ||
            !group.every(e => !e.substitute && e.counterType === cost.counterType && inCounterScope(scope, activation.playerId, e.playerId)) ||
            new Set(group.map(e => e.card.instanceId)).size !== group.length ||
            (cost.amount === "all" ? group.some(e => e.after !== 0) :
              group.reduce((sum, e) => sum + e.amount, 0) !== cost.amount))
          throw new Error("Counter distribution must match the declared scope, type and sum");
        for (const event of group) paidCards.push({ costID: cost.card.costID, card: event.card });
        continue;
      }
      const event = group?.[0];
      if (event?.type === "counters_removed" && event.substitute) {
        if (group?.length !== 1 || activation.sourceZone !== "monster_zone" ||
            event.card.instanceId === activation.card.instanceId || event.playerId !== activation.playerId ||
            event.counterType !== cost.counterType || event.amount !== cost.amount)
          throw new Error("Counter substitution requires one full payment from another card");
        continue;
      }
      if (group?.length !== 1 || event?.type !== "counters_removed" || event.zone !== "monster_zone" ||
          event.zone !== activation.sourceZone || event.playerId !== activation.playerId ||
          event.zoneIndex !== sourceIndex || !same(event.card, activation.card) ||
          event.counterType !== cost.counterType || event.amount !== cost.amount)
        throw new Error("Counter payment requires the declared kind, amount and exact source");
      continue;
    }
    if (!movesCard(cost)) {
      const group = steps[next++];
      const event = group?.[0];
      if (group?.length !== 1 || (event?.type !== "cards_revealed" && event?.type !== "life_points_paid") ||
          event.playerId !== activation.playerId || (cost.actionType === "reveal"
            ? event.type !== "cards_revealed" || event.zone !== "hand" || event.cards.length !== 1 ||
              (cost.card.type === "effect_source" ? !same(event.cards[0], activation.card)
                : event.cards[0]?.instanceId === activation.card.instanceId)
            : event.type !== "life_points_paid"))
        throw new Error("Other payments must remain in declaration order");
      continue;
    }
    const paired = cost.actionType === "send_to_grave" && cost.card.type === "hand_selection" && cost.card.withSource;
    const graveyardBatch = cost.card.type === "graveyard_selection" && cost.card.withSource;
    const declared = paired ? 2 : "count" in cost.card ? cost.card.count : 1;
    const count = typeof declared === "number" ? declared + (graveyardBatch ? 1 : 0) :
      declared === "up_to_opponent_effect_monsters" ? steps[next]?.length : steps.find(group =>
      group.some(e => e.type === "target_selected" && e.targetId === declared.equalToTargetID))?.length;
    if (!count) throw new Error("Discard payment requires its matching target group");
    // Hand discards are sequential. A tribute or deck-top batch is simultaneous.
    const groupSize = cost.actionType === "discard" ? 1 : count;
    for (let remaining = count; remaining > 0; remaining -= groupSize) {
      const group = steps[next++];
      if (!group || group.length !== groupSize || !group.every(e => e.type === "card_moved")) {
        if (cost.actionType === "discard")
          throw new Error(cost.card.type === "effect_source" ? "Movement cost requires the exact effect source" :
            "Movement cost: Discard payment count differs from declaration");
        throw new Error("Movement cost must match its declared payment group");
      }
      if (graveyardBatch && !group.some(move => isSameCardObject(move.fromObject.objectId, activation.card)))
        throw new Error("Graveyard payment must include its source");
      if (paired && group[0]?.card.instanceId !== activation.card.instanceId)
        throw new Error("Paired payment must include the hand source first");
      for (const move of group) {
        if (paid.has(move.card.instanceId)) throw new Error(activation.type === "monster_effect_activated"
          ? "Duplicate monster cost payment" : "Duplicate movement cost payment");
        assertPayment(context, move, cost, activation, sourceIndex);
        const from = move.fromObject;
        if ("costID" in cost.card && (cost.actionType === "banish" || cost.actionType === "return_to_owner_hand" ||
            declared === "up_to_opponent_effect_monsters"))
          paidCards.push({ costID: cost.card.costID, card: { ...move.card, zoneVersion: from.objectId.zoneVersion } });
        // Unlike field slots, hand and graveyard positions shift after removal.
        if ((from.zone === "hand" || from.zone === "graveyard") && from.zone === activation.sourceZone &&
            from.zoneIndex < sourceIndex) sourceIndex--;
        if (from.zone === "graveyard") {
          for (const entry of paid.values()) {
            const to = entry.move.toObject;
            if (to.zone === from.zone && to.playerId === from.playerId && entry.zoneIndex > from.zoneIndex)
              entry.zoneIndex--;
          }
        }
        paid.set(move.card.instanceId, { move, zoneIndex: move.toObject.zoneIndex });
      }
    }
  }
  if (pending && !same(pending.paidCards ?? [], paidCards))
    throw new Error("Continuation must identify the actual cost payments");
  if (pending?.effectType === "monster" &&
      pending.sourcePresence !== (paid.has(activation.card.instanceId) ? "released_as_cost" : "must_remain"))
    throw new Error("Monster continuation must reflect payment of the source");
  let frozenIndex = 0;
  for (const action of effect.activation) {
    const { target } = action.selection;
    if ((isMandatorySetDestruction(effect, target) || isMandatoryGraveyardRecovery(effect, target) ||
        isMandatoryMovementTarget(effect, target) ||
        "optional" in effect && !effect.optional && isFixedTrapBanishTarget(effect, target)) &&
        !steps[next]?.some(e => e.type === "target_selected" && e.targetId === target.targetID)) continue;
    const group = steps[next++];
    const selected = group?.filter(e => e.type === "target_selected");
    if (!selected || selected.length !== group?.length ||
        selected.length < target.count.minimum || selected.length > target.count.maximum ||
        selected.some(event => event.targetId !== target.targetID) ||
        !meetsTargetDistribution(target, selected.map(e => e.location), activation.playerId) ||
        (target.exclude && selected.some(e => isSameCardObject(e.card, activation.card))) ||
        new Set(selected.map(event => event.card.instanceId)).size !== selected.length)
      throw new Error(target.binding ? "Declaration target must match its activation group" :
        "Target selection must follow the declared payments");
    // The paid card may itself be chosen in its new zone, but its old object
    // cannot appear in a selection made after payment.
    for (const { card, location } of selected) {
      const entry = paid.get(card.instanceId);
      if (!entry) continue;
      const { move, zoneIndex } = entry;
      if (!isSameCardObject(move.toObject.objectId, card) || move.card.definitionId !== card.definitionId ||
          move.card.ownerId !== card.ownerId || location.zone !== move.toObject.zone ||
          location.zoneIndex !== zoneIndex || location.playerId !== move.toObject.playerId ||
          location.zone === "banished" && location.presentation !== move.toObject.presentation)
        throw new Error("A paid card must be selected in its new location");
    }
    const frozen = pending?.targetsById[frozenIndex];
    frozenIndex++;
    if (pending && (frozen?.targetId !== target.targetID || frozen.targets.length !== selected.length ||
        selected.some(({ card, location, destinationZoneIndex }, i) => {
          const ref = frozen.targets[i];
          return !ref || !same(card, ref.card) || ref.playerId !== location.playerId ||
            ref.zone !== location.zone || ref.zoneIndex !== location.zoneIndex || ref.destinationZoneIndex !== destinationZoneIndex ||
            ref.zone === "banished" && ref.banishedPresentation !== location.presentation;
        }))) throw new Error(target.binding ? "Declaration target continuation must preserve the selected attacker" :
          "Paid activation must preserve its frozen targets");
  }
  if (pending && pending.targetsById.length !== frozenIndex)
    throw new Error("Paid activation has the wrong number of frozen target groups");
  if (next !== steps.length) throw new Error("Unexpected payment or target selection");
  return paidCards;
}
