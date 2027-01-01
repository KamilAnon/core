import { cardObjectIdOf, type CardObjectId } from "../../domain/card-object.js";
import { emptyMainMonsterIndices, mainMonsterSlotCount, monsterAt, withMonsterAt } from "../../domain/monster-zones.js";
import { GameRuleError } from "../errors.js";
import { sameHistoryIdentity } from "../history-binding.js";
import { getOpponentPlayerId, type BanishedCard, type PlayingGameState } from "../../domain/state.js";
import type { EventCause, EventGroupDraft } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import { allowedByPresence } from "../effects/presence.js";
import { routeCardsToOwnersGraveyards } from "../graveyard.js";
import { conflictsWithFaceUpName } from "./unique-face-up-name.js";
import { monsterCountAllowance } from "./continuous-influence.js";
import type { RuleContext } from "./context.js";
import { destroyForMissingControlZone, transferControl } from "./control-transfer.js";
import { createEventGroup } from "../timeline.js";

/** Match the graveyard trigger only to the immediately preceding field occurrence. */
export function reservedByDepartedSource(state: PlayingGameState, source: CardObjectId) {
  const ids = new Set<string>();
  for (const player of Object.values(state.players)) {
    for (const entry of player.banishedCards) {
      const reservation = entry.endPhaseReturn?.reservation;
      const prior = reservation && "source" in reservation && reservation.source;
      if (prior && prior.instanceId === source.instanceId && prior.zoneVersion + 1 === source.zoneVersion)
        ids.add(entry.card.instanceId);
    }
  }
  return ids;
}

