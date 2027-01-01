import type { SpecialSummonSource, SummonAttackBan } from "./monster-properties.js";
import type { CounterHost } from "./card-counters.js";
import type { AttackingAtk, MonsterStatModifier, StatEquipment } from "./monster-stat.js";
import { assertDamageStateBindings } from "./damage-state-contract.js";
import { damageContinuationSchema } from "./damage-step.js";
import type { BattleStep } from "./battle-step.js";
import type { PlayerInfluenceState } from "./influence.js";
import type { CardDefinitionId } from "./card-definition-id.js";
import type { CardNameCardActivationTurnUsage } from "./card-activation-usage.js";
import type { Chain, ChainLifecycle } from "./chain.js";
import type { PendingEffectResolution } from "./pending-effect.js";
import type { PostActionQuickTiming } from "./quick-timing.js";
import type { RulesetPhase } from "./ruleset.js";
import { monsterSlots } from "./monster-zones.js";
import { isSameCardObject, type CardInstanceId, type CardObjectId, type ZoneVersion } from "./card-object.js";
import type { RandomState } from "./random-state.js";
import type { TriggerProcessingScope, TriggerTiming } from "./trigger.js";
import type { BanishReason } from "./banish.js";
import type { GameOptions } from "./game-options.js";
import type { ImmediateTribute, NormalSummonProvenance } from "./normal-summon.js";

export type { CardInstanceId, ZoneVersion } from "./card-object.js";

export type PlayerId = 0 | 1;
export type GamePhase = RulesetPhase;
export type { BattleStep, ProgressionScope } from "./battle-step.js";
export type PhaseLifecycle = "automatic" | "open";
export type { CardDefinitionId } from "./card-definition-id.js";
export type BattlePosition = "attack" | "face_up_defense" | "face_down_defense";
export type SummonPosition = BattlePosition;
export type SpecialSummonPosition = "attack" | "face_up_defense";

export function getOpponentPlayerId(playerId: PlayerId): PlayerId {
  return playerId === 0 ? 1 : 0;
}

/** A physical occurrence of a card definition in one game. */
export interface CardInstance {
  readonly instanceId: CardInstanceId;
  readonly zoneVersion: ZoneVersion;
  readonly definitionId: CardDefinitionId;
  readonly graveIdentityNegated?: true | undefined;
  /** A temporary name of this occurrence. Original-name checks always use definitionId. */
  readonly currentNameId?: CardDefinitionId | undefined;
  /** The player whose graveyard this card returns to. Control changes do not alter it. */
  readonly ownerId: PlayerId;
  readonly properlySummonedBy?: "link_summon" | "contact_summon" | "fusion_summon" | "ritual_summon" | "synchro_summon" | "xyz_summon";
}

