import { pendulumEffectById } from "../pendulum-zone.js";
import type { NormalSummonResource, NormalSummonTributeOption } from "../../domain/normal-summon.js";
import { spellIndependentEffectById, trapIndependentEffectById } from "../../domain/card.js";
import type { DuelState } from "../../domain/duel-state.js";
import { counterPaymentSchema } from "../../domain/input.js";
import type { CounterPayment, CostEffectAction, ResolutionEffectAction } from "../../domain/input.js";
import { applyEffectCosts } from "../effects/apply-effect-costs.js";
import type { RuleContext } from "../rules/context.js";
import { validateSpellActivation } from "../rules/spell-activation.js";
import { validateTrapActivation } from "../rules/trap-activation.js";
import type {
  AdjustHandInput,
  ActivateSpellEffectInput,
  ActivateSpellInput,
  ActivateTrapInput,
  ActivateTrapEffectInput,
  AttackMonsterInput,
  PlayerInput,
  SelectTriggerEffectInput,
  SummonMonsterInput,
} from "../../domain/input.js";
import { isSameCardObject } from "../../domain/card-object.js";
import { monsterSlots, monsterAt } from "../../domain/monster-zones.js";
import type { VisibleCard } from "../../domain/player-view.js";
import {
  getOpponentPlayerId,
  type CardInstance,
  type GameState,
  type MonsterInstance,
  type PlayerId,
  type PlayingGameState,
} from "../../domain/state.js";
import { getPlayerActionAccess, hiddenMonsterTargetKey, readMonsterTargetKey, visibleMonsterTargetKey } from "../../domain/visibility-policy.js";
import { GameRuleError } from "../errors.js";

export type PlayerActionsResult =
  | {
      readonly status: "available";
      readonly viewerId: PlayerId;
      readonly actions: readonly PlayerAction[];
      /** Cards the viewer may identify because they are referenced by these private actions. */
      readonly cards: readonly ActionVisibleCard[];
    }
  | {
      readonly status: "forbidden";
      readonly viewerId: PlayerId;
      readonly reason: "not_active_player" | "game_finished";
    };

export interface PlayerAttackMonsterAction {
  readonly type: "attack_monster";
  readonly playerId: PlayerId;
  readonly attackerId: string;
  readonly target: { readonly playerId: PlayerId; readonly zoneIndex: number };
}

export interface PlayerTargetCardLocation {
  readonly playerId: PlayerId;
  readonly zone: ActionVisibleCard["location"]["zone"];
  readonly zoneIndex: number;
}

export type PlayerCostCardLocation = PlayerTargetCardLocation | CounterPayment["cards"][number] | {
  readonly zone: "xyz_material";
  readonly playerId: PlayerId;
  readonly zoneIndex: number;
  readonly materialIndex: number;
};

export interface PlayerActivateSpellAction extends Omit<ActivateSpellInput, "effectSelection"> {
  readonly effectSelection: {
    readonly cost: readonly ((Omit<CounterPayment, "cards"> | {
      readonly type: "discard" | "send_to_grave" | "tribute" | "banish" | "reveal" | "return_to_owner_hand" | "return_to_owner_deck";
      readonly costID: number;
    }) & {
      readonly cards: readonly PlayerCostCardLocation[];
    })[];
    readonly activation: readonly {
      readonly type: "target";
      readonly target: { readonly type: "cards"; readonly destinationZoneIndex?: number | undefined; readonly cards: readonly PlayerTargetCardLocation[] };
    }[];
    readonly resolution: readonly [];
  };
}

export interface PlayerActivateTrapAction extends Omit<ActivateTrapInput, "effectSelection"> {
  readonly effectSelection: PlayerActivateSpellAction["effectSelection"];
}

export interface PlayerActivateTrapEffectAction extends Omit<ActivateTrapEffectInput, "effectSelection"> {
  readonly effectSelection: PlayerActivateSpellAction["effectSelection"];
}

export interface PlayerActivateSpellEffectAction extends Omit<ActivateSpellEffectInput, "effectSelection"> {
  readonly effectSelection: PlayerActivateSpellAction["effectSelection"];
}

export interface PlayerSelectTriggerEffectAction extends SelectTriggerEffectInput {
  readonly sourceCardInstanceId: string;
  readonly effectId: number;
}

