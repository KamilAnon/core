import { blocksResolution } from "./spell-trap-immunity.js";
import type { PendingEffectResolution } from "../../domain/pending-effect.js";
import type { StatAmounts } from "../../domain/stat-result.js";
import type { ResolutionAction, ResolutionSegment } from "../../domain/card.js";
import type { ChainReference } from "../../domain/chain.js";
import { liveStatDropShortfall, liveMonsterStatInputs, captureMonsterStats, hasActionStats, readLocatedMonsterStat, statAmount, readMonsterStat, statReadTarget } from "../../domain/monster-stat.js";
import { suppressesStatsOf, statZoneDependencies } from "../../domain/stat-zone-count.js";
import { locateMonsterObject, monsterSlots, withMonsterAt } from "../../domain/monster-zones.js";
import type { MonsterInstance, PlayingGameState } from "../../domain/state.js";
import type { TimingPoint, DomainEventDraft, EventCause, OperationResult } from "../../domain/timeline.js";
import { currentLevel, leveledMonster } from "../materials/level.js";
import { GameRuleError } from "../errors.js";
import type { RuleContext } from "../rules/context.js";
import { getMonsterCardDefinition, replacePlayer } from "../rules/shared.js";
import { cardEventReference, createEventGroup, createOperationResult } from "../timeline.js";
import { eligibleSummons, type summonBatch } from "../summon-success.js";
import type { EffectCardSelectionReference } from "./card-selection.js";
import type { EffectTargetsById } from "./target.js";

export function groupStatHosts(context: Pick<RuleContext, "cardsById">, state: PlayingGameState,
  activatingPlayerId: 0 | 1, action: Extract<ResolutionAction, { actionType: "modify_monster_stat" }>,
  summons?: ReturnType<typeof summonBatch>, payments?: PendingEffectResolution["paidCards"],
  selections?: ReadonlyMap<number, readonly EffectCardSelectionReference[]>) {
  if (action.source.type === "selection") {
    return (selections?.get(action.source.selectionID) ?? []).flatMap(({ card, zone, zoneIndex, playerId }) =>
      zone === "monster_zone" && hasActionStats(context.cardsById.get(card.definitionId), action)
        ? [{ card: cardEventReference(card), zone, zoneIndex, playerId }] : []);
  }
  if (action.source.type === "counter_payment_hosts") {
    const { costID } = action.source;
    return (payments ?? []).flatMap(payment => {
      if (payment.costID !== costID) return [];
      const host = locateMonsterObject(state.players, payment.card);
      if (!host || host.monster.position === "face_down_defense" ||
          !hasActionStats(context.cardsById.get(host.monster.definitionId), action)) return [];
      return [{ card: payment.card, zone: "monster_zone" as const, zoneIndex: host.zoneIndex, playerId: host.playerId }];
    });
  }
  if (action.source.type === "triggering_summons") {
    if (!summons) throw Error("Missing triggering summon group");
    return eligibleSummons(context, state.players, activatingPlayerId, summons)
      .filter(({ card }) => card.position !== "face_down_defense" && hasActionStats(context.cardsById.get(card.definitionId), action))
      .map(({ card, ...location }) => ({ card: cardEventReference(card), ...location }));
  }
  if (action.source.type !== "opponent_face_up_monsters") return undefined;
  const playerId = activatingPlayerId === 0 ? 1 as const : 0 as const;
  return monsterSlots(state.players[playerId]).flatMap((monster, zoneIndex) =>
    monster && monster.position !== "face_down_defense" && hasActionStats(context.cardsById.get(monster.definitionId), action)
      ? [{ card: cardEventReference(monster), zone: "monster_zone" as const, zoneIndex, playerId }] : []);
}