export interface MonsterInstance extends CardInstance, CounterHost {
  /** Public ordered occurrences under this monster, outside selectable card zones. */
  readonly xyzMaterials?: readonly CardInstance[] | undefined;
  /** Signed change from printed Level on this face-up object. */
  readonly levelGain?: number | undefined;
  readonly counterLevelChanges?: readonly {
    readonly counterType: string;
    readonly delta: number;
    readonly turnLevelGain?: number | undefined;
  }[] | undefined;
  /** Portion of the total levelGain that expires at the turn boundary. */
  readonly acquiredDefinitionId?: CardDefinitionId | undefined;
  readonly turnAttribute?: import("./monster-attribute.js").MonsterAttribute | undefined;
  readonly turnLevelGain?: number | undefined;
  readonly banishOnLeave?: true | "this_turn" | undefined;
  readonly cannotAttack?: SummonAttackBan | undefined;
  readonly attackingAtkThisTurn?: AttackingAtk | undefined;
  readonly directAttackThisTurn?: true | undefined;
  readonly otherEffectImmunity?: true | undefined;
  readonly summonProtection?: {
    readonly playerId: PlayerId;
    readonly target: CardObjectId;
    readonly source: CardInstance;
  } | undefined;
  readonly deckSummonSources?: readonly CardObjectId[] | undefined;
  readonly spellTrapImmunity?: CardObjectId | undefined;
  readonly attackLimitThisTurn?: number | undefined;
  readonly doubleAttackThisTurn?: true | undefined;
  readonly destructionProtectionThisTurn?: true | undefined;
  readonly battleProtectionUsedThisTurn?: true | undefined;
  readonly targetNegation?: import("./target-negation.js").TargetNegation | undefined;
  readonly manualPositionStart?: {
    readonly summons: number;
    readonly attacks: number;
    readonly changes: number;
  } | undefined;
  readonly manualPositionLocked?: true | undefined;
  readonly temporaryControl?: import("./temporary-control.js").TemporaryControl | undefined;
  /** Shared by survivors of one summon. This obligation expires on processing. */
  readonly token?: true | undefined;
  readonly noTributeSummonOnCreationTurn?: true | undefined;
  readonly endPhaseDamagePlayer?: PlayerId | undefined;
  readonly endPhaseTargetDestructions?: number | undefined;
  readonly endPhaseDeckBatch?: string | undefined;
  readonly endPhaseBatch?: string | undefined;
  /** Last turn processed, or 0 before the first End Phase. */
  readonly endPhaseDestruction?: number | undefined;
  readonly sameNameFusionMaterial?: true | undefined;
  /** Once established, the material count is shared even when only one original is replaced. */
  readonly fusionMaterialCount?: number | undefined;
  readonly synchroMaterialCount?: number | undefined;
  readonly replacedSynchroOriginal?: "atk" | "def" | "both" | undefined;
  readonly attackStatPoint?: number | undefined;
  readonly statEquipment?: readonly StatEquipment[] | undefined;
  /** Active modifiers in resolution order. The host object's version identifies the recipient. */
  readonly statModifiers?: readonly MonsterStatModifier[] | undefined;
  /** Times a continuous field stat source stopped applying by being set on this object. */
  readonly fieldStatCycle?: number | undefined;
  readonly position: BattlePosition;
  /** Independent of later Gemini Summons and proper summoning procedure. */
  readonly specialSummoned?: true;
  readonly specialSummonedFrom?: SpecialSummonSource;
  /** Current Link Summon origin survives a temporary return, unlike its turn and materials. */
  readonly linkSummonedFrom?: "extra_deck";
  readonly linkSummonMaterials?: readonly CardObjectId[];
  readonly linkSummonTurnNumber?: number;
  readonly geminiSummoned?: true;
  /** Present on objects placed by a Normal Summon or Set; omitted by older states. */
  readonly normalSummonProvenance?: NormalSummonProvenance | undefined;
}

export type SpellTrapPresentation = "face_up" | "face_down";

export interface SpellTrapInstance extends CardInstance, CounterHost {
  readonly targetNegation?: import("./target-negation.js").TargetNegation | undefined;
  /** Omitted only by older states and interpreted as face-up. */
  readonly presentation?: SpellTrapPresentation;
  readonly banishOnLeave?: true | "this_turn" | undefined;
  /** Present on newly set objects; older states may omit it. */
  readonly setAtTurnNumber?: number;
  /** Present only while/after a Continuous Spell's card activation is being resolved. */
  readonly declaredNameId?: number | undefined;
  readonly revealedFusionNameId?: number;
  readonly opponentTurnsRemaining?: number;
  readonly lastMaintenanceTurn?: number;
  readonly standbyPhasesSinceActivation?: number;
  /** Effective scale while a scale-changing effect applies to this resolved object. */
  readonly pendulumScaleOverride?: number;
  readonly pendulumZone?: "pending" | "resolved";
  readonly trapSuppressionOrder?: number;
  readonly continuousCardActivation?: "pending" | "resolved";
}

export type BanishedPresentation = "face_up" | "face_down";
export type ExtraDeckPresentation = "face_up" | "face_down";

/** One card's current occurrence in its owner's extra deck. Array order has no rule meaning. */
export interface ExtraDeckCard {
  readonly card: CardInstance;
  readonly presentation: ExtraDeckPresentation;
}

