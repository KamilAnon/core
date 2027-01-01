import { currentGraveyardName } from "../domain/graveyard-name.js";
import { currentPendulumScale } from "./pendulum-zone.js";
import { publicEffectIdentity } from "../domain/effect-id.js";
import { hasGeminiSummonStatus, currentMonsterName, specialSummonsProhibited } from "./rules/continuous-influence.js";
import { canTribute } from "./rules/summon.js";
import { visibleMonsterStats } from "./replay-monster-stats.js";
import type { RuleContext } from "./rules/context.js";
import { monsterSlots } from "../domain/monster-zones.js";
import { equippedMonster } from "../domain/equip.js";
import { isSameCardObject } from "../domain/card-object.js";
import { projectBattleCalculation } from "./damage-projection.js";
import { projectPlayerInfluence } from "../domain/player-influence-view.js";
import { getPlayerActionPermission } from "./player-influences.js";
import type { ExecutionOptions } from "../domain/execution-options.js";
import {
  playerViewSchema,
  type PlayerView,
  type PlayerViewPlayer,
  type PublicBanishedCard,
  type PublicExtraDeckCard,
  type PublicMonsterZoneSlot,
  type PublicSpellTrapZoneSlot,
  type VisibleCard,
} from "../domain/player-view.js";
import type {
  BanishedCard,
  CardInstance,
  ExtraDeckCard,
  GameState,
  MonsterInstance,
  PlayerId,
  PlayerState,
  SpellTrapInstance,
} from "../domain/state.js";
import { getCardVisibility } from "../domain/visibility-policy.js";
import { getGameOptions } from "../domain/game-options.js";

function visibleCard(card: Pick<CardInstance, "instanceId" | "definitionId" | "ownerId" | "currentNameId">): VisibleCard {
  return {
    visibility: "visible",
    instanceId: card.instanceId,
    definitionId: card.definitionId,
    ...(card.currentNameId !== undefined && { currentNameId: card.currentNameId }),
    ownerId: card.ownerId,
  };
}

type Definitions = RuleContext["cardsById"];

function visibleCounters(host: MonsterInstance | SpellTrapInstance) {
  return { ...(host.counters && { counters: { ...host.counters } }),
    ...(host.counterGuards && { counterGuards: { ...host.counterGuards } }) };
}