export function modifyMonsterStat(
  context: Pick<RuleContext, "cardsById">, state: PlayingGameState,
  action: Extract<ResolutionAction, { actionType: "modify_monster_stat" }>,
  targets: EffectTargetsById, cause: Extract<EventCause, { source: "effect_resolution" }>,
  resolution: readonly ResolutionSegment[], activation: ChainReference, actionPath: readonly [number, number],
  battleMonster?: typeof cause.sourceCard, statAmounts?: StatAmounts, summons?: ReturnType<typeof summonBatch>,
  payments?: PendingEffectResolution["paidCards"], battlePair?: ReturnType<typeof import("../battle-participant.js").battlePairAt>,
  selections?: ReadonlyMap<number, readonly EffectCardSelectionReference[]>,
): OperationResult<PlayingGameState> {
  const targetId = action.source.type === "target" ? action.source.targetID : undefined;
  const attribution = targetId === undefined ? {} : { targetId };
  const host = action.source.type === "controller_battle_monster" || action.source.type === "declared_attack_target" ? battleMonster : cause.sourceCard;
  if (action.source.type === "battle_pair" && !battlePair) throw Error("Missing bound battle pair");
  const group = action.source.type === "battle_pair" ? battlePair : groupStatHosts(context, state, cause.activatingPlayerId, action, summons, payments, selections);
  if (group?.length === 0) return createOperationResult(state, [createEventGroup([{
    type: "effect_not_applied", cause, actionType: action.actionType, statFailure: { actionPath }, reason: "no_eligible_cards",
  }])]);
  const selected = group ?? (targetId === undefined ? host && [{ zone: "monster_zone", card: host }] : targets.get(targetId));
  if (!selected?.length || selected.some(t => t.zone !== "monster_zone"))
    throw new GameRuleError("INVALID_EFFECT_TARGET", "Stat change requires monster targets");
  const read = statReadTarget(action);
  const from = read && targets.get(read.targetID)?.[0];
  if (read && from?.zone !== "monster_zone") throw new GameRuleError("INVALID_EFFECT_TARGET", "Missing stat read target");
  const amount = statAmount(action);
  const battle = state.battleContinuation;
  const opponent = action.source.type !== "battle_pair" && amount?.type === "battle_opponent_atk" && battle?.target.type === "monster"
    ? battle.playerId === cause.activatingPlayerId ? battle.target.card : battle.attacker : undefined;
  const reading = amount?.type === "effect_source_atk"
    ? readMonsterStat(context.cardsById, state.players, cause.sourceCard, "atk", "current", battle)
    : opponent ? readMonsterStat(context.cardsById, state.players, opponent, "atk", "current", battle)
    : read && from && readMonsterStat(context.cardsById, state.players, from.card, read.axis, read.purpose, battle);
  let externalValue = reading?.status === "value" ? reading.value : undefined;
  if (amount?.type === "controller_atk_sum") {
    const controller = cause.activatingPlayerId;
    externalValue = 0;
    for (const monster of monsterSlots(state.players[controller])) {
      if (!monster || monster.position === "face_down_defense") continue;
      const definition = leveledMonster(context, monster);
      if (!definition || currentLevel(monster, definition.level) > amount.maxLevel) continue;
      const atk = readLocatedMonsterStat(definition, monster, "atk", "current", context.cardsById,
        state.players, controller, state.battleContinuation);
      if (atk.status === "value") externalValue += atk.value;
    }
  }
  let players = state.players;
  const facts: DomainEventDraft[] = [];
  for (const target of selected) {
    // A group member can depend on another member's current stats.
    const inputs = group ? state.players : players;
    const partner = action.source.type === "battle_pair" ? selected.find(other => other !== target) : undefined;
    const partnerAtk = partner && readMonsterStat(context.cardsById, inputs, partner.card, "atk", "current", battle);
    const value = partnerAtk ?? reading;
    const readFailure = value && value.status !== "value" ?
      value.status === "missing" ? "target_missing" : "no_eligible_cards" : undefined;
    const located = locateMonsterObject(inputs, target.card);
    const definition = located && getMonsterCardDefinition(context, located.monster);
    if (!located || !definition || located.monster.position === "face_down_defense" || blocksResolution(context, located.monster, cause) ||
        !hasActionStats(definition, action) || readFailure ||
        liveStatDropShortfall(context.cardsById, inputs, target.card, action, "resolution",
          state.battleContinuation)) {
      facts.push({ type: "effect_not_applied", cause, actionType: action.actionType, ...attribution,
        statFailure: { actionPath, card: cardEventReference(target.card), ...(group && "zoneIndex" in target && { zoneIndex: target.zoneIndex }) },
        reason: !located ? targetId === undefined ? "source_missing" : "target_missing" :
          located.monster.position === "face_down_defense" ? "no_eligible_cards" : readFailure ?? "no_eligible_cards" });
      continue;
    }
    const { monster, playerId, zoneIndex } = located;
    if (amount?.type === "other_member_atk_sum") {
      externalValue = 0;
      for (const side of [0, 1] as const) {
        for (const other of monsterSlots(state.players[side])) {
          if (!other || other.position === "face_down_defense" || other.instanceId === monster.instanceId) continue;
          const member = getMonsterCardDefinition(context, other);
          if (!member.cardFields?.includes(amount.fieldId)) continue;
          const atk = readLocatedMonsterStat(member, other, "atk", "current", context.cardsById, state.players, side, battle);
          if (atk.status === "value") externalValue += atk.value;
        }
      }
    }
    const { modifiers, changes, synchro } = captureMonsterStats(definition, monster.statModifiers ?? [], action, resolution,
      { activation, actionPath }, state.turnNumber, cause.activatingPlayerId, liveMonsterStatInputs(context.cardsById, monster, inputs, playerId, state.battleContinuation),
      partnerAtk?.status === "value" ? partnerAtk.value : externalValue, statAmounts);
    players = replacePlayer(players, withMonsterAt(players[playerId], zoneIndex, { ...monster, ...synchro, statModifiers: modifiers }));
    for (const change of changes) facts.push({
      type: "monster_stat_applied", cause, card: cardEventReference(monster), playerId, zoneIndex, ...attribution, ...change,
    });
  }
  return createOperationResult({ ...state, players }, [createEventGroup(facts)]);
}