export interface PlayerAdjustHandAction extends AdjustHandInput {
  readonly discardCount: number;
  readonly candidateCardInstanceIds: readonly string[];
}

interface PlayerContinuousSummonInfluenceSource {
  readonly source: { readonly playerId: PlayerId; readonly zoneIndex: number; readonly zone?: "field_zone" | "monster_zone" };
  readonly sourceDefinitionId: number;
  readonly effectId: number;
}

type PlayerSummonTributeOption =
  | Exclude<NormalSummonTributeOption, { type: "continuous_effect" }>
  | ({ readonly type: "continuous_effect" } & PlayerContinuousSummonInfluenceSource);
type PlayerSummonPositionPermission =
  | { readonly type: "default" }
  | ({ readonly type: "continuous_effect" } & PlayerContinuousSummonInfluenceSource);

export interface PlayerSummonMonsterAction extends Omit<SummonMonsterInput, "summonProvenance"> {
  readonly summonProvenance?: {
    readonly resource: NormalSummonResource;
    readonly form: "summon" | "set";
    readonly tributeOption: PlayerSummonTributeOption;
    readonly positionPermission: PlayerSummonPositionPermission;
  } | undefined;
}

export interface ActionVisibleCard extends VisibleCard {
  readonly location: {
    readonly playerId: PlayerId;
    readonly zone: "deck" | "extra_deck" | "hand" | "monster_zone" | "spell_trap_zone" | "field_zone" | "graveyard" | "banished";
  };
}

export type PlayerAction =
  | Exclude<PlayerInput, AdjustHandInput | AttackMonsterInput | ActivateSpellInput | ActivateSpellEffectInput |
    ActivateTrapInput | ActivateTrapEffectInput | SelectTriggerEffectInput | SummonMonsterInput>
  | PlayerActivateSpellAction
  | PlayerActivateSpellEffectAction
  | PlayerActivateTrapAction
  | PlayerActivateTrapEffectAction
  | PlayerSelectTriggerEffectAction
  | PlayerAdjustHandAction
  | PlayerSummonMonsterAction
  | PlayerAttackMonsterAction;

type Authority = {
  context: RuleContext;
  timeline: DuelState["timeline"];
  paidTargets?: boolean;
  choiceStates?: ReadonlyMap<ResolutionEffectAction, PlayingGameState>;
};

// Cost locations refer to the initial scene. Target locations belong to the
// branch after that exact payment, including any collateral equipment moves.
function targetState(state: PlayingGameState, authority: Authority | undefined,
  action: Extract<PlayerAction | PlayerInput, { type: "activate_spell" | "activate_trap" |
    "activate_spell_effect" | "activate_trap_effect" }>,
  cost: readonly CostEffectAction[]) {
  if (authority?.paidTargets || !action.effectSelection.activation.length) return state;
  if (!authority) {
    if (cost.length) throw new Error("Paid targets require activation context");
    return state;
  }
  const { context, timeline } = authority;
  const { playerId, cardInstanceId } = action;
  if (action.type === "activate_spell_effect" || action.type === "activate_trap_effect") {
    const player = state.players[playerId];
    const source = [player.fieldZone, ...player.spellTrapZone, ...state.players[getOpponentPlayerId(playerId)].spellTrapZone,
      ...player.graveyard, ...player.banishedCards.map(e => e.card)]
      .find(c => c?.instanceId === cardInstanceId);
    const definition = source && context.cardsById.get(source.definitionId);
    const effect = definition?.cardType === "spell" ? spellIndependentEffectById(definition, action.effectId)
      : definition?.cardType === "trap" ? trapIndependentEffectById(definition, action.effectId)
      : definition && action.type === "activate_spell_effect" ? pendulumEffectById(definition, action.effectId) : undefined;
    if (!effect?.cost.length || !source) return state;
    const paid = applyEffectCosts(context, state, playerId, effect, source, cost,
      { inputType: action.type, playerId, cardInstanceId, effectId: action.effectId });
    return paid.status === "paid" ? paid.state : { ...state, players: paid.state.players };
  }
  const { preparedState, effect, sourceCard } = action.type === "activate_spell"
    ? validateSpellActivation(context, { state, timeline }, playerId, cardInstanceId, action.zoneIndex, action.sourceZone, action.effectId)
    : validateTrapActivation(context, { state, timeline }, playerId, cardInstanceId, action.effectId);
  if (!effect.cost.length) return state;
  const preview = applyEffectCosts(context, preparedState, playerId, effect, sourceCard, cost,
    { inputType: action.type, playerId, cardInstanceId });
  return preview.status === "paid" ? preview.state : { ...preparedState, players: preview.state.players };
}

