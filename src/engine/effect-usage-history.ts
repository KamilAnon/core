import type { CardObjectId } from "../domain/card-object.js";
import { currentCards } from "../domain/monster-zones.js";
import type { GameState } from "../domain/state.js";
import type { DomainEvent, GameTimeline } from "../domain/timeline.js";
import { bindHistoryActivationDefinition, historyEventAt, isActivationEvent, sameHistoryIdentity as same } from "./history-binding.js";
import type { RuleContext } from "./rules/context.js";

const sourceKey = (turn: number, card: CardObjectId) => JSON.stringify([turn, card.instanceId, card.zoneVersion]);
const nameKey = (turn: number, player: number, definition: number) => JSON.stringify([turn, player, definition]);

// A compact, completed activation can serve as a qualification fact without replaying the procedure.
// A real resolution has its own start event, even when it produces no effects.
function isCompactHistory(events: readonly DomainEvent[], member: Extract<DomainEvent, { type: "chain_added" }>) {
  const chain = events.filter(e => "sequenceId" in e && e.sequenceId === member.sequenceId);
  return !chain.some(e => e.type === "chain_resolution_started") &&
    chain.some(e => e.type === "chain_resolved" && e.chainNumber === member.chainNumber) &&
    chain.some(e => e.type === "chain_ended");
}

type Counts = Map<string, { uses: number; required: boolean }>;
type Ledger = Map<string, Counts>;

