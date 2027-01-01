import { controlChangeProhibitions } from "../rules/continuous-influence.js";
import type { CardInstanceId } from "../../domain/card-object.js";
import type { ResolutionEffectAction } from "../../domain/input.js";
import { emptyMainMonsterIndices, monsterSlots, withMonsterAt } from "../../domain/monster-zones.js";
import { getOpponentPlayerId, type PlayerId, type Players, type PlayingGameState } from "../../domain/state.js";
import type { EventCause, EventGroupDraft } from "../../domain/timeline.js";
import type { RuleContext } from "../rules/context.js";
import { blocksSpellTrapResolution } from "./spell-trap-immunity.js";
import { GameRuleError } from "../errors.js";
import { cardEventReference, createEventGroup } from "../timeline.js";

function offers(context: RuleContext, state: PlayingGameState, id: PlayerId) {
  const player = state.players[id];
  const blocked = controlChangeProhibitions(context, state, id);
  return monsterSlots(player).flatMap((card, fromZoneIndex) => {
    if (!card || blocked.has(card.instanceId)) return [];
    const zones = emptyMainMonsterIndices(player, [card]);
    return zones.length ? [{ card, fromZoneIndex, zones }] : [];
  });
}

export function canExchange(context: RuleContext, state: PlayingGameState) {
  return Object.values(state.players).every(player => offers(context, state, player.id).length);
}

function invalid(): never {
  throw new GameRuleError("INVALID_EFFECT_SELECTION", "Choose one monster per side and two legal destinations");
}

type ExchangeResult =
  | {
      status: "done"; players: Players; consumed: number; group: EventGroupDraft;
      chooser?: never; state?: never; options?: never; exchangeSources?: never;
    }
  | {
      status: "choice"; chooser: PlayerId; players?: never; consumed?: never; group?: never;
    } & (
      | { state: PlayingGameState; exchangeSources?: never;
          options: { type: "choose_cards"; selectionID: number; cardInstanceIds: CardInstanceId[] }[][] }
      | { state?: never; exchangeSources: { playerId: PlayerId; zoneIndex: number }[];
          options: { type: "choose_zone"; zone: "monster_zone"; zoneIndex: number }[][] }
    );

export function exchangeControl(context: RuleContext, state: PlayingGameState, actor: PlayerId, cause: EventCause,
  answers: readonly ResolutionEffectAction[], preview: boolean): ExchangeResult {
  const other = getOpponentPlayerId(actor);
  const sides = [actor, other];
  if (!canExchange(context, state)) return { status: "done" as const, players: state.players, consumed: 0,
    group: createEventGroup([{ type: "effect_not_applied", actionType: "exchange_control", reason: "no_eligible_cards", cause }]) };
  const chosen: ReturnType<typeof offers> = [];
  for (const [index, id] of sides.entries()) {
    const candidates = offers(context, state, id);
    const answer = answers[index];
    if (!answer && preview) return { status: "choice" as const, chooser: id, state,
      options: candidates.map(({ card }) => [{ type: "choose_cards" as const, selectionID: index, cardInstanceIds: [card.instanceId] }]) };
    if (answer?.type !== "choose_cards" || answer.selectionID !== index || answer.cardInstanceIds.length !== 1 || answer.zoneVersions) invalid();
    chosen.push(candidates.find(c => c.card.instanceId === answer.cardInstanceIds[0]) ?? invalid());
  }
  // Both choices stand even when immunity prevents the entire exchange.
  if (chosen.some(({ card }) => blocksSpellTrapResolution(context, card, cause))) {
    return { status: "done", players: state.players, consumed: chosen.length,
      group: createEventGroup([{ type: "effect_not_applied", actionType: "exchange_control", reason: "no_eligible_cards", cause }]) };
  }
  const zone = (zoneIndex: number) => ({ type: "choose_zone" as const, zone: "monster_zone" as const, zoneIndex });
  // Destinations are ordered by receiving player, starting with the activator.
  if (!answers[2] && preview) return { status: "choice" as const, chooser: actor,
    exchangeSources: chosen.map(({ fromZoneIndex }, index) => ({ playerId: sides[index]!, zoneIndex: fromZoneIndex })),
    options: chosen[0]!.zones.flatMap(a => chosen[1]!.zones.map(b => [zone(a), zone(b)])) };
  const players = { ...state.players };
  const group = createEventGroup(sides.map((playerId, index) => {
    const answer = answers[2 + index];
    const outgoing = chosen[index]!;
    if (answer?.type !== "choose_zone" || answer.zone !== "monster_zone" || !outgoing.zones.includes(answer.zoneIndex)) invalid();
    const { card, fromZoneIndex } = chosen[1 - index]!;
    const cleared = withMonsterAt(players[playerId], outgoing.fromZoneIndex, null);
    players[playerId] = withMonsterAt(cleared, answer.zoneIndex, { ...card, manualPositionLocked: true });
    return { type: "monster_control_changed", playerId, fromZoneIndex, zoneIndex: answer.zoneIndex,
      card: cardEventReference(card), position: card.position, reason: "exchange", cause };
  }));
  return { status: "done" as const, players, group, consumed: 4 };
}
