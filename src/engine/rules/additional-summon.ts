import type { ResolutionAction } from "../../domain/card.js";
import type { CardFilterTemplate } from "../../domain/card-filter.js";
import type { NormalSummonResource } from "../../domain/normal-summon.js";
import { getOpponentPlayerId, type CardInstance, type PlayerId, type PlayingGameState } from "../../domain/state.js";
import { matchesCandidateFilter } from "../card-filter.js";
import { activeContinuousEffects } from "./continuous-influence.js";
import type { RuleContext } from "./context.js";

function grants(state: PlayingGameState, playerId: PlayerId) {
  return state.players[playerId].currentInfluences.flatMap(({ operation, provenance }) =>
    operation.type === "grant_additional_summon"
      ? [{ filter: operation.filter, sourceDefinitionId: provenance.sourceCard.definitionId }] : []);
}

// All grants here allow one face-up summon. The restriction, not the source or
// activation cost, distinguishes their processing text. Clause order is immaterial.
function restrictionKey(filter: CardFilterTemplate) {
  return JSON.stringify(filter.anyOf.map(({ allOf }) =>
    JSON.stringify(allOf.map(atom => JSON.stringify(atom)).sort())).sort());
}

function ordinaryCeiling(state: PlayingGameState, playerId: PlayerId) {
  return state.players[playerId].currentInfluences.reduce((limit, { operation }) =>
    operation.type === "raise_normal_summon_ceiling" ? Math.max(limit, operation.maximum) : limit, 1);
}

export function ordinarySummonAvailable(context: RuleContext, state: PlayingGameState) {
  return context.ruleset.normalSummon.perTurn === "unlimited" || !state.hasSummonedThisTurn ||
    1 + (state.ordinarySummonsBeyondFirst ?? 0) < ordinaryCeiling(state, state.activePlayerId);
}

export function canApplySummonGrant(state: PlayingGameState, playerId: PlayerId,
  action: Extract<ResolutionAction, { actionType: "apply_player_influence" }>) {
  const recipient = action.targetPlayer.relativePlayer === "self" ? playerId : getOpponentPlayerId(playerId);
  if (action.operation.type === "raise_normal_summon_ceiling")
    return action.operation.maximum > ordinaryCeiling(state, recipient);
  if (action.operation.type === "grant_additional_pendulum_summon")
    return !state.players[recipient].currentInfluences.some(({ operation }) =>
      operation.type === "grant_additional_pendulum_summon");
  if (action.operation.type !== "grant_additional_summon") return true;
  if (recipient === state.activePlayerId && state.additionalSummonUsedThisTurn) return false;
  const restriction = restrictionKey(action.operation.filter);
  return !grants(state, recipient).some(grant => restrictionKey(grant.filter) === restriction);
}

export function additionalSummonResources(context: RuleContext, state: PlayingGameState,
  card: CardInstance, fieldIndex?: number) {
  const summon: NormalSummonResource[] = [];
  const set: NormalSummonResource[] = [];
  if (state.additionalSummonUsedThisTurn) return { summon, set };
  const playerId = state.activePlayerId;
  const hand = state.players[playerId].hand;
  const resolved = grants(state, playerId);
  resolved.forEach(({ filter, sourceDefinitionId }, grantIndex) => {
    if (matchesCandidateFilter(context, playerId, filter, {
      card, playerId, zone: fieldIndex === undefined ? "hand" : "monster_zone",
      zoneIndex: fieldIndex ?? hand.findIndex(c => c.instanceId === card.instanceId),
    }, state)) summon.push({ type: "additional", sourceDefinitionId, grantIndex });
  });
  // Count all resolved grants, even those that exclude this candidate.
  let grantIndex = resolved.length;
  for (const { source, effect } of activeContinuousEffects(context, state, playerId)) {
    if (effect.influence.type !== "provide_additional_normal_summon") continue;
    const resource = { type: "additional" as const, sourceDefinitionId: source.definitionId, grantIndex: grantIndex++ };
    summon.push(resource);
    set.push(resource);
  }
  return { summon, set };
}