function projectMonster(
  cardsById: Definitions | undefined,
  state: GameState,
  monster: MonsterInstance | null,
  relatedPlayerId: PlayerId,
  viewerId: PlayerId,
): PublicMonsterZoneSlot {
  if (monster === null) return null;
  const visibility = getCardVisibility({
    viewerId,
    relatedPlayerId,
    zone: "monster_zone",
    presentation: monster.position === "face_down_defense" ? "face_down" : "face_up",
    disclosure: { type: "default" },
  });
  // Materials remain public even if their host is turned face down.
  const materials = monster.xyzMaterials ? { xyzMaterials: monster.xyzMaterials.map(visibleCard) } : {};
  const term = monster.temporaryControl;
  const control = { ...(monster.manualPositionLocked && { manualPositionLocked: true as const }),
    ...(term && { temporaryControl: { lifetime: term.lifetime, turnNumber: term.turnNumber, returnTo: term.returnTo,
      ...(term.restrictions && { restrictions: term.restrictions }) } }) };
  if (visibility === "hidden") {
    return { visibility: "hidden", position: "face_down_defense", ...materials, ...control };
  }
  const geminiSummoned = cardsById && state.status === "playing"
    ? hasGeminiSummonStatus({ cardsById }, state, monster) : monster.geminiSummoned;
  const slot = { ...visibleCard(monster), position: monster.position, ...(geminiSummoned && { geminiSummoned: true as const }), ...materials, ...control,
    ...(monster.targetNegation && { targetNegation: monster.targetNegation }),
    ...(monster.turnAttribute && { turnAttribute: monster.turnAttribute }),
    ...(monster.levelGain && { levelGain: monster.levelGain }),
    ...(monster.banishOnLeave && { banishOnLeave: monster.banishOnLeave }),
    ...((monster.cannotAttack || monster.targetNegation?.cannotAttack || term?.restrictions?.cannotAttack) && { cannotAttack: true as const }),
    ...(monster.attackingAtkThisTurn && { attackingAtkThisTurn: monster.attackingAtkThisTurn }),
    ...(monster.directAttackThisTurn && { directAttackThisTurn: true as const }),
    ...(monster.otherEffectImmunity && { otherEffectImmunity: true as const }),
    ...(monster.spellTrapImmunity && { spellTrapImmunity: true as const }),
    ...(monster.attackLimitThisTurn !== undefined && { attackLimitThisTurn: monster.attackLimitThisTurn }),
    ...(monster.doubleAttackThisTurn && { doubleAttackThisTurn: true as const }),
    ...(monster.destructionProtectionThisTurn && { destructionProtectionThisTurn: true as const }),
    ...(monster.battleProtectionUsedThisTurn && { battleProtectionUsedThisTurn: true as const }),
    ...(monster.token && { token: true as const }),
    ...(state.status === "playing" && !canTribute(cardsById, state, relatedPlayerId, monster, "normal_summon") &&
      { cannotTributeForNormalSummon: true as const }),
    ...(monster.endPhaseDamagePlayer !== undefined && { endPhaseDamagePlayer: monster.endPhaseDamagePlayer }),
    ...(monster.endPhaseTargetDestructions && { endPhaseTargetDestructions: monster.endPhaseTargetDestructions }),
    ...(monster.endPhaseDeckBatch && { endPhaseDeckBatch: monster.endPhaseDeckBatch }),
    ...(monster.endPhaseBatch && { endPhaseBatch: monster.endPhaseBatch }),
    ...(monster.endPhaseDestruction !== undefined && { endPhaseDestruction: monster.endPhaseDestruction }),
    ...(monster.position !== "face_down_defense" && visibleCounters(monster)) };
  if (monster.position === "face_down_defense") return slot;
  if (!cardsById && !monster.statModifiers && !monster.statEquipment) return slot;
  if (!cardsById) throw new Error("Missing monster definition for player view");
  const { current } = visibleMonsterStats(cardsById, state, relatedPlayerId, monster);
  const name = state.status === "playing" ? currentMonsterName({ cardsById }, state, relatedPlayerId, monster) : monster.definitionId;
  return { ...slot, ...(name !== monster.definitionId && { currentNameId: name }), ...current };
}

function projectSpellTrap(
  card: SpellTrapInstance | null,
  relatedPlayerId: PlayerId,
  viewerId: PlayerId,
  zone: "spell_trap_zone" | "field_zone" = "spell_trap_zone",
): PublicSpellTrapZoneSlot {
  if (card === null) return null;
  const visibility = getCardVisibility({
    viewerId,
    relatedPlayerId,
    zone,
    presentation: card.presentation ?? "face_up",
    disclosure: { type: "default" },
  });
  return visibility === "visible"
    ? { ...visibleCard(card), presentation: card.presentation ?? "face_up",
        ...(card.presentation === "face_up" && card.declaredNameId !== undefined && { declaredNameId: card.declaredNameId }),
        ...(card.presentation !== "face_down" && card.banishOnLeave && { banishOnLeave: card.banishOnLeave }),
        ...(card.presentation !== "face_down" && card.targetNegation && { targetNegation: card.targetNegation }),
        ...(card.presentation === "face_up" && card.opponentTurnsRemaining !== undefined &&
          { opponentTurnsRemaining: card.opponentTurnsRemaining }),
        ...(card.presentation !== "face_down" && visibleCounters(card)) }
    : { visibility: "hidden", presentation: "face_down" };
}

