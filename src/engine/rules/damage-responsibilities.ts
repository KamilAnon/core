import { matchesMonsterFilter } from "../card-filter.js";
import { returnsToExtraDeck } from "../effects/source-return-planning.js";
import { shuffleDeck } from "../deck-shuffle.js";
import { freezeHostEquipment } from "../battle-participant.js";
import { destructionSubstitutes } from "../effects/counter-replacement.js";
import { hasMonsterStat, liveMonsterStatInputs, currentMonsterStat, originalMonsterStat } from "../../domain/monster-stat.js";
import { monsterSlots, withMonsterAt, withMonsterPosition } from "../../domain/monster-zones.js";
import { controllerGrantsPiercing, controllerPreventsBattleDamage, raceDoublesDefenseDamage, racePreventsBattleDamage } from "./continuous-battle-damage.js";
import { equipGrantsPiercing, settleEquipment } from "../equip.js";
import { gainsPiercingEffect, activeMonsterSources, currentMonsterName, faceUpMonsterRace, hasContinuousInfluence, hasFieldProtection } from "./continuous-influence.js";
import { cardObjectIdOf, type CardObjectId, isSameCardObject } from "../../domain/card-object.js";
import type { DamageContinuation } from "../../domain/damage-step.js";
import type { PlayingGameState, PlayerId } from "../../domain/state.js";
import { replaceWithGuard } from "../effects/remove-all-counters.js";
import type { DomainEventDraft, EventCause, OperationResult } from "../../domain/timeline.js";
import { createEventGroup, createOperationResult } from "../timeline.js";

export function damageBattleCause(damage: DamageContinuation): EventCause {
  return { source: "battle", declaration: damage.declaration, playerId: damage.playerId };
}
export function currentDamageMonster(state: PlayingGameState, playerId: PlayerId, object: DamageContinuation["attacker"]) {
  return monsterSlots(state.players[playerId]).find(card => card !== null && isSameCardObject(card, object)) ?? undefined;
}
/** Freeze the actual objects at this boundary; before-calculation calls precede the automatic flip. */
export function freezeCurrentDamageCombatants(state: PlayingGameState, damage = state.battleContinuation, calculationContext?: Pick<RuleContext, "cardsById">) {
  if (damage === undefined) return undefined;
  const freeze = (playerId: PlayerId, object: DamageContinuation["attacker"]) => {
    const card = currentDamageMonster(state, playerId, object);
    if (!card) return undefined;
    const zoneIndex = monsterSlots(state.players[playerId]).indexOf(card);
    const normal = calculationContext && matchesMonsterFilter(calculationContext, playerId,
      { anyOf: [{ allOf: [{ type: "monster_trait", trait: "normal", negated: false }] }] },
      { card, playerId, zoneIndex }, state);
    return { ...(normal && { normalMonster: true as const }), ...freezeHostEquipment(state, card), card: { instanceId: card.instanceId, zoneVersion: card.zoneVersion,
      definitionId: card.definitionId, ownerId: card.ownerId }, controllerId: playerId,
      zoneIndex, position: card.position };
  };
  const attacker = freeze(damage.playerId, damage.attacker);
  if (attacker?.position !== "attack") return undefined;
  if (damage.target.type === "player") return { attacker, target: damage.target };
  const target = freeze(damage.target.playerId, damage.target.card);
  return target === undefined ? undefined : { attacker, target: { type: "monster" as const, ...target } };
}
/** Automatic entry responsibility: no response can precede this flip. */
export function flipBattleTarget(state: PlayingGameState, damage: DamageContinuation): OperationResult<PlayingGameState> {
  if (damage.timing !== "before_calculation" || damage.target.type !== "monster") return createOperationResult(state);
  const target = currentDamageMonster(state, damage.target.playerId, damage.target.card);
  if (target?.position !== "face_down_defense") return createOperationResult(state);
  const player = state.players[damage.target.playerId];
  const zoneIndex = monsterSlots(player).indexOf(target);
  const updated = withMonsterPosition(player, zoneIndex, target, "face_up_defense");
  return createOperationResult({ ...state, players: { ...state.players, [player.id]: updated } },
    [createEventGroup([{ type: "battle_position_changed", cause: damageBattleCause(damage), card: {
      instanceId: target.instanceId, zoneVersion: target.zoneVersion, definitionId: target.definitionId, ownerId: target.ownerId },
      playerId: player.id, zoneIndex, from: "face_down_defense", to: "face_up_defense", reason: "battle_flip" }])]);
}

