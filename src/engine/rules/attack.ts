import { blocksDeclaredSource, blocksOtherSpellTrap } from "../effects/spell-trap-immunity.js";
import { selectedFusionMaterials } from "../fusion-material-selection.js";
import { protectedBySummon } from "./summon-protection.js";
import type { GameTimeline } from "../../domain/timeline.js";
import { findNonTunerCount } from "../synchro-material-count.js";
import { activeMonsterSources, currentMonsterName, faceUpMonsterRace } from "./continuous-influence.js";
import { isSameCardObject } from "../../domain/card-object.js";
import { locateMonsterObject, monsterSlots } from "../../domain/monster-zones.js";
import { canDeclareAttacks, hasAttackerBan } from "./attack-declaration.js";
import type { CardInstance, CardInstanceId, MonsterInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import { GameRuleError } from "../errors.js";
import type { RuleContext } from "./context.js";
import { findControlledMonster, getMonsterCardDefinition } from "./shared.js";

export function allowsDirectAttack(
  context: Pick<RuleContext, "cardsById">,
  attacker: CardInstance,
  hasDefenders: boolean,
  choiceState?: PlayingGameState,
): boolean {
  const definition = getMonsterCardDefinition(context, attacker);
  if (definition.cannotDirectAttack === true) return false;
  if (definition.cannotDirectAttack === "without_xyz_material" && choiceState) {
    const source = activeAttackSource(context, choiceState, attacker);
    if (source && !source.xyzMaterials?.length) return false;
  }
  if (choiceState && definition.attacksPerBattlePhase === "fusion_material_count_vs_monsters") {
    // A replay reuses the pending declaration, including the ordinary first attack.
    const pending = choiceState.attackContext && isSameCardObject(choiceState.attackContext.attacker, attacker);
    const previous = choiceState.attackedMonsterIds.filter(id => id === attacker.instanceId).length - (pending ? 1 : 0);
    if (!hasOrdinaryOpportunity(choiceState, attacker, previous, choiceState.attackedMonsterIds)) return false;
  }
  const host = choiceState && locateMonsterObject(choiceState.players, attacker);
  if (choiceState && host && choiceState.players[host.playerId].currentInfluences.some(({ operation, provenance }) => {
    if (operation.type !== "prohibit_direct_attack") return false;
    const source = provenance.sourceCard;
    return !(host.monster.otherEffectImmunity && !isSameCardObject(host.monster, source)) &&
      !blocksOtherSpellTrap(context, host.monster.spellTrapImmunity, source) &&
      !blocksDeclaredSource(context, host.monster, source);
  })) return false;
  if (!hasDefenders) return true;
  if (host?.monster.directAttackThisTurn) return true;
  if (!definition.canDirectAttack) return false;
  // Frozen history has only a defender snapshot. Never project today's suppression onto it.
  if (!choiceState) return true;
  return !!activeAttackSource(context, choiceState, attacker);
}

function activeAttackSource(
  context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState,
  attacker: CardInstance,
): MonsterInstance | undefined {
  for (const { source } of activeMonsterSources(context, state, state.activePlayerId))
    if (isSameCardObject(source, attacker)) return source;
  return undefined;
}

/** Target legality only. A replay has already consumed the declaration opportunity. */
export function canAttackPlayer(
  context: Pick<RuleContext, "cardsById">,
  attacker: MonsterInstance,
  state: PlayingGameState,
  defenderId: PlayerId,
): boolean {
  return allowsDirectAttack(context, attacker, monsterSlots(state.players[defenderId]).some(card => card !== null), state);
}

export function isAttackTargetProtected(
  context: Pick<RuleContext, "cardsById">, state: PlayingGameState, defenderId: PlayerId, target: MonsterInstance, attacker: MonsterInstance,
): boolean {
  if (protectedBySummon(context, state, defenderId, target, attacker)) return true;
  for (const { source, definition } of activeMonsterSources(context, state, defenderId)) {
    const protection = definition.attackTargetProtection;
    if (!protection) continue;
    const hidden = target.position === "face_down_defense";
    if (protection.race !== undefined && (hidden ||
        faceUpMonsterRace(context, state, getMonsterCardDefinition(context, target), target) !== protection.race)) continue;
    if (protection.except === "source" ? isSameCardObject(source, target) :
        !hidden && currentMonsterName(context, state, defenderId, target) === protection.except.nameId) continue;
    return true;
  }
  return false;
}

export function battleStepAllowsAttack(state: PlayingGameState): boolean {
  return state.attackContext === undefined && state.phase === "battle" && state.battleStep === "battle" &&
    state.priorityPlayerId === state.activePlayerId && state.pendingProgression === null &&
    state.phaseLifecycle !== "automatic" && state.quickTiming === undefined &&
    state.triggerTiming === undefined && state.pendingEffectResolution === undefined &&
    state.mandatoryPhaseActionWindow === undefined &&
    (state.chainLifecycle === undefined || state.chainLifecycle.status === "idle");
}

/** Any new declaration ends the previous attacker's consecutive window. */
export function recordAttack({ followUpAttacker, ...state }: PlayingGameState, attacker: CardInstance): PlayingGameState {
  return { ...state, attackedMonsterIds: [...state.attackedMonsterIds, attacker.instanceId] };
}

function fusionAttackLimit(attacker: CardInstance, timeline?: GameTimeline, names?: readonly number[]) {
  if (!timeline) return;
  const materials = selectedFusionMaterials(attacker, timeline.timingPoints);
  if (!materials) return;
  if (names) return materials.some(m => names.includes(m.materialNameId ?? m.card.definitionId)) ? 2 : 1;
  return materials.length;
}

function hasOrdinaryOpportunity(state: PlayingGameState, attacker: CardInstance, used: number,
  declarations: readonly CardInstanceId[]): boolean {
  if (used === 0) return true;
  if (used === 1 && locateMonsterObject(state.players, attacker)?.monster.doubleAttackThisTurn) return true;
  if (state.followUpAttacker && isSameCardObject(state.followUpAttacker, attacker) &&
      declarations.at(-1) === attacker.instanceId) return true;
  return false;
}

export function hasAttackOpportunity(
  context: Pick<RuleContext, "cardsById"> | undefined,
  state: PlayingGameState,
  attacker: CardInstance,
  timeline?: GameTimeline,
  declarations: readonly CardInstanceId[] = state.attackedMonsterIds,
): boolean {
  const used = declarations.filter(id => id === attacker.instanceId).length;
  const host = locateMonsterObject(state.players, attacker)?.monster;
  if (host?.attackLimitThisTurn !== undefined) return used < host.attackLimitThisTurn;
  // A temporary return restarts the ordinary opportunity. Keep the full counts for additional attacks.
  if (host?.manualPositionStart && !declarations.includes(attacker.instanceId, host.manualPositionStart.attacks)) return true;
  if (hasOrdinaryOpportunity(state, attacker, used, declarations)) return true;
  if (!context) return false;
  const rule = getMonsterCardDefinition(context, attacker).attacksPerBattlePhase;
  const limit = rule === "synchro_non_tuner_count"
    ? findNonTunerCount(attacker, timeline?.timingPoints ?? [])
    : typeof rule === "object" ? fusionAttackLimit(attacker, timeline, rule.twiceWithFusionMaterialNameIds)
    : rule === "fusion_material_count_vs_monsters" ? fusionAttackLimit(attacker, timeline) : rule;
  return used < (limit ?? 1) && !!activeAttackSource(context, state, attacker);
}

export function isAttackBlockedBySummon(
  context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState,
  attacker: MonsterInstance,
): boolean {
  if (attacker.cannotAttack || attacker.targetNegation?.cannotAttack || attacker.temporaryControl?.restrictions?.cannotAttack) return true;
  if (!state.summonedMonsterIdsThisTurn.includes(attacker.instanceId)) return false;
  const form = attacker.normalSummonProvenance?.form;
  if (form === "set") return false;
  const restriction = getMonsterCardDefinition(context, attacker).cannotAttackOnSummonTurn;
  return (restriction === "normal_or_special" || (restriction === true && form === "summon")) &&
    !!activeAttackSource(context, state, attacker);
}

export function validateAttackTiming(
  context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState,
  attackerId: CardInstanceId,
  timeline?: GameTimeline,
): MonsterInstance {
  if (!battleStepAllowsAttack(state)) {
    throw new GameRuleError(
      "ACTION_NOT_ALLOWED_IN_PHASE",
      "Attacks can only be declared during the Battle Phase",
    );
  }
  if (state.turnNumber === 1) {
    throw new GameRuleError(
      "FIRST_TURN_ATTACK_FORBIDDEN",
      "The first player cannot attack during the first turn",
    );
  }
  if (!canDeclareAttacks(context, state))
    throw new GameRuleError("ATTACK_DECLARATION_PROHIBITED", "This player cannot declare attacks");
  const attacker = findControlledMonster(state.players[state.activePlayerId], attackerId, "ATTACKER_NOT_CONTROLLED");
  if (hasAttackerBan(context, state, state.activePlayerId, attacker))
    throw new GameRuleError("ATTACK_DECLARATION_PROHIBITED", "This monster cannot declare attacks");
  if (!hasAttackOpportunity(context, state, attacker, timeline)) {
    throw new GameRuleError(
      "MONSTER_ALREADY_ATTACKED",
      `Monster has already attacked this turn: ${attackerId}`,
    );
  }
  if (attacker.position !== "attack") {
    throw new GameRuleError(
      "DEFENSE_POSITION_CANNOT_ATTACK",
      `Defense-position monster cannot attack: ${attackerId}`,
    );
  }
  if (isAttackBlockedBySummon(context, state, attacker)) {
    throw new GameRuleError("ATTACK_DECLARATION_PROHIBITED", "This monster cannot declare an attack");
  }
  return attacker;
}