export function getAvailableActionsForPlayer(
  state: GameState,
  viewerId: PlayerId,
  actions: readonly PlayerInput[],
  authority?: Authority,
): PlayerActionsResult {
  if (state.status === "finished") {
    return { status: "forbidden", viewerId, reason: "game_finished" };
  }
  if (getPlayerActionAccess(viewerId, state.priorityPlayerId) === "forbidden") {
    return { status: "forbidden", viewerId, reason: "not_active_player" };
  }
  const authorityActions = actions.filter((action) =>
    action.type !== "resolve_pending_effect" || action.resolution.every(selection => {
      if (selection.type !== "choose_cards") return true;
      const atChoice = authority?.choiceStates?.get(selection) ?? state;
      return selection.cardInstanceIds.every(instanceId =>
        playerMayIdentifySelectedCard(atChoice, viewerId, instanceId) ||
        atChoice.players[getOpponentPlayerId(viewerId)].hand.some(card => card.instanceId === instanceId));
    })
  );
  return {
    status: "available",
    viewerId,
    actions: authorityActions.map((action) => projectPlayerAction(state, action, authority)),
    cards: actionVisibleCards(state, viewerId, authorityActions, authority?.choiceStates),
  };
}

function projectMonsterTarget(state: PlayingGameState, viewer: PlayerId, id: string) {
  const opponent = getOpponentPlayerId(viewer);
  const index = monsterSlots(state.players[opponent]).findIndex(card =>
    card?.position === "face_down_defense" && card.instanceId === id);
  if (index >= 0) return hiddenMonsterTargetKey(opponent, index);
  const { spellTrapZone, fieldZone } = state.players[opponent];
  const setIndex = spellTrapZone.findIndex(card => card?.presentation === "face_down" && card.instanceId === id);
  if (setIndex >= 0) return hiddenMonsterTargetKey(opponent, setIndex, "spell_trap_zone");
  if (fieldZone?.presentation === "face_down" && fieldZone.instanceId === id)
    return hiddenMonsterTargetKey(opponent, 0, "field_zone");
  return visibleMonsterTargetKey(id);
}

function resolveMonsterTarget(state: PlayingGameState, viewer: PlayerId, key: string) {
  const ref = readMonsterTargetKey(key);
  if (typeof ref === "string") {
    // Guessed hidden identities and nonexistent IDs must fail at the same boundary.
    const location = findPlayerTarget(state, ref);
    if (location && location.zone !== "deck" &&
        !(location.zone === "hand" && location.playerId !== viewer) &&
        playerMayIdentifySelectedCard(state, viewer, ref) &&
        projectMonsterTarget(state, viewer, ref) === key) return ref;
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Monster effect activation selections are not currently legal");
  } else if (ref && ref.playerId !== viewer) {
    const card = cardsAtPlayerZone(state, ref.playerId, ref.zone)[ref.zoneIndex];
    if (card && projectMonsterTarget(state, viewer, card.instanceId) === key) return card.instanceId;
  }
  throw new GameRuleError("INVALID_EFFECT_TARGET", "Expected a current player target");
}

function mapMonsterTargets(action: Extract<PlayerInput, { type: "activate_monster_effect" }>, map: (key: string) => string) {
  const activation = action.effectSelection.activation.map(selection => ({
    ...selection, target: { ...selection.target, cardInstanceIds: selection.target.cardInstanceIds.map(map) },
  }));
  return { ...action, effectSelection: { ...action.effectSelection, activation } };
}

function mapResolutionCards(action: Extract<PlayerInput, { type: "resolve_pending_effect" }>,
  map: (key: string) => string) {
  return { ...action, resolution: action.resolution.map(choice =>
    choice.type !== "choose_cards" || choice.zoneVersions ? choice :
      { ...choice, cardInstanceIds: choice.cardInstanceIds.map(map) }) };
}

