import { isInitialExtraDeckMonster } from "../../domain/card.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import { emptyMainMonsterIndices, extraMonsterSlot, linkedExtraDeckIndices } from "../../domain/monster-zones.js";
import type { PendulumSummonInput } from "../../domain/input.js";
import type { CardInState } from "../../domain/card-filter.js";
import type { PendingSummon, PlayingGameState } from "../../domain/state.js";
import { matchesCandidateFilter } from "../card-filter.js";
import { reserveSummonCard, withSummonOrigin } from "../card-movement.js";
import { getSpecialSummonSourceEligibility, summonGroup } from "../effects/special-summon.js";
import { getPlayerActionPermission } from "../player-influences.js";
import { currentPendulumScale } from "../pendulum-zone.js";
import { GameRuleError } from "../errors.js";
import type { RuleContext } from "./context.js";
import { phaseAllows } from "./phase-capabilities.js";
import { continueCurrentPhase } from "./shared.js";

type Attempt = Extract<PendingSummon, { method: "pendulum_summon" }>;

export function pendulumOptions(context: RuleContext, state: PlayingGameState): PendulumSummonInput[] {
  const playerId = state.activePlayerId;
  if (state.priorityPlayerId !== playerId || !phaseAllows(state.phase, "summon") ||
      !getPlayerActionPermission(state, { performingPlayerId: playerId, actionType: "pendulum_summon" }).allowed) return [];
  const player = state.players[playerId];
  const ordinary = state.pendulumSummonTurn !== state.turnNumber;
  const grant = player.currentInfluences.find(({ operation }) =>
    operation.type === "grant_additional_pendulum_summon")?.operation;
  const filter = state.additionalPendulumTurn !== state.turnNumber && grant?.type === "grant_additional_pendulum_summon"
    ? grant.filter : undefined;
  if (!ordinary && !filter) return [];
  function scale(index: number) {
    const card = player.spellTrapZone[index];
    return card?.pendulumZone === "resolved" ? currentPendulumScale(player.spellTrapZone, index, context.cardsById) : undefined;
  }
  const left = scale(0), right = scale(4);
  if (left === undefined || right === undefined) return [];
  const minimum = Math.min(left, right), maximum = Math.max(left, right);
  const options: PendulumSummonInput[] = [];
  const handZones = emptyMainMonsterIndices(player);
  const extraZones = linkedExtraDeckIndices(state.players, playerId, context.cardsById);
  function choicesFor(target: CardInState) {
    const definition = context.cardsById.get(target.card.definitionId);
    if (definition?.cardType !== "monster" || definition.token || !(definition.monsterTraits.includes("normal") ||
          (target.zone === "hand" && definition.monsterTraits.includes("effect"))) ||
        definition.monsterTraits.includes("special_summon_only") ||
        (target.zone === "hand" ? isInitialExtraDeckMonster(definition) :
          !definition.monsterTraits.includes("pendulum") || definition.monsterTraits.length !== 2) ||
        definition.level === undefined || definition.level <= minimum || definition.level >= maximum) return [];
    const result = getSpecialSummonSourceEligibility(context, state, playerId, target, "special_summon");
    if (!result.allowed) return [];
    const additional = !!filter && matchesCandidateFilter(context, playerId, filter, target, state);
    if (!ordinary && !additional) return [];
    return (target.zone === "hand" ? handZones : extraZones).flatMap(zoneIndex => (["attack", "face_up_defense"] as const).map(position =>
      ({ member: { target: cardObjectIdOf(target.card), zoneIndex, position }, additional })));
  }
  const placements = player.hand.map((card, zoneIndex) => choicesFor({ playerId, zone: "hand", card, zoneIndex }));
  for (const [zoneIndex, { card, presentation }] of (player.extraDeck ?? []).entries()) {
    if (presentation === "face_up")
      placements.push(choicesFor({ playerId, zone: "extra_deck", card, zoneIndex, extraDeckPresentation: presentation }));
  }
  function extend(start: number, selected: PendulumSummonInput["members"], eligible: boolean) {
    for (let i = start; i < placements.length; i++) {
      for (const { member: choice, additional } of placements[i]!) {
        if (selected.some(member => member.zoneIndex === choice.zoneIndex ||
            (extraMonsterSlot(member.zoneIndex) && extraMonsterSlot(choice.zoneIndex)))) continue;
        const members = [...selected, choice];
        if (ordinary) options.push({ type: "pendulum_summon", playerId, members });
        if (eligible && additional) options.push({ type: "pendulum_summon", playerId, members, additionalPendulum: true });
        extend(i + 1, members, eligible && additional);
      }
    }
  }
  extend(0, [], true);
  return options;
}

export function beginPendulum(context: RuleContext, state: PlayingGameState, input: PendulumSummonInput) {
  const { playerId, members } = input;
  if (!pendulumOptions(context, state).some(option => option.playerId === playerId &&
      option.additionalPendulum === input.additionalPendulum &&
      option.members.length === members.length && option.members.every((m, i) =>
        isSameCardObject(m.target, members[i]!.target) && m.position === members[i]!.position && m.zoneIndex === members[i]!.zoneIndex)))
    throw new GameRuleError("SPECIAL_SUMMON_PROCEDURE_NOT_AVAILABLE", "Invalid Pendulum Summon");
  const { hand, extraDeck = [] } = state.players[playerId];
  const attempt: Attempt = { method: "pendulum_summon",
    ...(input.additionalPendulum && { additionalPendulum: true }), members: members.map(({ target, zoneIndex, position }) => {
    const handIndex = hand.findIndex(c => isSameCardObject(c, target));
    if (handIndex >= 0) return { card: hand[handIndex]!, sourceZone: "hand", sourceIndex: handIndex, zoneIndex, position };
    const sourceIndex = extraDeck.findIndex(e => isSameCardObject(e.card, target));
    return { card: extraDeck[sourceIndex]!.card, sourceZone: "extra_deck", sourceIndex, zoneIndex, position };
  }) };
  // Members follow source order within each zone, so reserve from the end and restore in ascending order.
  const players = attempt.members.reduceRight((p, m) => reserveSummonCard(p, playerId, m.sourceIndex, m.sourceZone), state.players);
  const spent = input.additionalPendulum ? { additionalPendulumTurn: state.turnNumber } : { pendulumSummonTurn: state.turnNumber };
  return { prepared: { ...state, players, ...spent }, attempt };
}

export function pendulumOrigins(state: PlayingGameState, attempt: Attempt) {
  const playerId = state.activePlayerId;
  let players = state.players;
  const placements = attempt.members.map(({ card, sourceZone, sourceIndex, zoneIndex, position }) => {
    const origin = withSummonOrigin(players, playerId, card, sourceIndex, sourceZone);
    players = origin.players;
    return { target: { card, zone: sourceZone, playerId, zoneIndex: origin.zoneIndex },
      receivingPlayerId: playerId, zoneIndex, position };
  });
  return { players, placements };
}

export function completePendulum(state: PlayingGameState, attempt: Attempt) {
  const { players, placements } = pendulumOrigins(state, attempt);
  const playerId = state.activePlayerId;
  const result = summonGroup({ ...state, players }, playerId, placements,
    { inputType: "pendulum_summon", playerId }, "pendulum_summon", attempt.additionalPendulum);
  return { ...result, value: continueCurrentPhase(result.value, result.value.players) };
}