/** One card's current occurrence in its owner's ordered banished collection. */
export interface BanishedCard {
  readonly endPhaseReturn?: {
    readonly reservation?:
      | { readonly source: CardObjectId; readonly zoneIndex: number }
      | { readonly standbyPlayerId: PlayerId; readonly zoneIndex: number };
    readonly returnGroup?: string;
    readonly endedControl?: import("./temporary-control.js").TemporaryControl;
    readonly battlePhase?: true;
    readonly playerId: PlayerId;
    readonly position: BattlePosition;
    readonly normalSummonProvenance?: NormalSummonProvenance;
    readonly specialSummoned?: true;
    readonly specialSummonedFrom?: SpecialSummonSource;
    readonly linkSummonedFrom?: "extra_deck";
  };
  readonly card: CardInstance;
  readonly presentation: BanishedPresentation;
  readonly banishReason: BanishReason;
}

export type ExtraMonsterSlot = "A" | "B";

/** Stable main monster-zone positions whose count is defined by the active ruleset. */
export type MonsterZone = readonly (MonsterInstance | null)[];

/** Stable spell/trap-zone positions whose count is defined by the active ruleset. */
export type SpellTrapZone = readonly (SpellTrapInstance | null)[];

/** One dedicated Field Zone; omitted only by older states and interpreted as empty. */
export type FieldZone = SpellTrapInstance | null;

export interface PlayerState {
  readonly currentInfluences: readonly PlayerInfluenceState[];
  readonly id: PlayerId;
  readonly lifePoints: number;
  /** Ordered main deck; index 0 is the top card. */
  readonly deck: readonly CardInstance[];
  /** Extra-deck members; omitted only by older states and interpreted as empty. */
  readonly extraDeck?: readonly ExtraDeckCard[];
  readonly hand: readonly CardInstance[];
  readonly reservedMonsterZones?: readonly number[];
  readonly monsterZone: MonsterZone;
  /** When both slots are held, other occupies the opposite shared slot. */
  readonly extraMonster?: { readonly slot: ExtraMonsterSlot; readonly monster: MonsterInstance; readonly other?: MonsterInstance | undefined };
  readonly originalNameNegationsThisTurn?: readonly {
    readonly banishedDefinitionId: number; readonly source: NonNullable<Chain["fieldNegation"]>;
  }[];
  readonly columnNegationsThisTurn?: readonly {
    readonly sourceObjectId: CardObjectId; readonly source: NonNullable<Chain["fieldNegation"]>;
  }[];
  readonly spellTrapZone: SpellTrapZone;
  readonly fieldZone?: FieldZone;
  /** Cards are appended in the order they enter this player's graveyard. */
  readonly graveyard: readonly CardInstance[];
  /** Cards are appended in the order they enter this player's banished collection. */
  readonly banishedCards: readonly BanishedCard[];
}

export type Players = Readonly<Record<PlayerId, PlayerState>>;

/** One source object's serialized usage count for the current turn. */
export interface SourceObjectTurnUsage {
  readonly turnNumber: number;
  readonly sourceObjectId: CardObjectId;
  readonly usageGroupId: string;
  readonly uses: number;
}

/** One player's serialized usage count for a card-name effect group this turn. */
export interface CardNameEffectTurnUsage {
  readonly turnNumber: number;
  readonly playerId: PlayerId;
  readonly cardDefinitionId: CardDefinitionId;
  readonly usageGroupId: string;
  readonly uses: number;
}

/** One phase-trigger activation already consumed for a stable source object. */
export interface PhaseTriggerUsage {
  readonly turnNumber: number;
  readonly phase: GamePhase;
  readonly sourceObjectId: CardObjectId;
  readonly effectId: number;
}

export interface MandatoryPhaseActionWindow {
  readonly battleStep?: BattleStep;
  readonly progression: "next_phase" | "end_turn" | "next_battle_step";
  readonly responsiblePlayerId: PlayerId;
  readonly stage: "turn_player_handoff" | "responsible_action";
  readonly resume: "open_phase" | "open_battle_step";
}

/** End Phase hand adjustment persists across its one optional Chain. */
export interface HandAdjustment {
  readonly stage: "selection" | "first_trigger" | "chain" | "recheck";
  readonly initialDiscardCompleted: boolean;
  readonly chainUsed: boolean;
  /** Required simultaneous discard count in selection; zero otherwise. */
  readonly discardCount: number;
}