function projectPlayerAction(state: PlayingGameState, action: PlayerInput, authority?: Authority): PlayerAction {
  if (action.type === "resolve_pending_effect")
    return mapResolutionCards(action, id => projectMonsterTarget(state, action.playerId, id));
  if (action.type === "activate_monster_effect")
    return mapMonsterTargets(action, id => projectMonsterTarget(state, action.playerId, id));
  if (action.type === "adjust_hand") {
    if (state.handAdjustment?.stage !== "selection") {
      throw new Error("Hand adjustment action requires a selection window");
    }
    return { ...action, discardCount: state.handAdjustment.discardCount,
      candidateCardInstanceIds: state.players[state.activePlayerId].hand.map((card) => card.instanceId) };
  }
  if (action.type === "select_trigger_effect") {
    const candidate = state.triggerTiming?.candidates.find(({ eligibilityId }) =>
      eligibilityId === action.eligibilityId);
    if (candidate === undefined) throw new Error("Available trigger candidate invariant violated");
    return { ...action, sourceCardInstanceId: candidate.sourceCard.instanceId,
      effectId: candidate.effectId };
  }
  if (action.type === "activate_spell" || action.type === "activate_spell_effect" ||
      action.type === "activate_trap" || action.type === "activate_trap_effect") {
    const targets = targetState(state, authority, action, action.effectSelection.cost);
    return {
      ...action,
      effectSelection: {
        cost: action.effectSelection.cost.map((selection) => selection.type === "remove_counter" ? selection : ({
          type: selection.type,
          costID: selection.costID,
          cards: selection.cardInstanceIds.map((instanceId) => locateCostCard(state, action.playerId, instanceId)),
        })),
        activation: action.effectSelection.activation.map((selection) => ({
          type: "target" as const,
          target: { type: "cards" as const,
            ...(selection.target.destinationZoneIndex !== undefined && { destinationZoneIndex: selection.target.destinationZoneIndex }),
            cards: selection.target.cardInstanceIds.map((instanceId) =>
            locatePlayerTarget(targets, instanceId)) },
        })),
        resolution: [],
      },
    };
  }
  if (action.type === "summon_monster") {
    if (action.summonProvenance === undefined) {
      const { summonProvenance: _provenance, ...legacyAction } = action;
      return legacyAction;
    }
    return {
      ...action,
      summonProvenance: {
        ...action.summonProvenance,
        tributeOption: projectSummonTributeOption(state, action.summonProvenance.tributeOption),
        positionPermission: projectSummonPositionPermission(
          state, action.summonProvenance.positionPermission,
        ),
      },
    };
  }
  if (action.type !== "attack_monster") return action;
  const targetPlayerId = getOpponentPlayerId(action.playerId);
  const zoneIndex = monsterSlots(state.players[targetPlayerId]).findIndex(
    (monster) => monster?.instanceId === action.targetId,
  );
  if (zoneIndex < 0) throw new Error("Available attack target location invariant violated");
  return { type: action.type, playerId: action.playerId, attackerId: action.attackerId,
    target: { playerId: targetPlayerId, zoneIndex } };
}