export function withoutNegatedStats(monster: MonsterInstance): MonsterInstance {
  // The procedure still happened, but this object cannot establish its original stats again.
  const { statModifiers = [], synchroMaterialCount: _basis, replacedSynchroOriginal: _replaced, ...host } = monster;
  const remaining = statModifiers.filter(m => !m.selfOnly);
  return remaining.length ? { ...host, statModifiers: remaining } : host;
}

export function clearNegatedStatModifiers(context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState, sourceId: number) {
  const suppresses = suppressesStatsOf(context.cardsById.get(sourceId));
  if (!suppresses) return state;
  const players = { ...state.players };
  for (const playerId of [0, 1] as const) {
    for (const [index, monster] of monsterSlots(players[playerId]).entries()) {
      if (!monster || monster.position === "face_down_defense" ||
          (!monster.synchroMaterialCount && !monster.statModifiers?.some(m => m.selfOnly)) ||
          !suppresses(context.cardsById.get(monster.definitionId))) continue;
      players[playerId] = withMonsterAt(players[playerId], index, withoutNegatedStats(monster));
    }
  }
  return { ...state, players };
}

/** A summon or flip can establish the same suppression as a resolved card. */
export function clearOnMonsterArrival(context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState, points: readonly TimingPoint[]) {
  if (!statZoneDependencies(context.cardsById).suppression) return state;
  for (const point of points) for (const group of point.eventGroups) for (const event of group.events) {
    if (event.type === "monster_normal_summoned" || event.type === "monster_special_summoned" ||
        event.type === "battle_position_changed" && event.from === "face_down_defense")
      state = clearNegatedStatModifiers(context, state, event.card.definitionId);
  }
  return state;
}