import type { BattleCalculation } from "../../domain/damage-step.js";
import type { GameState } from "../../domain/state.js";
import type { RuleContext } from "./context.js";
import { getMonsterCardDefinition, finishForZeroLifePoints, replacePlayer } from "./shared.js";
import { damagePlayerWithEvent } from "../effects/damage.js";

export function hasActiveBattleEffect(context: Pick<RuleContext, "cardsById">, state: PlayingGameState,
  playerId: PlayerId, card: CardObjectId): boolean {
  for (const { source } of activeMonsterSources(context, state, playerId))
    if (isSameCardObject(source, card)) return true;
  return false;
}

/** End entry follows battle movement even when calculation was skipped. */
export function applyDefenseAfterAttack(context: Pick<RuleContext, "cardsById">, state: PlayingGameState,
  damage: DamageContinuation): OperationResult<PlayingGameState> {
  const attacker = currentDamageMonster(state, damage.playerId, damage.attacker);
  if (damage.timing !== "end" || attacker?.position !== "attack" ||
      !getMonsterCardDefinition(context, attacker).defenseAfterAttack ||
      !hasActiveBattleEffect(context, state, damage.playerId, attacker)) return createOperationResult(state);
  const player = state.players[damage.playerId];
  const zoneIndex = monsterSlots(player).indexOf(attacker);
  const updated = withMonsterPosition(player, zoneIndex, attacker, "face_up_defense");
  return createOperationResult({ ...state, players: { ...state.players, [player.id]: updated } },
    [createEventGroup([{ type: "battle_position_changed", cause: damageBattleCause(damage),
      card: { instanceId: attacker.instanceId, zoneVersion: attacker.zoneVersion,
        definitionId: attacker.definitionId, ownerId: attacker.ownerId },
      playerId: player.id, zoneIndex, from: "attack", to: "face_up_defense", reason: "defense_after_attack" }])]);
}

export type MaterialAnswers = NonNullable<DamageContinuation["materialReplacement"]>["answers"];
export type BattleSubstitute = ReturnType<typeof battleSubstitutes>[number];
type MaterialOffer = { host: CardObjectId; playerId: PlayerId; effectId: number | undefined;
  substitutes: ReturnType<typeof battleSubstitutes> };

function battleSubstitutes(context: RuleContext, state: PlayingGameState, playerId: PlayerId, card: NonNullable<ReturnType<typeof currentDamageMonster>>) {
  // Combatants belong to opposite players, so the host is the only possible same-side victim.
  return [...destructionSubstitutes(context, state, playerId, card, new Set([card.instanceId]))];
}