export function resolvePlayerAction(context: RuleContext, duel: DuelState, action: PlayerAction): PlayerInput {
  const state = duel.state;
  if (action.type === "resolve_pending_effect" && state.status === "playing")
    return mapResolutionCards(action, key => {
      const ref = readMonsterTargetKey(key);
      // Resolution can also choose a deck card or a newly summoned occurrence.
      if (typeof ref !== "string") return resolveMonsterTarget(state, action.playerId, key);
      if (projectMonsterTarget(state, action.playerId, ref) !== key)
        throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected a current card choice");
      return ref;
    });
  if (action.type === "activate_monster_effect" && state.status === "playing")
    return mapMonsterTargets(action, key => resolveMonsterTarget(state, action.playerId, key));
  if (action.type === "adjust_hand") {
    const { discardCount: _count, candidateCardInstanceIds: _candidates, ...input } = action;
    return input;
  }
  if (action.type === "select_trigger_effect") {
    const { sourceCardInstanceId: _source, effectId: _effectId, ...input } = action;
    return input;
  }
  if (action.type === "activate_spell" || action.type === "activate_spell_effect" ||
      action.type === "activate_trap" || action.type === "activate_trap_effect") {
    if (state.status !== "playing") {
      throw new GameRuleError("GAME_ALREADY_FINISHED", "The game has already finished");
    }
    for (const selection of action.effectSelection.cost) {
      if (selection.type === "tribute" && Object.keys(selection).some(key =>
          key !== "type" && key !== "costID" && key !== "cards")) {
        throw new GameRuleError("INVALID_EFFECT_SELECTION", "Tribute selection accepts only cost ID and card locations");
      }
    }
    const cost = action.effectSelection.cost.map((selection): CostEffectAction => {
      if (selection.type === "remove_counter") {
        const parsed = counterPaymentSchema.safeParse(selection);
        if (!parsed.success) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Invalid counter payment");
        return parsed.data;
      }
      return { type: selection.type, costID: selection.costID,
        cardInstanceIds: selection.cards.map(location => cardAtCostLocation(state, location).instanceId) };
    });
    const targets = targetState(state, { context, timeline: duel.timeline, paidTargets: !!duel.paidActivation }, action, cost);
    return {
      ...action,
      effectSelection: {
        cost,
        activation: action.effectSelection.activation.map((selection) => ({
          type: "target" as const,
          target: { type: "cards" as const,
            ...(selection.target.destinationZoneIndex !== undefined && { destinationZoneIndex: selection.target.destinationZoneIndex }),
            cardInstanceIds: selection.target.cards.map((location) =>
            cardAtPlayerTarget(targets, location).instanceId) },
        })),
        resolution: [],
      },
    };
  }
  if (action.type === "summon_monster") {
    if (state.status !== "playing" || action.summonProvenance === undefined) {
      const { summonProvenance: _provenance, ...legacyAction } = action;
      return legacyAction;
    }
    return {
      ...action,
      summonProvenance: {
        ...action.summonProvenance,
        tributeOption: resolveSummonTributeOption(state, action.summonProvenance.tributeOption),
        positionPermission: resolveSummonPositionPermission(
          state, action.summonProvenance.positionPermission,
        ),
      },
    };
  }
  if (action.type !== "attack_monster") return action;
  if (state.status !== "playing") {
    throw new GameRuleError("GAME_ALREADY_FINISHED", "The game has already finished");
  }
  if (action.target.playerId !== getOpponentPlayerId(action.playerId)) {
    throw new GameRuleError("TARGET_NOT_OPPONENT_MONSTER", "Attack target is not an opponent zone");
  }
  const target = monsterAt(state.players[action.target.playerId], action.target.zoneIndex);
  if (target === undefined || target === null) {
    throw new GameRuleError("TARGET_NOT_OPPONENT_MONSTER", "Attack target zone is empty or invalid");
  }
  return { type: action.type, playerId: action.playerId, attackerId: action.attackerId,
    targetId: target.instanceId };
}

function projectContinuousSummonInfluence(
  state: PlayingGameState,
  choice: Extract<NonNullable<SummonMonsterInput["summonProvenance"]>["tributeOption"],
    { readonly type: "continuous_effect" }>,
) {
  for (const playerId of [0, 1] as const) {
    const monsterIndex = monsterSlots(state.players[playerId]).findIndex(card => card && isSameCardObject(card, choice.sourceObjectId));
    if (monsterIndex >= 0) return { type: choice.type,
      source: { playerId, zoneIndex: monsterIndex, zone: "monster_zone" as const },
      sourceDefinitionId: choice.sourceDefinitionId, effectId: choice.effectId };
    const { fieldZone, spellTrapZone } = state.players[playerId];
    const field = fieldZone && isSameCardObject(fieldZone, choice.sourceObjectId);
    const zoneIndex = field ? 0 : spellTrapZone.findIndex(card => card && isSameCardObject(card, choice.sourceObjectId));
    if (zoneIndex >= 0) return { type: choice.type,
      source: { playerId, zoneIndex, ...(field && { zone: "field_zone" as const }) },
      sourceDefinitionId: choice.sourceDefinitionId, effectId: choice.effectId };
  }
  throw new Error("Available summon source invariant violated");
}