interface CommonGameState {
  readonly destructionLinks?: readonly {
    readonly direct?: { readonly destroySourceWhenDestroyed?: true };
    readonly control?: true; readonly source: CardObjectId; readonly monster: CardObjectId }[];
  readonly equipRelations?: readonly import("./equip.js").EquipRelation[];
  readonly ruleset: {
    readonly id: string;
    readonly version: number;
  };
  readonly players: Players;
  /** Omitted by legacy states and interpreted as randomized shuffling. */
  readonly gameOptions?: GameOptions;
  /** Versioned deterministic random stream for authoritative live execution. */
  readonly randomState: RandomState;
  /** Number of valid player actions that have been fully resolved. */
  readonly completedActionCount: number;
}

export type PendingSummon = import("zod").infer<typeof import("./state-schema.js").pendingSummonSchema>;

export interface PlayingGameState extends CommonGameState {
  readonly status: "playing";
  /** The player whose turn is currently being played. */
  readonly activePlayerId: PlayerId;
  /** The only player currently allowed to submit an action. */
  readonly priorityPlayerId: PlayerId;
  /** A turn-player request awaiting the opponent's pass. */
  readonly pendingProgression: "next_phase" | "end_turn" | "next_battle_step" | null;
  /** Global turn number, starting at 1 and ending after turn 6. */
  readonly turnNumber: number;
  readonly phase: GamePhase;
  readonly battleStep?: BattleStep;
  readonly pendingBattleEnd?: Extract<import("./timeline.js").EventCause, { source: "effect_resolution" }> | undefined;
  readonly attackContext?: import("./attack-context.js").AttackContext;
  readonly battleContinuation?: import("./battle-step.js").BattleContinuation;
  /** Whether deterministic entry processing remains or player priority is open. */
  readonly phaseLifecycle?: PhaseLifecycle;
  /** Default Normal Summon/Set usage, independent of effect-granted summons. */
  readonly hasSummonedThisTurn: boolean;
  readonly ordinarySummonsBeyondFirst?: number;
  readonly additionalSummonUsedThisTurn?: true;
  readonly pendulumSummonTurn?: number;
  readonly additionalPendulumTurn?: number;
  /** Successful Normal and Special Summons, per summoning player and per monster. */
  readonly summonedMonsterCountsThisTurn?: readonly [number, number];
  readonly summonedMonsterIdsThisTurn: readonly CardInstanceId[];
  readonly followUpAttacker?: CardObjectId;
  readonly exclusiveAttackTargets?: readonly CardObjectId[];
  readonly attackOathSources?: readonly CardObjectId[];
  /** Attacks that entered the Damage Step, bound to that stay on the field. */
  readonly damageStepAttackersThisTurn?: readonly CardObjectId[];
  readonly attackedMonsterIds: readonly CardInstanceId[];
  readonly positionChangedMonsterIdsThisTurn: readonly CardInstanceId[];
  /** Omitted by legacy states and interpreted as an empty ledger. */
  readonly sourceObjectTurnUsages?: readonly SourceObjectTurnUsage[];
  /** Omitted by legacy states and interpreted as an empty ledger. */
  readonly cardNameEffectDuelUsages?: readonly Pick<CardNameEffectTurnUsage,
    "playerId" | "cardDefinitionId" | "usageGroupId">[];
  readonly cardNameEffectTurnUsages?: readonly CardNameEffectTurnUsage[];
  readonly cardNameCardActivationTurnUsages?: readonly CardNameCardActivationTurnUsage[];
  /** Omitted by legacy states and interpreted as an empty ledger. */
  readonly selfBanishments?: readonly { readonly sourceObjectId: CardObjectId; readonly effectId: number;
    readonly playerId: PlayerId; readonly turnNumber: number;
    readonly remainingPhases: readonly GamePhase[] }[];
  readonly normalSummonedOrFlippedThisTurn?: readonly CardObjectId[];
  readonly battleParticipantsThisTurn?: readonly CardObjectId[];
  readonly battleDestroyersThisTurn?: readonly CardObjectId[];
  readonly selfNormalSummonsThisTurn?: readonly CardObjectId[];
  readonly trapNegationsThisTurn?: readonly {
    readonly sourceObjectId: CardObjectId; readonly source: NonNullable<Chain["fieldNegation"]>;
  }[];
  readonly targetingNegations?: readonly { readonly target: CardObjectId;
    readonly source: import("./target-negation.js").TargetNegation & { viaTargeting: true; lifetime: "until_turn_end" } }[];
  readonly tributeNegationsThisTurn?: readonly { readonly sourceObjectId: CardObjectId; readonly effectId: number }[];
  readonly endPhaseRecoveries?: readonly {
    readonly playerId: PlayerId; readonly amount: number; readonly optional: boolean;
  }[];
  readonly phaseTriggerUsages?: readonly PhaseTriggerUsage[];
  /** An ending attempt suspended until the responsible player takes one allowed action. */
  readonly mandatoryPhaseActionWindow?: MandatoryPhaseActionWindow;
  readonly handAdjustment?: HandAdjustment;
  /** End-of-turn placement answers are committed together at the turn boundary. */
  readonly banishedReturns?: readonly Extract<import("./input.js").PlayerInput, { type: "return_banished" }>[];
  readonly turnEndReturns?: readonly Extract<import("./input.js").PlayerInput, { type: "return_control" }>[];
  /** A committed activation waiting for its non-responsive resolution continuation. */
  readonly pendingEffectResolution?: PendingEffectResolution;
  /** Serializable chain state. Omitted by legacy states and treated as idle. */
  readonly chainLifecycle?: ChainLifecycle;
  /** A mandatory material choice between resolution and the next Link or trigger window. */
  readonly immediateTribute?: { readonly playerId: PlayerId; readonly permission: ImmediateTribute };
  readonly immediateSynchro?: { readonly playerId: PlayerId; readonly source: CardObjectId };
  /** A post-action free-timing exchange; absent in the ordinary open game state. */
  readonly pendingSummon?: PendingSummon;
  readonly quickTiming?: PostActionQuickTiming;
  /** Stable trigger facts accumulated across the active ChainSequence. */
  readonly triggerScope?: TriggerProcessingScope;
  /** SEGOC trigger stage before fast-effect priority exchange. */
  readonly triggerTiming?: TriggerTiming;
}

