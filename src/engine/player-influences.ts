import { expiresAtTurnBoundary } from "../domain/turn-deadline.js";
import type { ActivationOath } from "../domain/activation-oath.js";
import type { ChainReference } from "../domain/chain.js";
import type { CardInstance } from "../domain/state.js";
import type { DomainEventDraft, TimingPoint } from "../domain/timeline.js";
import { sameHistoryIdentity as same } from "./history-binding.js";
import { influenceEndTurn, matchesInfluenceRecipient, playerInfluenceStateSchema, type OathActivationReferenceDraft, type PlayerInfluenceState, type PlayerInfluenceOperation, type PlayerInfluenceProvenance } from "../domain/influence.js";
import type { MonsterCardDefinition } from "../domain/card.js";
import type { CardInState } from "../domain/card-filter.js";
import type { GameState, PlayerId, PlayingGameState } from "../domain/state.js";
import type { EventCause, OperationResult } from "../domain/timeline.js";
import { createEventGroup, createOperationResult } from "./timeline.js";

export function playerInfluenceId(provenance: PlayerInfluenceProvenance, playerId: PlayerId): string {
  const { activation } = provenance;
  const { timingPointId, eventGroupId, eventId } = activation.activationEvent;
  return JSON.stringify([activation.sequenceId, activation.chainNumber, timingPointId, eventGroupId, eventId, ...(provenance.type === "effect_resolution" ? provenance.actionPath : ["activation_oath", provenance.oathIndex]), playerId]);
}
export function applyPlayerInfluence(state: PlayingGameState, playerId: PlayerId, operation: PlayerInfluenceOperation,
  provenance: PlayerInfluenceProvenance, cause: EventCause,
  duration: PlayerInfluenceState["lifetime"]["type"] = "until_turn_end"): OperationResult<PlayingGameState> {
  const influence = playerInfluenceStateSchema.parse({ influenceId: playerInfluenceId(provenance, playerId), operation,
    lifetime: { type: duration, turnNumber: influenceEndTurn(duration, state.turnNumber, state.activePlayerId, provenance.activatingPlayerId) }, provenance });
  if (Object.values(state.players).some(p => p.currentInfluences.some(i => i.influenceId === influence.influenceId)))
    throw new Error("Duplicate player influence establishment");
  if (!matchesInfluenceRecipient(playerId, provenance)) throw new Error("Unsupported influence recipient");
  const player = state.players[playerId];
  const value = { ...state, players: { ...state.players,
    [playerId]: { ...player, currentInfluences: [...player.currentInfluences, influence] } } };
  return createOperationResult(value, [createEventGroup([{ type: "player_influence_applied", playerId, influence, cause }])]);
}
export function expirePlayerInfluence(state: PlayingGameState, playerId: PlayerId, influenceId: string,
  cause: EventCause): OperationResult<PlayingGameState> {
  const player = state.players[playerId];
  const influence = player.currentInfluences.find(i => i.influenceId === influenceId);
  if (!influence || !expiresAtTurnBoundary(influence.lifetime, state.turnNumber, "turn_end"))
    throw new Error("Missing exact current influence expiry");
  return createOperationResult({ ...state, players: { ...state.players,
    [playerId]: { ...player, currentInfluences: player.currentInfluences.filter(i => i.influenceId !== influenceId) } } },
    [createEventGroup([{ type: "player_influence_expired", playerId, influence, cause }])]);
}
export type PlayerActionPermissionContext = { readonly performingPlayerId: PlayerId } & (
  { readonly actionType: "special_summon"; readonly fromZone: CardInState["zone"] | "token"; readonly fusionSummon?: boolean;
    /** Absent for the public zone-wide permission, which must not inspect hidden cards. */
    readonly product?: Pick<MonsterCardDefinition, "monsterTraits" | "cardFields">;
    /** Target rating only when the procedure itself is a Link Summon. */
    readonly linkSummonRating?: number } |
  { readonly actionType: "pendulum_summon" | "enter_battle_phase" | "attack_declaration" | "normal_summon" | "send_to_grave" | "banish" });
export type PlayerActionPermission = { readonly allowed: boolean; readonly blockingInfluences: readonly PlayerInfluenceState[] };
/** Match only the resolving activation. Other prohibitions remain independently binding. */
function ownFusion(state: GameState, influence: PlayerInfluenceState): boolean {
  const lifecycle = state.status === "playing" && state.chainLifecycle;
  if (!lifecycle || lifecycle.status !== "chain_resolving" || influence.provenance.type !== "activation_oath") return false;
  const activation = influence.provenance.activation;
  const link = lifecycle.chains[lifecycle.currentChainNumber - 1];
  return !!link && activation.sequenceId === lifecycle.sequenceId && activation.chainNumber === lifecycle.currentChainNumber &&
    same(activation.activationEvent, link.activationEvent);
}
export function getPlayerActionPermission(state: GameState, context: PlayerActionPermissionContext): PlayerActionPermission {
  const blockingInfluences = state.players[context.performingPlayerId].currentInfluences.filter(influence =>
    influence.operation.type === "restrict_extra_deck_summon" ? context.actionType === "special_summon" &&
      context.fromZone === "extra_deck" && context.product !== undefined &&
      !("trait" in influence.operation.allow
        ? context.product.monsterTraits.includes(influence.operation.allow.trait)
        : context.product.cardFields?.includes(influence.operation.allow.fieldId)) :
    influence.operation.type === "prohibit_link_summon" ? context.actionType === "special_summon" &&
      context.linkSummonRating !== undefined && context.linkSummonRating >= influence.operation.minimumRating :
    influence.operation.type === "prohibit_pendulum_summon" ? context.actionType === "pendulum_summon" :
    influence.operation.type === "prohibit_battle_phase" ? context.actionType === "enter_battle_phase" :
    influence.operation.type === "prohibit_attack_declaration" ? context.actionType === "attack_declaration" :
    influence.operation.type === "prohibit_special_summon" && context.actionType === "special_summon" &&
    !(context.fusionSummon && context.fromZone === "extra_deck" && influence.operation.except === "own_fusion" &&
      ownFusion(state, influence)) &&
    (influence.operation.fromZones === "all" || influence.operation.fromZones.some(zone => zone === context.fromZone)));
  return { allowed: blockingInfluences.length === 0, blockingInfluences };
}