/** One indivisible calculation; it never flips, moves or opens a window. */
export function calculateBattleDamage(context: RuleContext, state: PlayingGameState, damage: DamageContinuation,
  answers: MaterialAnswers = []):
  OperationResult<{ state: GameState; calculation: BattleCalculation; offers?: MaterialOffer[] }> {
  if (damage.timing !== "calculation" || damage.calculation.status !== "not_calculated")
    return createOperationResult({ state, calculation: damage.calculation });
  const cause = damageBattleCause(damage);
  const attacker = currentDamageMonster(state, damage.playerId, damage.attacker);
  const target = damage.target.type === "monster" ? currentDamageMonster(state, damage.target.playerId, damage.target.card) : undefined;
  const reason = attacker === undefined ? "attacker_missing" : attacker.position !== "attack" ? "attacker_not_in_attack_position"
    : damage.target.type === "monster" && target === undefined ? "target_missing" : undefined;
  if (reason !== undefined) return createOperationResult({ state, calculation: { status: "skipped", reason } },
    [createEventGroup([{ type: "battle_damage_calculation_skipped", declaration: damage.declaration, cause, reason }])]);
  const combatants = freezeCurrentDamageCombatants(state, damage, context)!;
  const attackerDefinition = getMonsterCardDefinition(context, attacker!);
  const compare = damage.comparison === "original" ? originalMonsterStat : currentMonsterStat;
  const attackerInputs = liveMonsterStatInputs(context.cardsById, attacker!, state.players, damage.playerId, damage);
  const attackerAtk = compare(attackerDefinition, "atk", attacker!.statModifiers, attackerInputs);
  const { piercingBattleDamage } = attackerDefinition;
  const activeEffects = (playerId: PlayerId, card: NonNullable<typeof attacker>) => {
    for (const entry of activeMonsterSources(context, state, playerId))
      if (entry.source === card) return entry.definition;
  };
  const pendingDestruction: Extract<BattleCalculation, { status: "calculated" }>["pendingDestruction"] = [];
  let inflicted: { playerId: PlayerId; amount: number } | null = null;
  let protectedState = state;
  const replacements: DomainEventDraft[] = [];
  const offers: MaterialOffer[] = [];
  const determine = (playerId: PlayerId, card: NonNullable<typeof attacker>,
    definition: typeof attackerDefinition, inputs: typeof attackerInputs, opponentAtk: number, opponentLevel: number | undefined) => {
    if (damage.protectedBattlePlayers) return;
    const threshold = definition.preventBattleDestructionAtOrAboveOpponentAtk;
    const levelThreshold = definition.preventBattleDestructionAtOrAboveOpponentLevel;
    const meetsThreshold = (threshold !== undefined && opponentAtk >= threshold) ||
      (levelThreshold !== undefined && opponentLevel !== undefined && opponentLevel >= levelThreshold);
    const effectsActive = () => [...activeMonsterSources(context, state, playerId)].some(entry => entry.source === card);
    if (meetsThreshold && effectsActive() || hasFieldProtection(context, state, card, "battle_destruction")) return;
    // One use belongs to the active source, shared by all its controller's eligible monsters.
    if (playerId !== state.activePlayerId && definition.cardFields?.length) {
      for (const entry of activeMonsterSources(context, protectedState, playerId)) {
        const protection = entry.definition.preventFirstBattleDestructionOnOpponentTurn;
        if (!protection || entry.source.battleProtectionUsedThisTurn || !definition.cardFields.includes(protection.fieldId)) continue;
        const player = withMonsterAt(protectedState.players[playerId], entry.zoneIndex,
          { ...entry.source, battleProtectionUsedThisTurn: true });
        protectedState = { ...protectedState, players: replacePlayer(protectedState.players, player) };
        return;
      }
    }
    const guard = replaceWithGuard(protectedState, card, cause);
    if (guard) {
      protectedState = guard.value;
      replacements.push(...guard.eventGroups.flatMap(group => group.events));
      return;
    }
    const replacement = definition.replaceBattleDestructionWithMaterial;
    const effectId = replacement && card.xyzMaterials?.length && effectsActive()
      ? replacement.effectId : undefined;
    const substitutes = battleSubstitutes(context, state, playerId, card);
    if (effectId !== undefined || substitutes.length) {
      const host = cardObjectIdOf(card);
      offers.push({ host, playerId, effectId, substitutes });
      if (answers.some(answer => isSameCardObject(answer.host, host) &&
          (answer.materialIndex !== null || answer.substitute))) return;
    }
    // Both panels use the same calculation boundary, even for simultaneous destruction
    // or a battle that compares original values instead of the current stats.
    const current = (axis: "atk" | "def") => currentMonsterStat(definition, axis, card.statModifiers, inputs);
    const name = currentMonsterName(context, state, playerId, card);
    const winner = playerId === damage.playerId ? target! : attacker!;
    const controller = playerId === damage.playerId ? damage.target.playerId : damage.playerId;
    const negateGraveIdentity = !card.otherEffectImmunity && hasContinuousInfluence(context, state, controller,
      op => op.type === "negate_grave_identity_after_battle" &&
        op.race === faceUpMonsterRace(context, state, getMonsterCardDefinition(context, winner), winner));
    pendingDestruction.push({
      ...(negateGraveIdentity && { negateGraveIdentity: true as const }),
      ...(name !== card.definitionId && { currentNameId: name }),
      current: { atk: current("atk"), ...(hasMonsterStat(definition, "def") && { def: current("def") }) },
      card: { instanceId: card.instanceId, zoneVersion: card.zoneVersion }, playerId, ownerId: card.ownerId });
  };
  let targetValue: number | undefined;
  const attackerEffects = activeEffects(damage.playerId, attacker!);
  if (target === undefined) {
    inflicted = { playerId: damage.target.playerId, amount:
      attackerEffects?.preventOpponentBattleDamage || controllerPreventsBattleDamage(context, state, damage.target.playerId) ? 0
      : attackerEffects?.doubleDirectBattleDamage || attackerEffects?.doubleOpponentBattleDamage ? attackerAtk * 2 : attackerAtk };
  } else {
    const definition = getMonsterCardDefinition(context, target);
    const targetInputs = liveMonsterStatInputs(context.cardsById, target, state.players, damage.target.playerId, damage);
    targetValue = compare(definition, target.position === "attack" ? "atk" : "def", target.statModifiers, targetInputs);
    // Destruction protection still checks the opponent's actual current ATK.
    const attackingPower = damage.comparison ? currentMonsterStat(attackerDefinition, "atk", attacker!.statModifiers, attackerInputs) : attackerAtk;
    const defendingPower = damage.comparison ? currentMonsterStat(definition, "atk", target.statModifiers, targetInputs) : targetValue;
    if (attackerAtk > targetValue) {
      determine(damage.target.playerId, target, definition, targetInputs, attackingPower, attackerDefinition.level);
      if (target.position === "attack" || (target.position === "face_up_defense" &&
          (((piercingBattleDamage || gainsPiercingEffect(context, state, damage.playerId, attacker!, attackerDefinition)) &&
            hasActiveBattleEffect(context, state, damage.playerId, damage.attacker)) ||
           equipGrantsPiercing(state, damage.attacker, context.cardsById) ||
           controllerGrantsPiercing(context, state, damage.playerId, attackerDefinition.race)))) {
        inflicted = { playerId: damage.target.playerId, amount: attackerAtk - targetValue };
      }
    } else if (attackerAtk < targetValue) {
      const difference = targetValue - attackerAtk;
      inflicted = { playerId: damage.playerId, amount: difference };
      if (target.position === "attack") determine(damage.playerId, attacker!, attackerDefinition, attackerInputs, defendingPower, definition.level);
    } else if (target.position === "attack" && attackerAtk > 0) {
      determine(damage.playerId, attacker!, attackerDefinition, attackerInputs, defendingPower, definition.level);
      determine(damage.target.playerId, target, definition, targetInputs, attackingPower, attackerDefinition.level);
    }
    if (inflicted !== null) {
      const attackerHurt = inflicted.playerId === damage.playerId;
      const targetEffects = activeEffects(damage.target.playerId, target);
      const source = attackerHurt ? attackerEffects : targetEffects;
      const opponent = attackerHurt ? targetEffects : attackerEffects;
      const race = attackerHurt ? attackerDefinition.race : definition.race;
      const doubled = opponent?.doubleOpponentBattleDamage || (attackerHurt && (targetEffects?.doubleBattleDamageWhenAttacked ||
        (target.position === "face_up_defense" && raceDoublesDefenseDamage(context, state, definition.race))));
      if (damage.protectedBattlePlayers?.includes(inflicted.playerId) || source?.preventOwnBattleDamage || opponent?.preventOpponentBattleDamage ||
          racePreventsBattleDamage(context, state, race) ||
          controllerPreventsBattleDamage(context, state, inflicted.playerId)) inflicted.amount = 0;
      else if (source?.halveOwnBattleDamage && !doubled) inflicted.amount = Math.round(inflicted.amount / 2);
      else if (doubled && !source?.halveOwnBattleDamage) inflicted.amount *= 2;
    }
  }
  const calculation: Extract<BattleCalculation, { status: "calculated" }> = { status: "calculated", combatants, attackerAtk,
    ...(damage.comparison && { comparison: damage.comparison }),
    ...(target === undefined ? {} : { targetValue: targetValue!, targetPosition: target.position === "attack" ? "attack" : "face_up_defense" }),
    damage: inflicted, pendingDestruction };
  const lp = inflicted === null ? createOperationResult(protectedState.players)
    : damagePlayerWithEvent(protectedState.players, inflicted.playerId, "self", inflicted.amount, cause, "battle");
  const finished = finishForZeroLifePoints(state, lp.value, cause);
  const groups = [createEventGroup([{ type: "battle_damage_calculated", declaration: damage.declaration, cause, result: calculation }, ...replacements]), ...lp.eventGroups];
  if (finished !== null) return createOperationResult({ state: finished.value, calculation, ...(offers.length ? { offers } : {}) }, [...groups, ...finished.eventGroups]);
  if (pendingDestruction.length > 0) groups.push(createEventGroup(pendingDestruction.map(object => ({
    type: "battle_destruction_determined" as const, declaration: damage.declaration, cause, object }))));
  return createOperationResult({ state: { ...state, players: lp.value }, calculation, ...(offers.length ? { offers } : {}) }, groups);
}