export function assertValidPriorityState(state: PlayingGameState): void {
  const attack = state.attackContext;
  if (attack !== undefined) {
    if (state.phase !== "battle" || state.battleStep !== "battle" || attack.playerId !== state.activePlayerId ||
        state.pendingProgression !== null || state.mandatoryPhaseActionWindow !== undefined ||
        state.battleContinuation !== undefined || state.phaseLifecycle === "automatic" ||
        !state.attackedMonsterIds.includes(attack.attacker.instanceId)) {
      throw new Error("Attack context requires an exclusive battle position and consumed attack opportunity");
    }
    if (attack.stage === "damage_confirmation" &&
        (state.priorityPlayerId === state.activePlayerId || state.quickTiming !== undefined || state.triggerTiming !== undefined ||
         state.pendingEffectResolution !== undefined || (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle")))
      throw new Error("Damage confirmation requires isolated opponent priority");
  }
  if ((state.battleStep === "damage") !== (state.battleContinuation !== undefined) ||
      (state.battleStep === "damage" && (state.pendingProgression !== null || state.mandatoryPhaseActionWindow !== undefined)) ||
      (state.phase === "battle") !== (state.battleStep !== undefined) ||
      (state.pendingProgression === "next_battle_step" && (state.phase !== "battle" || (state.battleStep !== "start" && state.battleStep !== "battle"))) ||
      (state.phase === "battle" && state.battleStep !== "end" && state.pendingProgression === "next_phase")) {
    throw new Error("Battle position and progression must match the current step");
  }
  if (state.battleContinuation !== undefined) damageContinuationSchema.parse(state.battleContinuation);
  assertDamageStateBindings(state);
  if (state.turnEndReturns || state.banishedReturns) {
    const standbyReturn = state.phase === "standby" && state.banishedReturns && !state.turnEndReturns;
    if ((!standbyReturn && state.phase !== "end") || state.phaseLifecycle !== "open" || state.pendingProgression !== null ||
        state.handAdjustment || state.mandatoryPhaseActionWindow || state.quickTiming || state.triggerTiming ||
        state.pendingEffectResolution || state.chainLifecycle && state.chainLifecycle.status !== "idle")
      throw Error("Return choices require an isolated phase window");
    return;
  }
  if (state.handAdjustment !== undefined) {
    const adjustment = state.handAdjustment;
    if (state.phase !== "end" || state.pendingProgression !== null ||
        state.mandatoryPhaseActionWindow !== undefined || state.quickTiming !== undefined ||
        state.phaseLifecycle === "automatic") {
      throw new Error("Hand adjustment requires an isolated End Phase");
    }
    if (adjustment.stage === "selection" &&
        (state.priorityPlayerId !== state.activePlayerId || state.triggerTiming !== undefined ||
         state.triggerScope !== undefined || state.pendingEffectResolution !== undefined ||
         (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle"))) {
      throw new Error("Hand adjustment selection requires turn-player priority");
    }
    if (adjustment.stage === "first_trigger" && state.chainLifecycle !== undefined &&
        state.chainLifecycle.status !== "idle") {
      throw new Error("Hand adjustment trigger stage cannot contain a Chain");
    }
    if (adjustment.stage === "chain" &&
        (state.chainLifecycle === undefined || state.chainLifecycle.status === "idle")) {
      throw new Error("Hand adjustment Chain stage requires the unique Chain");
    }
    if (adjustment.stage === "recheck" &&
        (state.priorityPlayerId !== state.activePlayerId || state.triggerTiming !== undefined ||
         state.triggerScope !== undefined || state.pendingEffectResolution !== undefined ||
         (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle"))) {
      throw new Error("Hand adjustment recheck requires isolated turn-player priority");
    }
  }
  if (state.mandatoryPhaseActionWindow !== undefined) {
    const windowPriorityIsValid = state.mandatoryPhaseActionWindow.stage === "turn_player_handoff"
      ? state.priorityPlayerId === state.activePlayerId &&
        state.mandatoryPhaseActionWindow.responsiblePlayerId !== state.activePlayerId
      : state.priorityPlayerId === state.mandatoryPhaseActionWindow.responsiblePlayerId;
    if (!windowPriorityIsValid ||
        state.pendingProgression !== null || state.phaseLifecycle === "automatic" ||
        state.quickTiming !== undefined || state.triggerTiming !== undefined ||
        state.triggerScope !== undefined || state.pendingEffectResolution !== undefined ||
        (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle")) {
      throw new Error("Mandatory phase-action window requires isolated responsible-player priority");
    }
    return;
  }
  if (state.triggerTiming !== undefined) {
    if (state.triggerTiming.layer === "hidden_optional" &&
        (state.triggerTiming.priorityExchange === undefined ||
         state.triggerTiming.priorityExchange.currentResponderId !== state.triggerTiming.currentPlayerId ||
         (state.chainLifecycle?.status === "chain_building" &&
          (state.chainLifecycle.priorityExchange.currentResponderId !== state.triggerTiming.currentPlayerId ||
           JSON.stringify(state.chainLifecycle.priorityExchange.passedPlayerIds) !==
             JSON.stringify(state.triggerTiming.priorityExchange.passedPlayerIds))))) {
      throw new Error("SEGOC 7 requires synchronized response priority");
    }
    if (state.priorityPlayerId !== state.triggerTiming.currentPlayerId ||
        state.pendingProgression !== null || state.pendingEffectResolution !== undefined ||
        state.quickTiming !== undefined ||
        (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle" &&
          state.chainLifecycle.status !== "chain_building") ||
        state.phaseLifecycle === "automatic") {
      throw new Error("Trigger timing requires isolated SEGOC priority");
    }
    return;
  }
  if (state.quickTiming !== undefined) {
    if (state.quickTiming.status !== "post_action" ||
        state.priorityPlayerId !== state.quickTiming.priorityExchange.currentResponderId ||
        state.pendingProgression !== null || state.pendingEffectResolution !== undefined ||
        state.triggerScope !== undefined ||
        (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle") ||
        state.phaseLifecycle === "automatic") {
      throw new Error("Post-action quick timing requires isolated current-responder priority");
    }
    return;
  }
  if (state.chainLifecycle?.status === "chain_building") {
    if (state.priorityPlayerId !== state.chainLifecycle.priorityExchange.currentResponderId ||
        state.pendingEffectResolution !== undefined) {
      throw new Error("Chain building requires current-responder priority without a pending resolution");
    }
    return;
  }
  if (state.immediateTribute && (state.immediateSynchro || state.priorityPlayerId !== state.immediateTribute.playerId))
    throw Error("Immediate Tribute Summon requires controller priority");
  if (state.immediateSynchro && (state.priorityPlayerId !== state.immediateSynchro.playerId ||
      !monsterSlots(state.players[state.priorityPlayerId]).some(card => card && isSameCardObject(card, state.immediateSynchro!.source))))
    throw Error("Immediate Synchro requires its source and controller priority");
  if (state.chainLifecycle?.status === "chain_resolving") {
    const current = state.chainLifecycle.chains[state.chainLifecycle.currentChainNumber - 1];
    if (current === undefined || state.priorityPlayerId !== (state.immediateTribute?.playerId ?? state.immediateSynchro?.playerId ?? current.activatingPlayerId) ||
        state.pendingEffectResolution?.continuationId !== current.continuation.continuationId ||
        JSON.stringify(state.pendingEffectResolution) !== JSON.stringify(current.continuation)) {
      throw new Error("Chain resolution requires the current Chain continuation and its activating player");
    }
    return;
  }
  if (state.phaseLifecycle === "automatic") {
    if (state.phase !== "draw" || state.priorityPlayerId !== state.activePlayerId || state.pendingProgression !== null) {
      throw new Error("Automatic phase processing requires an unopposed draw-phase state");
    }
    return;
  }
  if (state.pendingSummon || state.immediateTribute || state.immediateSynchro) {
    if (state.pendingProgression !== null) throw Error("Summon response cannot advance the phase");
    return;
  }
  const replacement = state.battleContinuation?.materialReplacement;
  if (replacement) {
    if (state.pendingProgression !== null || !monsterSlots(state.players[state.priorityPlayerId])
        .some(card => card && isSameCardObject(card, replacement.host))) {
      throw new Error("Battle replacement requires priority for the host controller");
    }
    return;
  }
  if (state.priorityPlayerId === state.activePlayerId) {
    if (state.pendingProgression !== null) {
      throw new Error("Turn player priority cannot have a pending progression");
    }
    return;
  }
  if (attack?.stage === "damage_confirmation") return;
  if (state.pendingProgression === null) {
    throw new Error("Opponent priority requires a pending progression");
  }
}

export type GameResult =
  | {
      readonly outcome: "win";
      readonly winnerId: PlayerId;
      readonly loserId: PlayerId;
      readonly reason: "life_points_zero" | "deck_out";
    }
  | {
      readonly outcome: "draw";
      readonly reason: "life_points_zero" | "deck_out";
    };

export function zeroLifePointResult(players: Players): GameResult | null {
  const firstLost = players[0].lifePoints <= 0;
  const secondLost = players[1].lifePoints <= 0;
  if (!firstLost && !secondLost) return null;
  if (firstLost && secondLost) return { outcome: "draw", reason: "life_points_zero" };
  const loserId = firstLost ? 0 : 1;
  return { outcome: "win", reason: "life_points_zero", loserId, winnerId: getOpponentPlayerId(loserId) };
}

export function matchesLifePointResult(players: Players, result: {
  outcome: GameResult["outcome"]; reason: GameResult["reason"];
  winnerId?: PlayerId | undefined; loserId?: PlayerId | undefined;
}): boolean {
  const expected = zeroLifePointResult(players);
  if (!expected) return result.reason !== "life_points_zero";
  if (result.reason !== expected.reason || result.outcome !== expected.outcome) return false;
  return expected.outcome === "draw"
    ? result.winnerId === undefined && result.loserId === undefined
    : result.winnerId === expected.winnerId && result.loserId === expected.loserId;
}

export interface FinishedGameState extends CommonGameState {
  readonly status: "finished";
  readonly result: GameResult;
}

/** Complete game data at one point in time. Each transition returns a new value. */
export type GameState = PlayingGameState | FinishedGameState;