function projectBanishedCard(
  entry: BanishedCard,
  relatedPlayerId: PlayerId,
  viewerId: PlayerId,
): PublicBanishedCard {
  const visibility = getCardVisibility({
    viewerId,
    relatedPlayerId,
    zone: "banished",
    presentation: entry.presentation,
    disclosure: { type: "default" },
  });
  return visibility === "visible"
    ? {
        ...visibleCard(entry.card),
        presentation: entry.presentation,
        banishReason: entry.banishReason,
      }
    : {
        visibility: "hidden",
        presentation: "face_down",
        banishReason: entry.banishReason,
      };
}

function projectExtraDeckCard(
  entry: ExtraDeckCard,
  relatedPlayerId: PlayerId,
  viewerId: PlayerId,
): PublicExtraDeckCard {
  const visibility = getCardVisibility({
    viewerId,
    relatedPlayerId,
    zone: "extra_deck",
    presentation: entry.presentation,
    disclosure: { type: "default" },
  });
  return visibility === "visible"
    ? { ...visibleCard(entry.card), presentation: entry.presentation }
    : { visibility: "hidden", presentation: "face_down" };
}

function projectPlayer(
  cardsById: Definitions | undefined,
  player: PlayerState,
  state: GameState,
  viewerId: PlayerId,
): PlayerViewPlayer {
  return {
    id: player.id,
    lifePoints: player.lifePoints,
    currentInfluences: player.currentInfluences.map(i => projectPlayerInfluence(i, viewerId)),
    extraDeckSpecialSummonAllowed: !(cardsById && state.status === "playing" && specialSummonsProhibited({ cardsById }, state)) &&
      getPlayerActionPermission(state, { performingPlayerId: player.id, actionType: "special_summon", fromZone: "extra_deck" }).allowed,
    deck: { count: player.deck.length },
    extraDeck: (player.extraDeck ?? []).map((entry) =>
      projectExtraDeckCard(entry, player.id, viewerId)
    ),
    hand: { count: player.hand.length },
    ...(player.extraMonster && { extraMonster: {
      slot: player.extraMonster.slot,
      ...(player.extraMonster.other && { other: projectMonster(cardsById, state, player.extraMonster.other, player.id, viewerId)! }),
      monster: projectMonster(cardsById, state, player.extraMonster.monster, player.id, viewerId)!,
    } }),
    monsterZone: player.monsterZone.map((monster) =>
      projectMonster(cardsById, state, monster, player.id, viewerId)
    ),
    spellTrapZone: player.spellTrapZone.map((card, index) => {
      const slot = projectSpellTrap(card, player.id, viewerId);
      if (!card || slot?.visibility !== "visible" || slot.presentation !== "face_up") return slot;
      if (card.pendulumZone) {
        const scale = currentPendulumScale(player.spellTrapZone, index, cardsById);
        return { ...slot, pendulumZone: card.pendulumZone, ...(scale !== undefined && { currentPendulumScale: scale }) };
      }
      const monster = equippedMonster(state, card);
      if (monster) for (const playerId of [0, 1] as const) {
        const zoneIndex = monsterSlots(state.players[playerId]).findIndex(c =>
          c && c.position !== "face_down_defense" && isSameCardObject(c, monster));
        if (zoneIndex >= 0) return { ...slot, equippedTo: { playerId, zoneIndex } };
      }
      return slot;
    }),
    fieldZone: projectSpellTrap(player.fieldZone ?? null, player.id, viewerId, "field_zone"),
    graveyard: player.graveyard.map(card => {
      const name = cardsById && currentGraveyardName(cardsById, card);
      return name && name !== card.definitionId ? { ...visibleCard(card), currentNameId: name } : visibleCard(card);
    }),
    banishedCards: player.banishedCards.map((entry) =>
      projectBanishedCard(entry, player.id, viewerId)
    ),
  };
}

