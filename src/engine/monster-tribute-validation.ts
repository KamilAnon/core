import { currentCards, monsterAt, monsterSlots } from "../domain/monster-zones.js";
import { applyEffectCosts } from "./effects/apply-effect-costs.js";
import { graveyardDestination } from "./graveyard.js";
import { selfTributeCandidate, equippedTributeCandidate, monsterTributeCostCandidates } from "./effects/monster-tribute-cost.js";
import type { PlayerInput } from "../domain/input.js";
import type { GameState, PlayingGameState } from "../domain/state.js";
import { flattenTimeline, type TimingPoint } from "../domain/timeline.js";
import { isSameCardObject } from "../domain/card-object.js";
import { eventCause } from "./timeline.js";
import { validateMonsterEffectActivation } from "./rules/monster-effect-activation.js";
import { freezeActivationContext } from "./rules/activation-context.js";
import { applyActivationProcedures } from "./effects/apply-activation-procedures.js";
import { assertContinuationHistoryIdentity, bindHistoryChainReference, bindHistoryActivationDefinition, isActivationEvent, sameHistoryIdentity as same } from "./history-binding.js";
import type { RuleContext } from "./rules/context.js";

/** Audit this activation's payments and frozen source against the explicit input state. */
export function assertMonsterTributeDelta(context: RuleContext, before: PlayingGameState, input: PlayerInput,
  points: readonly TimingPoint[], after: GameState): void {
  const events = flattenTimeline({ schemaVersion: 4, timingPoints: points });
  const moves = events.flatMap(e => e.type === "card_moved" && e.method === "tribute" && e.movementCause === "effect_cost" ? [e] : []);
  const selections = "effectSelection" in input ? input.effectSelection.cost.filter(c => c.type === "tribute") : [];
  const activation = events.find(isActivationEvent);
  if (!moves.length && !selections.length && activation?.type !== "spell_effect_activated" &&
      input.type !== "activate_monster_effect" && activation?.type !== "monster_effect_activated") return;
  if (!activation) {
    // Paying the last LP ends the duel before the monster effect can activate.
    const finish = events.at(-1);
    if (input.type === "activate_monster_effect" &&
        after.status === "finished" && after.result.reason === "life_points_zero" &&
        finish?.type === "game_finished" && finish.reason === after.result.reason &&
        events.some(e => e.type === "life_points_paid" && e.playerId === input.playerId &&
          e.newLifePoints === 0 && same(e.cause, eventCause(input)))) {
      if (!moves.length && !selections.length && !events.some(e => e.type === "counters_removed")) return;
      const { source, effect } = validateMonsterEffectActivation(context, before, input);
      const paid = applyEffectCosts(context, before, input.playerId, effect, source, input.effectSelection.cost, eventCause(input));
      const actual = points[0]?.eventGroups.map(g => ({ events: g.events.map(({ eventId, ...event }) => event) }));
      if (paid.status === "finished" && points.length === 1 && points[0]?.closedBy === "effect_resolution_completed" &&
          same(paid.state.players, after.players) && same(paid.eventGroups, actual)) return;
    }
    throw new Error("Tribute cost must precede its actual activation");
  }
  const effect = bindHistoryActivationDefinition(context, activation).effect;
  const costs = effect && "cost" in effect ? effect.cost.flatMap(c => c.actionType === "tribute" ? [c] : []) : [];
  let selectionIndex = 0;
  const payments = costs.flatMap(cost => {
    const selected = cost.card.type === "monster_zone_selection";
    const selection = selected ? selections[selectionIndex++] : undefined;
    return Array.from({ length: "count" in cost.card ? cost.card.count : 1 }, (_, offset) => ({ cost, selection, offset }));
  });
  if (payments.length !== moves.length) throw new Error("Tribute payments must match their declaration");
  if (selectionIndex !== selections.length) throw new Error("Tribute payments must match the submitted cost selections");
  if (!costs.length) return;
  const fixed = costs.some(c => c.card.type === "equipped_monster");
  const fieldIgnition = activation.type === "monster_effect_activated" && activation.sourceZone === "monster_zone" &&
    effect && "activationType" in effect && effect.activationType === "ignition";
  if (fixed) {
    if (activation.type !== "spell_effect_activated" || activation.sourceZone !== "spell_trap_zone" ||
        input.type !== "activate_spell_effect" || input.cardInstanceId !== activation.card.instanceId ||
        input.effectId !== activation.effectId || input.playerId !== activation.playerId)
      throw new Error("Equipped tribute requires a matching field activation");
    const original = before.players[input.playerId].spellTrapZone[activation.zoneIndex];
    if (!original || !isSameCardObject(original, activation.card) ||
        original.definitionId !== activation.card.definitionId || original.ownerId !== activation.card.ownerId)
      throw new Error("Equipped tribute must freeze the original Equip source");
  }
  moves.forEach((move, i) => {
    const { cost, selection, offset } = payments[i]!;
    const zone = monsterSlots(before.players[input.playerId]);
    const card = cost.card.type === "equipped_monster"
      ? equippedTributeCandidate(context, before, input.playerId, activation.card)
      : cost.card.type === "effect_source"
      ? selfTributeCandidate(context, before, input.playerId, activation.card)
      : monsterTributeCostCandidates(context, before, input.playerId, cost.card, activation.card)
        .filter(c => selection?.cardInstanceIds.includes(c.instanceId))[offset];
    if (card) {
      const index = move.toObject.zoneIndex;
      const owner = after.players[card.ownerId];
      const banished = owner.banishedCards[index];
      const returnsToDeck = !card.banishOnLeave &&
        graveyardDestination(before.players, card, "monster_zone", context).zone === "deck";
      // Each later tribute put on the same deck shifts the earlier top down one slot.
      const paid = returnsToDeck ? owner.deck[moves.slice(i + 1).filter(later =>
        later.toObject.zone === "deck" && later.toObject.playerId === card.ownerId).length]
        : card.banishOnLeave ? banished?.card : owner.graveyard[index];
      const validDestination = card.token
        ? move.toObject.zone === "disappeared" && !currentCards(after.players).some(c => c.instanceId === card.instanceId)
        : (card.banishOnLeave
            ? move.toObject.zone === "banished" && move.toObject.presentation === "face_up" &&
              banished?.presentation === "face_up" && banished.banishReason === "effect_cost"
            : returnsToDeck ? move.toObject.zone === "deck" && index === 0
            : move.toObject.zone === "graveyard") &&
          paid && isSameCardObject(paid, move.toObject.objectId) &&
          paid.ownerId === card.ownerId && paid.definitionId === card.definitionId;
      if (move.disclosure?.type !== "public" || !validDestination ||
          monsterAt(after.players[input.playerId], zone.indexOf(card)) !== null)
        throw new Error(card.token ? "Tribute state must remove the released token" :
          "Tribute state must place each public card in its owner's expected zone");
    }
    const index = card ? zone.indexOf(card) : -1;
    const point = points.find(p => p.eventGroups.some(g => g.events.includes(move)));
    const costGroup = point?.eventGroups.findIndex(g => g.events.includes(move)) ?? -1;
    const activationGroup = point?.eventGroups.findIndex(g => g.events.includes(activation)) ?? -1;
    if (!card || activation.playerId !== input.playerId || (cost.card.type === "monster_zone_selection" &&
        (!selection || cost.card.costID !== selection.costID || selection.cardInstanceIds.length !== cost.card.count)) ||
        move.card.definitionId !== card.definitionId || move.card.instanceId !== card.instanceId || move.card.ownerId !== card.ownerId ||
        !isSameCardObject(card, move.fromObject.objectId) || move.fromObject.playerId !== input.playerId ||
        move.fromObject.zone !== "monster_zone" || move.fromObject.zoneIndex !== index ||
        !same(move.fromObject.objectId, { instanceId: card.instanceId, zoneVersion: card.zoneVersion }) ||
        move.toObject.playerId !== card.ownerId ||
        move.toObject.objectId.instanceId !== card.instanceId || move.toObject.objectId.zoneVersion !== card.zoneVersion + 1 ||
        !same(move.cause, activation.cause) || point?.closedBy !== "effect_activated" || costGroup >= activationGroup ||
        monsterSlots(after.players[input.playerId]).some(c => c && isSameCardObject(c, card)))
      throw new Error("Tribute state, movement, source and activation order disagree");
  });
  if (fieldIgnition) {
    if (activation.type !== "monster_effect_activated" || input.type !== "activate_monster_effect" ||
        input.monsterId !== activation.card.instanceId || input.effectId !== activation.effectId ||
        input.effectSelection.resolution.length ||
        !same(activation.cause, eventCause(input)) || !same(activation.activationContext, freezeActivationContext(before)) ||
        !effect || !("cost" in effect) || after.status !== "playing" || after.chainLifecycle?.status !== "chain_building")
      throw new Error("Tribute ignition must identify its original ignition input");
    const timeline = { schemaVersion: 4 as const, timingPoints: points };
    const chain = after.chainLifecycle.chains[0];
    if (!chain || after.chainLifecycle.chains.length !== 1 || chain.chainNumber !== 1 ||
        chain.sequenceId !== after.chainLifecycle.sequenceId || chain.activatingPlayerId !== input.playerId ||
        chain.spellSpeed !== 1 || chain.resolutionStatus !== "pending" ||
        chain.continuation.effectDefinitionId !== (activation.acquiredDefinitionId ?? activation.card.definitionId) ||
        assertContinuationHistoryIdentity(chain.continuation, timeline) !== activation ||
        bindHistoryChainReference(timeline, chain).event !== activation)
      throw new Error("Tribute ignition must start the exact declared Chain");
    const move = moves[0]!;
    const point = points.find(p => p.eventGroups.some(g => g.events.includes(move)));
    const group = point?.eventGroups.find(g => g.events.includes(activation));
    const start = group?.events.at(-2);
    const added = group?.events.at(-1);
    if (points.length !== 1 || point?.eventGroups.at(-1) !== group || activation.playerId !== input.playerId ||
        monsterAt(before.players[input.playerId], activation.zoneIndex)?.position === "face_down_defense" ||
        !point || move.disclosure?.type !== "public" ||
        !group || group.events[0] !== activation || start?.type !== "chain_started" ||
        start.sequenceId !== chain.sequenceId || !same(start.cause, activation.cause) ||
        added?.type !== "chain_added" || added.spellSpeed !== 1 || added.chainNumber !== 1 ||
        added.sequenceId !== chain.sequenceId || !same(added.cause, activation.cause))
      throw new Error("Tribute requires public payment before activation and Chain creation");
    // Reconstruct the ordered payments from the submitted choices, including any
    // material or equipment cleanup. Only the resulting zones may supply targets.
    const paid = applyEffectCosts(context, before, input.playerId, effect, activation.card,
      input.effectSelection.cost, activation.cause);
    if (paid.status !== "paid" || !same(paid.state.players, after.players) ||
        !same(paid.state.equipRelations, after.equipRelations))
      throw new Error("Tribute must settle all costs before activation");
    const targets = applyActivationProcedures(context, paid.state, input.playerId, effect, activation.card,
      input.effectSelection.activation, activation.cause);
    const expected = [...targets.targetsById].map(([targetId, cards]) => ({ targetId, targets: cards }));
    const actual = point.eventGroups.slice(0, -1).map(g =>
      ({ events: g.events.map(({ eventId, ...event }) => event) }));
    if (!same(actual, [...paid.eventGroups, ...targets.eventGroups]) || !same(chain.continuation.targetsById, expected) ||
        events.filter(e => e.type === "target_selected").length !== expected.flatMap(t => t.targets).length)
      throw new Error("Tribute ignition targets must match the post-payment selection and frozen Chain");
  }
  if (activation.type === "monster_effect_activated") {
    const player = before.players[activation.playerId];
    const original = activation.sourceZone === "monster_zone" ? monsterAt(player, activation.zoneIndex)
      : activation.sourceZone === "banished" ? player.banishedCards[activation.zoneIndex]?.card
      : activation.sourceZone === "spell_trap_zone" ? player.spellTrapZone[activation.zoneIndex]
      : player[activation.sourceZone][activation.zoneIndex];
    if (!original || !same(activation.card, {
      instanceId: original.instanceId, zoneVersion: original.zoneVersion, definitionId: original.definitionId, ownerId: original.ownerId,
    })) throw new Error("Tribute activation must freeze its pre-cost source");
    if (after.status === "playing") {
      const lifecycle = after.chainLifecycle;
      const chain = lifecycle && lifecycle.status !== "idle" ? lifecycle.chains.find(c => same(c.continuation.sourceCard, activation.card)) : undefined;
      const self = events.some(m => m.type === "card_moved" && m.movementCause === "effect_cost" &&
        isSameCardObject(m.fromObject.objectId, activation.card));
      // The exact post-payment players were checked above. A surviving source can have gained counters.
      const survivor = monsterAt(after.players[activation.playerId], activation.zoneIndex);
      if (fieldIgnition && !self && (!survivor || !isSameCardObject(original, survivor)))
        throw new Error("Unpaid ignition source must remain in its original slot");
      if (!chain || chain.continuation.effectType !== "monster" || chain.continuation.sourcePresence !== (self ? "released_as_cost" : "must_remain"))
        throw new Error("Tribute continuation must identify whether its source paid the cost");
    }
  }
}
