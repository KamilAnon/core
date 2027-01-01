import { monsterSlots } from "../domain/monster-zones.js";
import type { PlayerInput } from "../domain/input.js";
import type { GameState, PlayingGameState } from "../domain/state.js";
import { flattenTimeline, type TimingPoint } from "../domain/timeline.js";
import { isSameCardObject } from "../domain/card-object.js";
import { bindHistoryActivationDefinition, isActivationEvent, sameHistoryIdentity as same } from "./history-binding.js";
import type { RuleContext } from "./rules/context.js";

/** Check automatic source payments against the actual declaration and frozen activation. */
export function assertEffectSourceSendCostDelta(context: RuleContext, before: PlayingGameState, input: PlayerInput,
  points: readonly TimingPoint[], after: GameState): void {
  const events = flattenTimeline({ schemaVersion: 4, timingPoints: points });
  const activation = events.find(isActivationEvent);
  if (!activation) return;
  const effect = bindHistoryActivationDefinition(context, activation).effect;
  const costs = effect && "cost" in effect ? effect.cost.filter(c => c.actionType === "send_to_grave" && c.card.type === "effect_source") : [];
  if (costs.length === 0) return;
  const moves = events.flatMap(e => e.type === "card_moved" && e.method === "move" && e.movementCause === "effect_cost" &&
    isSameCardObject(e.fromObject.objectId, activation.card) ? [e] : []);
  if (costs.length !== moves.length) throw new Error("Automatic source payments must match their declaration");
  const move = moves[0]!;
  const zone = activation.type === "spell_effect_activated" || activation.type === "trap_effect_activated" ? "spell_trap_zone"
    : activation.type === "monster_effect_activated" && activation.sourceZone === "hand" ? "hand" : "monster_zone";
  const sourceCards = (state: GameState) => zone === "hand" ? state.players[input.playerId].hand :
    zone === "spell_trap_zone" ? state.players[input.playerId].spellTrapZone : monsterSlots(state.players[input.playerId]);
  const cards = sourceCards(before);
  const index = cards.findIndex(c => c && isSameCardObject(c, activation.card));
  const card = cards[index];
  const point = points.find(p => p.eventGroups.some(g => g.events.includes(move)));
  const costGroup = point?.eventGroups.findIndex(g => g.events.includes(move)) ?? -1;
  const activationGroup = point?.eventGroups.findIndex(g => g.events.includes(activation)) ?? -1;
  if (!card || move.fromObject.playerId !== input.playerId || move.fromObject.zone !== zone ||
      move.fromObject.zoneIndex !== index || move.toObject.playerId !== card.ownerId || move.toObject.zone !== "graveyard" ||
      move.toObject.objectId.instanceId !== card.instanceId || move.toObject.objectId.zoneVersion !== card.zoneVersion + 1 ||
      !same(move.cause, activation.cause) || point?.closedBy !== "effect_activated" || costGroup < 0 || costGroup >= activationGroup ||
      !after.players[card.ownerId].graveyard.some(c => isSameCardObject(c, move.toObject.objectId)) ||
      sourceCards(after).some(c => c && isSameCardObject(c, card)))
    throw new Error("Automatic source payment state, movement and activation order disagree");
  if (activation.type === "monster_effect_activated") {
    if (activation.sourceZone !== zone || activation.zoneIndex !== index || !same(activation.card, {
      instanceId: card.instanceId, zoneVersion: card.zoneVersion, definitionId: card.definitionId, ownerId: card.ownerId,
    })) throw new Error("Source payment must freeze its pre-cost activation");
    if (after.status === "playing") {
      const lifecycle = after.chainLifecycle;
      const chain = lifecycle && lifecycle.status !== "idle" ? lifecycle.chains.find(c => same(c.continuation.sourceCard, activation.card)) : undefined;
      if (!chain || chain.continuation.effectType !== "monster" || chain.continuation.sourcePresence !== "released_as_cost")
        throw new Error("Source payment must release the original activation continuation");
    }
  }
}