import { routeCardsToOwnersGraveyards } from "../graveyard.js";
/** End entry revalidates frozen objects; replacements never inherit destruction. */
export function moveBattleDestroyedMonsters(state: PlayingGameState, damage: DamageContinuation, context?: RuleContext): OperationResult<PlayingGameState> {
  if (damage.timing !== "end" || damage.calculation.status !== "calculated") return createOperationResult(state);
  const entries = damage.calculation.pendingDestruction.flatMap(object => {
    const card = currentDamageMonster(state, object.playerId, object.card);
    if (!card) return [];
    const redirected = damage.returnToDeck?.some(id => isSameCardObject(card, id));
    return [{ card, previousControllerId: object.playerId,
      ...(object.negateGraveIdentity && { graveIdentityNegated: true as const }),
      ...(redirected && { redirectDestroyed: returnsToExtraDeck(context?.cardsById.get(card.definitionId))
        ? "extra_deck" as const : "deck" as const }),
      previousZone: "monster_zone" as const, previousZoneIndex: monsterSlots(state.players[object.playerId]).indexOf(card) }];
  });
  if (entries.length === 0) return createOperationResult(state);
  const cause = damageBattleCause(damage);
  const moved = routeCardsToOwnersGraveyards(state.players, entries, cause, { method: "destroy", cause: "battle" }, context);
  const groups = [createEventGroup(entries.map(entry => ({
    type: "card_destroyed" as const, cause, card: { instanceId: entry.card.instanceId, zoneVersion: entry.card.zoneVersion,
      definitionId: entry.card.definitionId, ownerId: entry.card.ownerId }, location: { playerId: entry.previousControllerId,
      zone: entry.previousZone, zoneIndex: entry.previousZoneIndex }, reason: "battle" as const }))), ...moved.eventGroups];
  let next = settleEquipment({ ...state, players: moved.value }, groups, context, state);
  for (const playerId of [0, 1] as const) {
    if (!moved.eventGroups.some(group => group.events.some(event => event.type === "card_moved" &&
        event.toObject.zone === "deck" && event.toObject.playerId === playerId &&
        damage.returnToDeck?.some(id => isSameCardObject(id, event.fromObject.objectId))))) continue;
    const shuffled = shuffleDeck(next, playerId, cause);
    next = shuffled.value;
    groups.push(...shuffled.eventGroups);
  }
  return createOperationResult(next, groups);
}