function projectSummonTributeOption(
  state: PlayingGameState,
  choice: NonNullable<SummonMonsterInput["summonProvenance"]>["tributeOption"],
): PlayerSummonTributeOption {
  return choice.type === "continuous_effect" ? projectContinuousSummonInfluence(state, choice) : choice;
}

function projectSummonPositionPermission(
  state: PlayingGameState,
  choice: NonNullable<SummonMonsterInput["summonProvenance"]>["positionPermission"],
): PlayerSummonPositionPermission {
  return choice.type === "continuous_effect" ? projectContinuousSummonInfluence(state, choice) : choice;
}

function resolveContinuousSummonInfluence(
  state: PlayingGameState,
  choice: Extract<PlayerSummonTributeOption, { readonly type: "continuous_effect" }>,
) {
  const player = state.players[choice.source.playerId];
  const card = choice.source.zone === "field_zone"
    ? choice.source.zoneIndex === 0 ? player.fieldZone : undefined
    : choice.source.zone === "monster_zone" ? monsterAt(player, choice.source.zoneIndex)
    : player.spellTrapZone[choice.source.zoneIndex];
  if (card === undefined || card === null || card.definitionId !== choice.sourceDefinitionId) {
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Summon option source is unavailable");
  }
  return { type: choice.type,
    sourceObjectId: { instanceId: card.instanceId, zoneVersion: card.zoneVersion },
    sourceDefinitionId: choice.sourceDefinitionId, effectId: choice.effectId };
}

function resolveSummonTributeOption(
  state: PlayingGameState,
  choice: PlayerSummonTributeOption,
): NonNullable<SummonMonsterInput["summonProvenance"]>["tributeOption"] {
  return choice.type === "continuous_effect" ? resolveContinuousSummonInfluence(state, choice) : choice;
}

function resolveSummonPositionPermission(
  state: PlayingGameState,
  choice: PlayerSummonPositionPermission,
): NonNullable<SummonMonsterInput["summonProvenance"]>["positionPermission"] {
  return choice.type === "continuous_effect" ? resolveContinuousSummonInfluence(state, choice) : choice;
}

function findPlayerTarget(state: PlayingGameState, instanceId: string): PlayerTargetCardLocation | undefined {
  for (const playerId of [0, 1] as const) {
    for (const zone of ["deck", "extra_deck", "hand", "monster_zone", "spell_trap_zone", "field_zone", "graveyard", "banished"] as const) {
      const entries = cardsAtPlayerZone(state, playerId, zone);
      const zoneIndex = entries.findIndex((card) => card?.instanceId === instanceId);
      if (zoneIndex >= 0) return { playerId, zone, zoneIndex };
    }
  }
  return undefined;
}

function locateCostCard(state: PlayingGameState, playerId: PlayerId, instanceId: string): PlayerCostCardLocation {
  for (const [zoneIndex, host] of monsterSlots(state.players[playerId]).entries()) {
    const materialIndex = host?.xyzMaterials?.findIndex(m => m.instanceId === instanceId) ?? -1;
    if (materialIndex >= 0) return { zone: "xyz_material", playerId, zoneIndex, materialIndex };
  }
  return locatePlayerTarget(state, instanceId);
}

function cardAtCostLocation(state: PlayingGameState, location: PlayerCostCardLocation) {
  if (location.zone !== "xyz_material") return cardAtPlayerTarget(state, location);
  const material = monsterAt(state.players[location.playerId], location.zoneIndex)?.xyzMaterials?.[location.materialIndex];
  if (!material) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Missing selected material");
  return material;
}

function locatePlayerTarget(state: PlayingGameState, instanceId: string): PlayerTargetCardLocation {
  const location = findPlayerTarget(state, instanceId);
  if (location) return location;
  throw new Error(`Available target location invariant violated: ${instanceId}`);
}

function cardAtPlayerTarget(state: PlayingGameState, location: PlayerTargetCardLocation) {
  const card = cardsAtPlayerZone(state, location.playerId, location.zone)[location.zoneIndex];
  if (card === null || card === undefined) {
    throw new GameRuleError("INVALID_EFFECT_TARGET", "Selected target location is empty or invalid");
  }
  return card;
}

