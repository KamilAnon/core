import { isCounterReplacement } from "../domain/card-counters.js";
import type { ResolutionEffectAction } from "../domain/input.js";
import type { EventGroupDraft } from "../domain/timeline.js";
import { pendingResolutionBindings, currentPendingEffect } from "./pending-effect.js";
import { resolveEffect } from "./effects/resolve-effect.js";
import { bindHistoryContinuationDefinition } from "./history-binding.js";
import { isSameCardObject } from "../domain/card-object.js";
import type { GameState, PlayingGameState } from "../domain/state.js";
import { flattenTimeline, type TimingPoint } from "../domain/timeline.js";
import { sameHistoryIdentity as same } from "./history-binding.js";
import { directSource, hasRespondedDestruction } from "./responded-source.js";
import type { RuleContext } from "./rules/context.js";

export function assertRespondedSourceDelta(context: RuleContext, before: PlayingGameState,
  points: readonly TimingPoint[], after: GameState, choices: readonly ResolutionEffectAction[] = []) {
  const life = before.chainLifecycle;
  if (life?.status !== "chain_resolving") return;
  const link = life.chains[life.currentChainNumber - 1]!;
  if (link.effectNegation || link.continuation.effectType === "spell") return;
  const { effect: declared } = bindHistoryContinuationDefinition(context, link.continuation);
  if (!declared || !("resolution" in declared) || !hasRespondedDestruction(declared)) return;
  // The first Link against a procedure destroys the attempted monster, not a previous Link's source.
  if (before.pendingSummon && link.chainNumber === 1 && "summonNegation" in declared && declared.summonNegation) return;
  directSource(before, link);
  const { effect, effectNegated, applicationFailure } = currentPendingEffect(context, before, link.continuation);
  if (effectNegated || applicationFailure === "source_location_mismatch") return;
  const { resolvingState, args, cause } = pendingResolutionBindings(before, link.continuation, effect, link);
  const projection = resolveEffect(context, resolvingState, effect, link.activatingPlayerId, ...args(choices));
  const facts = flattenTimeline({ schemaVersion: 4, timingPoints: points }).filter(e => same(e.cause, cause));
  const completion = facts.find(e => e.type === "chain_resolved" && e.sequenceId === life.sequenceId && e.chainNumber === link.chainNumber);
  const failed = facts.some(e => e.type === "effect_not_applied");
  const negationApplied = facts.some(e => e.type === "chain_activation_negated" || e.type === "chain_effect_negated");
  const finish = facts.at(-1);
  const deckOut = after.status === "finished" && after.result.reason === "deck_out" &&
    finish?.type === "game_finished" && finish.reason === "deck_out" &&
    effect.resolution.some(s => s.actions.some(a => a.actionType === "draw"));
  const end = deckOut ? finish : completion;
  if (!end || (deckOut ? completion !== undefined :
      end.type !== "chain_resolved" || end.outcome !== (failed && !negationApplied ? "not_applied" : "applied")))
    throw Error("Response must finish its own Link");

  // Replay from the frozen choices and random state. Each operation sees its
  // own prefix, including target departures, skipped dependencies and summons.
  const groups = (batches: readonly EventGroupDraft[]) => batches.flatMap(group => {
    const entries = group.events.flatMap((e, i) => {
      if (!same(e.cause, cause) || !(e.type === "card_destroyed" ||
          e.type === "counters_removed" && isCounterReplacement(e) ||
          e.type === "card_moved" && e.method === "destroy" ||
          e.type === "effect_not_applied" && e.actionType === "destroy" ||
          e.type === "chain_activation_negated" || e.type === "chain_effect_negated")) return [];
      return [{ event: { ...e, eventId: undefined }, path: group.actionPaths?.[i] }];
    });
    return entries.length ? [{ entries, simultaneous: group.simultaneous }] : [];
  });
  const actual = groups(points.flatMap(p => p.eventGroups));
  if (!same(groups(projection.segmentEventGroups.flat()), actual))
    throw Error("Response operation, source, movement or simultaneous group differs from its own step");
  for (const event of facts) {
    if (event.type === "chain_activation_negated" || event.type === "chain_effect_negated") {
      if (!same(event.target, link.respondsTo) || !same(event.source.activationEvent, link.activationEvent))
        throw Error("Negation must bind the exact direct response");
    } else if (event.type === "card_moved" && event.method === "destroy") {
      const sent = event.toObject;
      const movedAgain = facts.some(e => e.type === "card_moved" && facts.indexOf(e) > facts.indexOf(event) &&
        isSameCardObject(e.fromObject.objectId, sent.objectId));
      if (event.movementCause !== "effect_resolution" || sent.zone !== "graveyard" ||
          sent.playerId !== event.card.ownerId || sent.objectId.instanceId !== event.card.instanceId ||
          sent.objectId.zoneVersion !== event.fromObject.objectId.zoneVersion + 1 ||
          !movedAgain && !after.players[sent.playerId].graveyard.some(c => isSameCardObject(c, sent.objectId)))
        throw Error("Response movement must send the destroyed object to its owner");
    } else if (event.type !== "card_destroyed" && !(event.type === "effect_not_applied" && event.actionType === "destroy")) continue;
    if (facts.indexOf(event) >= facts.indexOf(end)) throw Error("Response operation after completion");
  }
}