export function returnBanishedMonsters(context: RuleContext, state: PlayingGameState, cause: EventCause,
  immediate?: { ids: ReadonlySet<string>; chooseZone: () => number | undefined }) {
  const { banishedReturns = [], ...initial } = state;
  type Choice = typeof banishedReturns[number];
  let answerIndex = 0;
  let players = state.players;
  const eventGroups: EventGroupDraft[] = [];
  const groups = new Map<string | BanishedCard, BanishedCard[]>();
  for (const owner of Object.values(players)) {
    for (const entry of owner.banishedCards) {
      const due = entry.endPhaseReturn;
      if (!due || (immediate ? !immediate.ids.has(entry.card.instanceId)
        : state.phase === "standby"
          ? !due.reservation || !("standbyPlayerId" in due.reservation) || due.reservation.standbyPlayerId !== state.activePlayerId
          : !!due.reservation || !!due.battlePhase !== (state.phase === "battle"))) continue;
      const key = due.returnGroup ?? entry;
      const group = groups.get(key) ?? [];
      group.push(entry);
      groups.set(key, group);
    }
  }
  for (const [key, group] of groups) {
    // Bind placements against the pre-return board. A pending answer commits no moves.
    const placements = new Map<BanishedCard, number>();
    const before = typeof key === "string" ? { ...initial, players } : initial;
    for (const playerId of [state.activePlayerId, getOpponentPlayerId(state.activePlayerId)]) {
      const eligible = group.filter(entry => {
        const due = entry.endPhaseReturn!;
        if (due.playerId !== playerId) return false;
        if (due.position !== "face_down_defense" && conflictsWithFaceUpName(context, before, entry.card, playerId))
          return false;
        const owner = before.players[entry.card.ownerId];
        return due.position === "face_down_defense" || context.cardsById.get(entry.card.definitionId)?.cardType !== "monster" ||
          allowedByPresence(context, before, playerId, [{ card: entry.card, playerId: owner.id,
            zone: "banished", zoneIndex: owner.banishedCards.indexOf(entry) }]).length > 0;
      });
      const fixed = eligible[0]?.endPhaseReturn?.reservation;
      if (fixed) {
        // The standby lock belongs to this entry and is released by its move.
        const player = players[playerId];
        if ("standbyPlayerId" in fixed
          ? fixed.zoneIndex < mainMonsterSlotCount(player) && monsterAt(player, fixed.zoneIndex) === null
          : emptyMainMonsterIndices(player).includes(fixed.zoneIndex))
          placements.set(eligible[0]!, fixed.zoneIndex);
        continue;
      }
      const slots = [...emptyMainMonsterIndices(players[playerId])];
      if (!eligible.length || !slots.length) continue;
      // Restrict the number of placements, never which main zones may be chosen.
      let remaining = typeof key === "string" ? monsterCountAllowance(context, before, playerId) : slots.length;
      while (eligible.length && slots.length && remaining > 0) {
        remaining--;
        const options = eligible.flatMap(entry => slots.map(zoneIndex => ({
          type: "return_banished" as const, playerId, zoneIndex, turnNumber: state.turnNumber,
          ownerId: entry.card.ownerId, banishedIndex: state.players[entry.card.ownerId].banishedCards.indexOf(entry),
        })));
        let selected = options[0]!;
        if (immediate && options.length > 1) {
          // Immediate returns consume a zone choice within the resolving chain link.
          const zone = immediate.chooseZone();
          if (zone === undefined) return { options, eventGroups: [], value: { ...initial, players } };
          const placement = options.find(option => option.zoneIndex === zone);
          if (!placement) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Invalid immediate return zone");
          selected = placement;
        } else if (typeof key === "string" && options.length > 1) {
          const answer = banishedReturns[answerIndex++];
          if (!answer) return { options, eventGroups: [], value: { ...state, banishedReturns, priorityPlayerId: playerId } };
          if (!options.some(option => sameHistoryIdentity(option, answer)))
            throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Invalid temporary return placement");
          selected = answer;
        }
        const entry = state.players[selected.ownerId].banishedCards[selected.banishedIndex]!;
        placements.set(entry, selected.zoneIndex);
        eligible.splice(eligible.indexOf(entry), 1);
        slots.splice(slots.indexOf(selected.zoneIndex), 1);
      }
    }
    const moves = [];
    const cleanup: EventGroupDraft[] = [];
    for (const entry of group) {
      const owner = players[entry.card.ownerId];
      const { playerId, position, normalSummonProvenance, specialSummoned, specialSummonedFrom, linkSummonedFrom } = entry.endPhaseReturn!;
      const from = { playerId: owner.id, zone: "banished" as const,
        zoneIndex: players[owner.id].banishedCards.indexOf(entry) };
      const definition = context.cardsById.get(entry.card.definitionId);
      const zoneIndex = placements.get(entry);
      const { endedControl } = entry.endPhaseReturn!;
      // Lock both players' choices before committing either move.
      let controlZone: number | undefined;
      if (endedControl && zoneIndex !== undefined && definition?.cardType !== "trap") {
        const receiver = endedControl.returnTo;
        const slots = emptyMainMonsterIndices(players[receiver]);
        controlZone = slots[0];
        if (slots.length > 1) {
          const options = slots.map(index => ({ type: "return_banished" as const, playerId: receiver, zoneIndex: index,
            turnNumber: state.turnNumber, ownerId: owner.id, banishedIndex: state.players[owner.id].banishedCards.indexOf(entry) }));
          if (immediate) {
            controlZone = immediate.chooseZone();
            if (controlZone === undefined) return { options, eventGroups: [], value: { ...initial, players } };
          } else {
            const answer = banishedReturns[answerIndex++];
            if (!answer) return { options, eventGroups: [], value: { ...state, banishedReturns, priorityPlayerId: receiver } };
            if (!options.some(option => sameHistoryIdentity(option, answer)))
              throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Invalid control return placement");
            controlZone = answer.zoneIndex;
          }
        }
      }
      const result = moveCardObject(players, { ...from, objectId: cardObjectIdOf(entry.card) },
        zoneIndex === undefined
          ? { playerId: owner.id, zone: "graveyard", zoneIndex: players[owner.id].graveyard.length }
          : { playerId, zone: "monster_zone", zoneIndex, position,
              ...(specialSummoned && { specialSummoned }),
              ...(specialSummonedFrom && { specialSummonedFrom }),
              ...(linkSummonedFrom && { linkSummonedFrom }),
              ...(normalSummonProvenance && { normalSummonProvenance }) });
      players = result.players;
      if (immediate && zoneIndex !== undefined) {
        const player = players[playerId];
        const returned = monsterAt(player, zoneIndex)!;
        players = { ...players, [playerId]: withMonsterAt(player, zoneIndex, {
          ...returned, manualPositionStart: {
            summons: state.summonedMonsterIdsThisTurn.length,
            attacks: state.attackedMonsterIds.length,
            changes: state.positionChangedMonsterIdsThisTurn.length,
          },
        }) };
      }
      moves.push(cardMovedEvent({
        movement: result.movement, cause, method: "move", movementCause: "rule",
      }));
      // The monster form ended on banishment. Returning is not a new summon.
      if (zoneIndex !== undefined && definition?.cardType === "trap") {
        const sent = routeCardsToOwnersGraveyards(players, [{
          card: result.movement.toObject.card, previousControllerId: playerId,
          previousZone: "monster_zone", previousZoneIndex: zoneIndex,
        }], cause, { method: "move", cause: "rule" }, context);
        players = sent.value;
        cleanup.push(...sent.eventGroups);
      } else if (zoneIndex !== undefined && endedControl) {
        if (controlZone === undefined) {
          const destroyed = destroyForMissingControlZone(context, { ...initial, players }, playerId, zoneIndex);
          players = destroyed.value;
          cleanup.push(...destroyed.eventGroups);
        } else {
          const returned = transferControl({ ...initial, players }, endedControl.returnTo, zoneIndex, controlZone, cause, { endedControl });
          players = returned.players;
          cleanup.push(returned.group);
        }
      }
    }
    eventGroups.push(createEventGroup(moves), ...cleanup);
  }
  if (answerIndex !== banishedReturns.length)
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No further temporary return");
  return { options: [] as Choice[], value: { ...initial, players,
    priorityPlayerId: state.banishedReturns ? state.activePlayerId : state.priorityPlayerId }, eventGroups };
}
