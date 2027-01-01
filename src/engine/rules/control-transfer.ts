import { emptyMainMonsterIndices, monsterAt, withMonsterAt } from "../../domain/monster-zones.js";
import { getOpponentPlayerId, type PlayerId, type PlayerState, type PlayingGameState } from "../../domain/state.js";
import type { TemporaryControl } from "../../domain/temporary-control.js";
import type { EventCause, EventGroupDraft } from "../../domain/timeline.js";
import { destroyCardsWithEvents } from "../effects/destroy.js";
import { GameRuleError } from "../errors.js";
import { cardEventReference, createEventGroup } from "../timeline.js";
import type { RuleContext } from "./context.js";

// Both placements keep the field occurrence, including its position, materials and active modifiers.
export function transferControl(state: PlayingGameState, playerId: PlayerId, fromZoneIndex: number,
  zoneIndex: number, cause: EventCause, grant?: TemporaryControl | "permanent" | { endedControl: TemporaryControl }): {
    players: Record<PlayerId, PlayerState>;
    group: EventGroupDraft;
  } {
  const from = getOpponentPlayerId(playerId);
  const sender = state.players[from];
  const receiver = state.players[playerId];
  const card = monsterAt(sender, fromZoneIndex);
  if (!card || !emptyMainMonsterIndices(receiver).includes(zoneIndex))
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected a monster and an empty main zone");
  const { temporaryControl, ...monster } = card;
  const ended = typeof grant === "object" && "endedControl" in grant;
  const term = grant === "permanent" ? undefined : ended ? grant.endedControl : grant ?? temporaryControl;
  if (!grant && !term) throw Error("Missing control term");
  const players = { ...state.players,
    [from]: withMonsterAt(sender, fromZoneIndex, null),
    [playerId]: withMonsterAt(receiver, zoneIndex, grant && grant !== "permanent" && !ended ? { ...monster, temporaryControl: grant } : monster) };
  const group = createEventGroup([{ type: "monster_control_changed", playerId, fromZoneIndex, zoneIndex,
    card: cardEventReference(card), position: card.position, cause, ...(term && { term }),
    reason: !term ? "permanent" : ended ? "banish_return" : grant ? "effect" :
      term.lifetime.type === "while_targeted" ? "link_lost" :
      term.lifetime.type === "until_turn_end" ? "turn_end" : "end_phase" }]);
  return { players, group };
}

// A required transfer without a receiving slot destroys the monster where it still is.
export function destroyForMissingControlZone(context: Pick<RuleContext, "cardsById"> | undefined, state: PlayingGameState, playerId: PlayerId, zoneIndex: number) {
  const card = monsterAt(state.players[playerId], zoneIndex);
  if (!card) throw Error("Missing monster for failed control transfer");
  return destroyCardsWithEvents(state.players, [{ card, playerId, zone: "monster_zone", zoneIndex }],
    { source: "rule", rule: "control_zone_unavailable", playerId, turnNumber: state.turnNumber }, context);
}

export function returnLinkedControl(state: PlayingGameState, playerId: PlayerId, fromZoneIndex: number,
  groups: EventGroupDraft[], context?: Pick<RuleContext, "cardsById">) {
  const receiver = getOpponentPlayerId(playerId);
  const [zone] = emptyMainMonsterIndices(state.players[receiver]);
  const cause = { source: "rule", rule: "control_link_lost", playerId, turnNumber: state.turnNumber } as const;
  if (zone === undefined) {
    const destroyed = destroyForMissingControlZone(context, state, playerId, fromZoneIndex);
    groups.push(...destroyed.eventGroups);
    return destroyed.value;
  }
  const returned = transferControl(state, receiver, fromZoneIndex, zone, cause);
  groups.push(returned.group);
  return returned.players;
}