/** Pure projection from authority state to one player's schema-validated view. */
export function projectPlayerView(state: GameState, viewerId: PlayerId, options?: ExecutionOptions,
  cardsById?: Definitions, exchangeSources?: readonly { playerId: PlayerId; zoneIndex: number }[],
  choice?: { inspectedDeckCards?: readonly CardInstance[]; revealedDeckCards?: readonly CardInstance[]; confirmedHand?: { playerId: PlayerId; cards: readonly CardInstance[] } }): PlayerView {
  const common = {
    schemaVersion: 1 as const,
    viewerId,
    ruleset: state.ruleset,
    gameOptions: getGameOptions(state.gameOptions),
    players: {
      0: projectPlayer(cardsById, state.players[0], state, viewerId),
      1: projectPlayer(cardsById, state.players[1], state, viewerId),
    },
    private: {
      playerId: viewerId,
      hand: state.players[viewerId].hand.map(visibleCard),
    },
    completedActionCount: state.completedActionCount,
  };

  const result: PlayerView = state.status === "playing"
    ? {
        ...common,
        status: state.status,
        activePlayerId: state.activePlayerId,
        priorityPlayerId: state.priorityPlayerId,
        pendingProgression: state.pendingProgression,
        turnNumber: state.turnNumber,
        phase: state.phase,
        battleStep: state.battleStep ?? null,
        phaseLifecycle: state.phaseLifecycle ?? "open",
        damage: state.battleContinuation === undefined ? null : {
          declaration: state.battleContinuation.declaration, timing: state.battleContinuation.timing,
          attackingPlayerId: state.battleContinuation.playerId, currentResponderId: state.priorityPlayerId,
          attackerZoneIndex: objectZoneIndex(monsterSlots(state.players[state.battleContinuation.playerId]), state.battleContinuation.attacker),
          target: state.battleContinuation.target.type === "player" ? state.battleContinuation.target : {
            type: "monster", playerId: state.battleContinuation.target.playerId,
            zoneIndex: objectZoneIndex(monsterSlots(state.players[state.battleContinuation.target.playerId]), state.battleContinuation.target.card),
          },
          calculation: state.battleContinuation.calculation.status === "calculated"
            ? projectBattleCalculation(state.battleContinuation.calculation) : state.battleContinuation.calculation,
        },
        attack: state.attackContext === undefined ? null : {
          stage: state.attackContext.stage,
          declaration: state.attackContext.declaration,
          ...(state.attackContext.stage === "damage_confirmation" ? { request: state.attackContext.request } : {}),
          attackingPlayerId: state.attackContext.playerId,
          currentResponderId: state.priorityPlayerId,
          attackerZoneIndex: objectZoneIndex(monsterSlots(state.players[state.attackContext.playerId]), state.attackContext.attacker),
          target: state.attackContext.target.type === "player" ? state.attackContext.target : {
            type: "monster", playerId: state.attackContext.target.playerId,
            zoneIndex: objectZoneIndex(monsterSlots(state.players[state.attackContext.target.playerId]), state.attackContext.target.card),
          },
          eligibilityLost: state.attackContext.eligibilityLost,
          replayRequired: state.attackContext.replayRequired,
        },
        ...(choice?.revealedDeckCards && { revealedDeckCards: choice.revealedDeckCards.map(visibleCard) }),
        ...(choice?.inspectedDeckCards && viewerId === state.pendingEffectResolution?.activatingPlayerId &&
          { revealedDeckCards: choice.inspectedDeckCards.map(visibleCard) }),
        ...(choice?.confirmedHand && viewerId !== choice.confirmedHand.playerId &&
          { confirmedOpponentHand: choice.confirmedHand.cards.map(visibleCard) }),
        ...(exchangeSources && { exchangeSources }),
        ...(state.banishedReturns && { choosingBanishedReturns: true as const }),
        ...(state.turnEndReturns && { choosingTurnEndReturns: true as const }),
        handAdjustment: state.handAdjustment === undefined ? null : {
          stage: state.handAdjustment.stage,
          discardCount: state.handAdjustment.discardCount,
          initial: !state.handAdjustment.initialDiscardCompleted,
        },
        mandatoryPhaseActionWindow: state.mandatoryPhaseActionWindow === undefined ? null : {
          progression: state.mandatoryPhaseActionWindow.progression,
          responsiblePlayerId: state.mandatoryPhaseActionWindow.responsiblePlayerId,
          stage: state.mandatoryPhaseActionWindow.stage,
          resume: state.mandatoryPhaseActionWindow.resume,
          ...(state.mandatoryPhaseActionWindow.battleStep === undefined ? {} : { battleStep: state.mandatoryPhaseActionWindow.battleStep }),
        },
        ...(state.pendingSummon && { pendingSummon: state.pendingSummon.method === "pendulum_summon" ? {
          method: state.pendingSummon.method, playerId: state.activePlayerId,
          ...(state.pendingSummon.additionalPendulum && { additionalPendulum: true as const }),
          members: state.pendingSummon.members.map(({ card, zoneIndex, position }) => ({ definitionId: card.definitionId, zoneIndex, position })),
        } : {
          method: state.pendingSummon.method, definitionId: state.pendingSummon.card.definitionId,
          zoneIndex: state.pendingSummon.zoneIndex,
          playerId: "materialPoint" in state.pendingSummon ? state.pendingSummon.card.ownerId : state.activePlayerId,
        } }),
        quickTiming: state.quickTiming === undefined ? null : {
          status: state.quickTiming.status,
          sourceTimingPointIds: state.quickTiming.window.sourceTimingPointIds,
          currentResponderId: state.quickTiming.priorityExchange.currentResponderId,
        },
        triggerTiming: state.triggerTiming === undefined ? null : {
          layer: state.triggerTiming.layer,
          currentPlayerId: state.triggerTiming.currentPlayerId,
          pendingTriggerEligibilityId: state.triggerTiming.currentPlayerId === viewerId
            ? state.triggerTiming.pendingTriggerSelection ?? null : null,
        },
        chain: state.chainLifecycle === undefined || state.chainLifecycle.status === "idle"
          ? null
          : state.chainLifecycle.status === "chain_building"
            ? {
                status: state.chainLifecycle.status,
                sequenceId: state.chainLifecycle.sequenceId,
                chains: state.chainLifecycle.chains.map((chain) => ({
                  chainNumber: chain.chainNumber,
                  activatingPlayerId: chain.activatingPlayerId,
                  spellSpeed: chain.spellSpeed,
                  sourceCard: visibleCard(chain.continuation.sourceCard),
                  ...publicEffectIdentity(chain.continuation),
                  resolutionStatus: "pending" as const,
                })),
                currentResponderId: state.chainLifecycle.priorityExchange.currentResponderId,
              }
            : {
                status: state.chainLifecycle.status,
                sequenceId: state.chainLifecycle.sequenceId,
                chains: state.chainLifecycle.chains.map((chain) => ({
                  chainNumber: chain.chainNumber,
                  activatingPlayerId: chain.activatingPlayerId,
                  spellSpeed: chain.spellSpeed,
                  sourceCard: visibleCard(chain.continuation.sourceCard),
                  ...publicEffectIdentity(chain.continuation),
                  resolutionStatus: chain.resolutionStatus,
                  ...(chain.targetNegation && { targetNegation: chain.targetNegation }),
                  ...(chain.fieldNegation && { fieldNegation: chain.fieldNegation }),
                  ...(chain.counterNegation && { counterNegation: chain.counterNegation }),
                  ...(chain.activationNegation === undefined ? {} : { activationNegation: {
                    sourceChainNumber: chain.activationNegation.source.chainNumber,
                  } }),
                  ...(chain.effectNegation === undefined ? {} : { effectNegation: {
                    sourceChainNumber: chain.effectNegation.source.chainNumber,
                  } }),
                })),
                currentChainNumber: state.chainLifecycle.currentChainNumber,
              },
      }
    : {
        ...common,
        status: state.status,
        result: state.result,
      };
  return options?.fullValidation ? playerViewSchema.parse(result) : result;
}

function objectZoneIndex(zone: readonly ({ readonly instanceId: string; readonly zoneVersion: number } | null)[], object: { readonly instanceId: string; readonly zoneVersion: number }): number | null {
  const index = zone.findIndex(card => card?.instanceId === object.instanceId && card.zoneVersion === object.zoneVersion);
  return index < 0 ? null : index;
}