/** Called exclusively by actual turn completion, after all End Phase responsibilities. */
export function expireTurnPlayerInfluences(state: PlayingGameState): OperationResult<PlayingGameState> {
  let value = state;
  const eventGroups: ReturnType<typeof expirePlayerInfluence>["eventGroups"][number][] = [];
  const cause: EventCause = { source: "rule", rule: "turn_end_influence_expiry",
    playerId: state.activePlayerId, turnNumber: state.turnNumber };
  for (const playerId of [0, 1] as const) {
    for (const influence of state.players[playerId].currentInfluences) {
      if (!expiresAtTurnBoundary(influence.lifetime, state.turnNumber, "turn_end")) continue;
      const result = expirePlayerInfluence(value, playerId, influence.influenceId, cause);
      value = result.value; eventGroups.push(...result.eventGroups);
    }
  }
  return createOperationResult(value, eventGroups);
}

/** The activation responsibility produces drafts before IDs exist. */
export function draftActivationOaths(state: PlayingGameState, playerId: PlayerId, card: CardInstance,
  oaths: readonly ActivationOath[], activation: OathActivationReferenceDraft, cause: EventCause): readonly DomainEventDraft[] {
  return oaths.map((oath, oathIndex) => ({ type: "player_influence_applied", playerId, cause,
    influence: { operation: oath.operation, lifetime: { type: "until_turn_end", turnNumber: state.turnNumber },
      provenance: { type: "activation_oath", activation, oathIndex, activatingPlayerId: playerId,
        sourceCard: card, revocationPolicy: oath.revocationPolicy } } }));
}
/** Bind the already-produced facts to the successor, without producing facts from state diffs. */
export function bindActivationOathInfluences(state: PlayingGameState, points: readonly TimingPoint[]): PlayingGameState {
  let value = state;
  for (const event of points.flatMap(p => p.eventGroups.flatMap(g => g.events))) {
    if (event.type !== "player_influence_applied" || event.influence.provenance.type !== "activation_oath") continue;
    const influence = playerInfluenceStateSchema.parse(event.influence);
    if (influence.influenceId !== playerInfluenceId(influence.provenance, event.playerId) ||
        Object.values(value.players).some(p => p.currentInfluences.some(i => i.influenceId === influence.influenceId)))
      throw new Error("Duplicate or mismatched committed oath identity");
    const player = value.players[event.playerId];
    value = { ...value, players: { ...value.players, [event.playerId]: { ...player,
      currentInfluences: [...player.currentInfluences, influence] } } };
  }
  return value;
}
/** Called only after actual activation negation has marked the exact target. */
export function revokeActivationOaths(state: PlayingGameState, target: ChainReference, source: ChainReference,
  cause: EventCause): OperationResult<PlayingGameState> {
  const lifecycle = state.chainLifecycle;
  if (lifecycle?.status !== "chain_resolving") throw new Error("Oath revocation requires resolving Chain");
  const current = lifecycle.chains[source.chainNumber - 1];
  const targetLink = lifecycle.chains[target.chainNumber - 1];
  if (lifecycle?.status !== "chain_resolving" || lifecycle.sequenceId !== target.sequenceId ||
      source.sequenceId !== target.sequenceId || lifecycle.currentChainNumber !== source.chainNumber ||
      !current || !targetLink || !same(current.activationEvent, source.activationEvent) ||
      !same(targetLink.activationEvent, target.activationEvent) || !same(targetLink.activationNegation?.source, source) ||
      !same(current.respondsTo, target) || !("source" in cause) || cause.source !== "effect_resolution" ||
      !same(cause.activationEvent, source.activationEvent) || cause.activatingPlayerId !== current.activatingPlayerId ||
      !same(cause.sourceCard, current.continuation.sourceCard)) throw new Error("Oath revocation requires actual exact negation");
  let value = state;
  const eventGroups: OperationResult<PlayingGameState>["eventGroups"][number][] = [];
  for (const playerId of [0, 1] as const) {
    for (const influence of state.players[playerId].currentInfluences) {
      if (influence.provenance.type !== "activation_oath" || !same(influence.provenance.activation, target)) continue;
      playerInfluenceStateSchema.parse(influence);
      if (playerId !== targetLink.activatingPlayerId || influence.provenance.activatingPlayerId !== playerId ||
          influence.influenceId !== playerInfluenceId(influence.provenance, playerId))
        throw new Error("Invalid exact oath revocation target");
      const player = value.players[playerId];
      value = { ...value, players: { ...value.players, [playerId]: { ...player,
        currentInfluences: player.currentInfluences.filter(i => i.influenceId !== influence.influenceId) } } };
      eventGroups.push(createEventGroup([{ type: "player_influence_revoked", playerId, influence,
        reason: "activation_negated", negationSource: source, cause }]));
    }
  }
  return createOperationResult(value, eventGroups);
}