function cardsAtPlayerZone(
  state: PlayingGameState,
  playerId: PlayerId,
  zone: PlayerTargetCardLocation["zone"],
): readonly (CardInstance | null)[] {
  const player = state.players[playerId];
  switch (zone) {
    case "deck": return player.deck;
    case "extra_deck": return (player.extraDeck ?? []).map(({ card }) => card);
    case "hand": return player.hand;
    case "monster_zone": return monsterSlots(player);
    case "spell_trap_zone": return player.spellTrapZone;
    case "field_zone": return [player.fieldZone ?? null];
    case "graveyard": return player.graveyard;
    case "banished": return player.banishedCards.map(({ card }) => card);
  }
}

function actionVisibleCards(
  state: PlayingGameState,
  viewerId: PlayerId,
  actions: readonly PlayerInput[],
  choiceStates?: Authority["choiceStates"],
): readonly ActionVisibleCard[] {
  const byState = new Map<PlayingGameState, Set<string>>();
  const deckPayments = (costs: readonly CostEffectAction[]) => costs.flatMap(c =>
    c.type === "send_to_grave" ? c.cardInstanceIds.filter(id =>
      state.players[viewerId].deck.some(card => card.instanceId === id)) : []);
  const referencedIds = new Set(actions.flatMap((action): readonly string[] => {
    switch (action.type) {
      case "summon_monster": return [action.cardInstanceId, ...action.tributeIds];
      case "link_summon":
      case "contact_summon":
      case "xyz_summon":
      case "synchro_summon": return [action.target.instanceId, ...action.materials.map(m => m.instanceId)];
      case "pendulum_summon": return action.members.map(m => m.target.instanceId);
      case "special_summon_monster": return [action.cardInstanceId, ...(action.paymentCardId ? [action.paymentCardId] : [])];
      case "activate_spell":
      case "activate_spell_effect":
      case "activate_trap":
      case "activate_trap_effect": return [action.cardInstanceId,
        ...deckPayments(action.effectSelection.cost),
        ...action.effectSelection.activation.flatMap((selection) => selection.target.cardInstanceIds)];
      case "process_standby_maintenance":
      case "set_spell_trap": return [action.cardInstanceId];
      case "set_field_spell": return [action.cardInstanceId];
      case "activate_monster_effect": return [action.monsterId,
        ...deckPayments(action.effectSelection.cost),
        ...action.effectSelection.activation.flatMap((selection) => selection.target.cardInstanceIds)];
      case "resolve_pending_effect":
        for (const selection of action.resolution) {
          if (selection.type !== "choose_cards") continue;
          const snapshot = choiceStates?.get(selection) ?? state;
          const ids = byState.get(snapshot) ?? new Set<string>();
          for (const id of selection.cardInstanceIds) ids.add(id);
          byState.set(snapshot, ids);
        }
        return [];
      case "attack_monster":
      case "attack_player": return [action.attackerId];
      case "return_end_phase_batch": return action.monsters.map(card => card.instanceId);
      case "expire_spell": return [action.cardInstanceId];
      case "expire_monster_acquisition": return [action.monsterId];
      case "process_end_phase_recovery":
      case "return_banished":
      case "return_control": return [];
      case "process_end_phase_destruction":
      case "change_position": return [action.monsterId];
      case "replace_battle_destruction":
      case "reselect_attack_target":
      case "decline_attack":
      case "enter_damage_step":
      case "end_turn":
      case "chain_pass": return [];
      case "adjust_hand": return state.players[viewerId].hand.map((card) => card.instanceId);
      case "select_trigger_effect": {
        const candidate = state.triggerTiming?.candidates.find(({ eligibilityId }) =>
          eligibilityId === action.eligibilityId);
        return candidate === undefined ? [] : [candidate.sourceCard.instanceId];
      }
      case "pass": return [];
    }
  }));
  if (!byState.size) return visibleReferences(state, viewerId, referencedIds);
  const cards = new Map<string, ActionVisibleCard>();
  if (referencedIds.size) for (const card of visibleReferences(state, viewerId, referencedIds))
    cards.set(card.instanceId, card);
  for (const [snapshot, ids] of byState) {
    for (const card of visibleReferences(snapshot, viewerId, ids)) {
      // A single card may be chosen more than once. Preserve its first visible location.
      if (!cards.has(card.instanceId)) cards.set(card.instanceId, card);
    }
  }
  return [...cards.values()];
}