export function assertEffectUsageHistory(context: Pick<RuleContext, "cardsById">, timeline: GameTimeline,
  events: readonly DomainEvent[], state?: GameState): void {
  const ledger: Ledger = new Map();
  // Activation itself records the once-per-duel use, including negated activations.
  const duelUses = new Set<string>();
  const currentTurn = state?.status === "playing" ? state.turnNumber : undefined;
  const ended = new Set(events.filter(e => e.type === "chain_ended").map(e => e.sequenceId));
  let instances: Set<string> | undefined;
  function inScene(card: CardObjectId) {
    if (!state) return false;
    instances ??= new Set(currentCards(state.players).map(c => c.instanceId));
    return instances.has(card.instanceId);
  }
  const started = new Set<number>();
  const cleared = new Set<string>();
  for (const point of timeline.timingPoints) for (const group of point.eventGroups) {
    const activation = group.events.find(isActivationEvent);
    const facts = group.events.filter(e => e.type === "source_effect_usage_consumed" || e.type === "card_name_effect_usage_consumed");
    const fact = facts[0];
    if (facts.length > 1 || (fact && !activation)) throw new Error("Effect usage requires one matching activation");
    if (activation) {
      const { effect, definition } = bindHistoryActivationDefinition(context, activation);
      if (effect && "duelLimit" in effect && effect.duelLimit) {
        const id = JSON.stringify([activation.playerId, definition.id, effect.duelLimit.usageGroupId]);
        if (duelUses.has(id)) throw new Error("Repeated once-per-duel activation");
        duelUses.add(id);
      }
      const limit = effect && "turnLimit" in effect ? effect.turnLimit : undefined;
      const member = group.events.find(e => e.type === "chain_added");
      if (limit && !fact && !(member && isCompactHistory(events, member)))
        throw new Error("Effect usage missing from activation");
      if (fact) {
        const bySource = fact.type === "source_effect_usage_consumed";
        if (!limit || bySource !== (limit.scope === "source_object") ||
            (!bySource && fact.cardDefinitionId !== definition.id) ||
            fact.usageGroupId !== limit.usageGroupId ||
            (fact.maximumUsesPerTurn !== limit.maximumUsesPerTurn &&
              (limit.scope !== "source_object" || fact.maximumUsesPerTurn !== limit.whenFaceUpOnField?.maximumUsesPerTurn)) ||
            fact.playerId !== activation.playerId || fact.turnNumber !== activation.activationContext.turnNumber ||
            ("effectId" in fact.cause && fact.cause.effectId !== undefined && fact.cause.effectId !== activation.effectId) ||
            ("cardInstanceId" in fact.cause && fact.cause.cardInstanceId !== undefined && fact.cause.cardInstanceId !== fact.card.instanceId) ||
            !same(fact.card, activation.card) || !same(fact.cause, activation.cause))
          throw new Error("Effect usage conflicts with activation or declared limit");
        const key = bySource ? sourceKey(fact.turnNumber, fact.card) :
          nameKey(fact.turnNumber, fact.playerId, fact.cardDefinitionId);
        const counts: Counts = ledger.get(key) ?? new Map();
        // Before the first observation the opening balance is unknown unless a reset is visible.
        const previous = counts.get(fact.usageGroupId);
        const prior = previous?.uses ?? (started.has(fact.turnNumber) || cleared.has(key) ? 0 : undefined);
        if (prior !== undefined && fact.usesAfter !== prior + 1) throw new Error("Effect usage count must advance once");
        // A closed, independently supplied history may refer to instances entirely absent
        // from the scene. Ordinary moves retain the instance, including in the GY and as material.
        const required = currentTurn === fact.turnNumber && (previous?.required || !member ||
          !ended.has(member.sequenceId) || inScene(fact.card));
        counts.set(fact.usageGroupId, { uses: fact.usesAfter, required });
        ledger.set(key, counts);
      }
    }
    const resets = group.events.filter(e => e.type === "source_effect_usage_reset");
    for (const event of group.events) {
      // A negated hand procedure never emits a successful summon.
      const cause = event.cause;
      if (event.type === "monster_special_summoned" && "inputType" in cause &&
          cause.inputType === "special_summon_monster" && "effectId" in cause) {
        const effect = context.cardsById.get(event.card.definitionId)?.effects?.find(e => e.effectId === cause.effectId);
        if (effect && "effectType" in effect && effect.effectType === "unclassified" && effect.duelLimit) {
          const id = JSON.stringify([event.playerId, event.card.definitionId, effect.duelLimit.usageGroupId]);
          if (duelUses.has(id)) throw new Error("Repeated once-per-duel summon procedure");
          duelUses.add(id);
        }
      }
      // This optional replacement consumes a name use without activating a chain link.
      if (event.type === "card_moved" && "source" in cause && cause.source === "rule" &&
          cause.rule === "graveyard_destruction_replacement") {
        const trap = context.cardsById.get(event.card.definitionId);
        const limit = trap?.cardType === "trap" && trap.graveyardFlipNegationReplacement?.turnLimit;
        if (limit) {
          const key = nameKey(cause.turnNumber, cause.playerId, event.card.definitionId);
          const counts: Counts = ledger.get(key) ?? new Map();
          const uses = (counts.get(limit.usageGroupId)?.uses ?? 0) + 1;
          if (uses > limit.maximumUsesPerTurn) throw new Error("Repeated graveyard replacement beyond turn limit");
          counts.set(limit.usageGroupId, { uses, required: cause.turnNumber === currentTurn });
          ledger.set(key, counts);
        }
      }
      if (event.type === "turn_started") started.add(event.turnNumber);
      if (event.type !== "battle_position_changed" || event.to !== "face_down_defense" ||
          event.from === event.to || event.reason !== "effect") continue;
      if (!("source" in event.cause) || event.cause.source !== "effect_resolution") continue;
      const original = historyEventAt(timeline, event.cause.activationEvent);
      if (!isActivationEvent(original)) throw new Error("Effect usage reset needs an activation");
      const turn = original.activationContext.turnNumber;
      const key = sourceKey(turn, event.card);
      const counts = ledger.get(key);
      const index = resets.findIndex(r => same(r.card, event.card) && same(r.cause, event.cause) &&
        r.playerId === event.playerId && r.turnNumber === turn);
      const reset = index < 0 ? undefined : resets.splice(index, 1)[0];
      const listed = new Map(reset?.clearedUsages.map(entry => [entry.usageGroupId, entry.uses]));
      if (listed.size !== (reset?.clearedUsages.length ?? 0)) throw new Error("Effect usage reset repeats a group");
      for (const [id, count] of counts ?? []) {
        if (listed.get(id) !== count.uses) throw new Error("Effect usage reset differs from consumed groups");
        listed.delete(id);
      }
      // With a partial prefix, a reset may also clear unseen opening entries.
      for (const [id, count] of listed) {
        const definition = context.cardsById.get(event.card.definitionId);
        if (started.has(turn) || cleared.has(key) || !definition?.effects?.some(e =>
            "turnLimit" in e && e.turnLimit?.scope === "source_object" &&
            e.turnLimit.usageGroupId === id &&
            Math.max(e.turnLimit.maximumUsesPerTurn, e.turnLimit.whenFaceUpOnField?.maximumUsesPerTurn ?? 0) >= count))
          throw new Error("Effect usage reset includes an impossible group");
      }
      ledger.delete(key);
      cleared.add(key);
    }
    if (resets.length) throw new Error("Effect usage reset requires its face-down change");
  }
  if (state?.status !== "playing") return;
  const recorded = new Set<string>();
  for (const entry of state.cardNameEffectDuelUsages ?? []) {
    const id = JSON.stringify([entry.playerId, entry.cardDefinitionId, entry.usageGroupId]);
    const definition = context.cardsById.get(entry.cardDefinitionId);
    if (recorded.has(id) || !definition?.effects?.some(e =>
        "duelLimit" in e && e.duelLimit?.usageGroupId === entry.usageGroupId))
      throw new Error("Invalid duel usage");
    recorded.add(id);
  }
  for (const id of duelUses) if (!recorded.has(id)) throw new Error("Missing duel usage");
  const seen = new Set<string>();
  function check(key: string, turn: number, group: string, uses: number) {
    const id = JSON.stringify([key, group]);
    const expected = ledger.get(key)?.get(group);
    if (seen.has(id) || turn !== currentTurn ||
        (expected !== undefined ? expected.uses !== uses : started.has(turn) || cleared.has(key)))
      throw new Error("Effect usage ledger conflicts with history");
    seen.add(id);
  }
  for (const entry of state.sourceObjectTurnUsages ?? [])
    check(sourceKey(entry.turnNumber, entry.sourceObjectId), entry.turnNumber, entry.usageGroupId, entry.uses);
  for (const entry of state.cardNameEffectTurnUsages ?? [])
    check(nameKey(entry.turnNumber, entry.playerId, entry.cardDefinitionId), entry.turnNumber, entry.usageGroupId, entry.uses);
  for (const [key, counts] of ledger) {
    for (const [group, count] of counts)
      if (count.required && !seen.has(JSON.stringify([key, group]))) throw new Error("Effect usage missing from ledger");
  }
}