function visibleReferences(state: PlayingGameState, viewerId: PlayerId,
  referencedIds: ReadonlySet<string>): readonly ActionVisibleCard[] {
  const viewer = state.players[viewerId];
  const publicOpponentCards = monsterSlots(state.players[getOpponentPlayerId(viewerId)]).filter(
    (card): card is MonsterInstance => card !== null && card.position !== "face_down_defense",
  );
  const opponentField = state.players[getOpponentPlayerId(viewerId)].fieldZone;
  const publicOpponentFieldCards = opponentField !== undefined && opponentField !== null &&
      opponentField.presentation !== "face_down" ? [opponentField] : [];
  const located = <T extends { readonly instanceId: string }>(
    cards: readonly T[], playerId: PlayerId, zone: ActionVisibleCard["location"]["zone"],
  ) => cards.map((card) => ({ card, location: { playerId, zone } }));
  const candidates = [
    ...located(viewer.deck, viewerId, "deck"),
    ...located((viewer.extraDeck ?? []).map(({ card }) => card), viewerId, "extra_deck"),
    ...located(viewer.hand, viewerId, "hand"),
    ...located(monsterSlots(viewer).filter((card): card is MonsterInstance => card !== null), viewerId, "monster_zone"),
    ...located(viewer.spellTrapZone.filter((card): card is NonNullable<typeof card> => card !== null), viewerId, "spell_trap_zone"),
    ...located(viewer.fieldZone === undefined || viewer.fieldZone === null ? [] : [viewer.fieldZone], viewerId, "field_zone"),
    ...located(state.players[0].graveyard, 0, "graveyard"),
    ...located(state.players[1].graveyard, 1, "graveyard"),
    ...located(visibleBanishedCards(state, viewerId, 0), 0, "banished"),
    ...located(visibleBanishedCards(state, viewerId, 1), 1, "banished"),
    ...located(publicOpponentCards, getOpponentPlayerId(viewerId), "monster_zone"),
    ...located(state.players[getOpponentPlayerId(viewerId)].spellTrapZone.filter(
      (card): card is NonNullable<typeof card> => card !== null && card.presentation !== "face_down"),
      getOpponentPlayerId(viewerId), "spell_trap_zone"),
    ...located(publicOpponentFieldCards, getOpponentPlayerId(viewerId), "field_zone"),
    ...located(state.players[getOpponentPlayerId(viewerId)].hand,
      getOpponentPlayerId(viewerId), "hand"),
    ...located(state.players[getOpponentPlayerId(viewerId)].deck,
      getOpponentPlayerId(viewerId), "deck"),
    ...located((state.players[getOpponentPlayerId(viewerId)].extraDeck ?? []).map(({ card }) => card),
      getOpponentPlayerId(viewerId), "extra_deck"),
  ];
  const unique = new Map(candidates.filter(({ card }) => referencedIds.has(card.instanceId))
    .map((candidate) => [candidate.card.instanceId, candidate]));
  return [...unique.values()].map(({ card, location }) => ({
    visibility: "visible", instanceId: card.instanceId, definitionId: card.definitionId,
    ownerId: card.ownerId, location,
  }));
}

function visibleBanishedCards(
  state: PlayingGameState,
  viewerId: PlayerId,
  playerId: PlayerId,
): readonly CardInstance[] {
  return state.players[playerId].banishedCards.flatMap(({ card, presentation }) =>
    presentation === "face_up" || card.ownerId === viewerId ? [card] : []
  );
}

function playerMayIdentifySelectedCard(
  state: PlayingGameState,
  viewerId: PlayerId,
  instanceId: string,
): boolean {
  const extraDeckEntry = ([0, 1] as const).flatMap((playerId) =>
    (state.players[playerId].extraDeck ?? []).map((entry) => ({ playerId, entry })))
    .find(({ entry }) => entry.card.instanceId === instanceId);
  if (extraDeckEntry !== undefined) {
    return true;
  }
  const entry = ([0, 1] as const).flatMap((playerId) => state.players[playerId].banishedCards)
    .find(({ card }) => card.instanceId === instanceId);
  return entry === undefined || entry.presentation === "face_up" || entry.card.ownerId === viewerId;
}
