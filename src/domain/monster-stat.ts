import { effectIdSchema, resolutionActionPathSchema } from "./effect-id.js";
import type { DamageContinuation } from "./damage-step.js";
import { readStatAmount, type StatAmounts } from "./stat-result.js";
import { declaresSelfTrapImmunity, fieldBaseStat, monsterZoneDefinition } from "./monster-properties.js";
import { compareNumeric, type NumericComparisonOperator } from "./numeric-comparison.js";
import { deckSummonStatsNegated, fieldProtection, providesFieldStats, namedGraveyardCount, suppressedStatSources, fieldStatSources, statZoneCards, statZoneCount, statZoneDependencies, type StatZonePlayers, type StatZoneCard } from "./stat-zone-count.js";
import { counterCount, type CounterHost } from "./card-counters.js";
import { rulesetPhaseSchema } from "./ruleset.js";
import { z } from "zod";
import type { CardDefinition, MonsterCardDefinition, ResolutionAction, ResolutionSegment, SpecialSummonAction } from "./card.js";
import { cardObjectIdSchema, isSameCardObject, type CardObjectId } from "./card-object.js";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { timingEventReferenceSchema } from "./event-reference.js";
import { playerIdSchema } from "./input.js";
import { chainReferenceSchema } from "./chain.js";
import { locateMonsterObject } from "./monster-zones.js";
import type { MonsterInstance, PlayingGameState, PlayerId, Players, PlayerState } from "./state.js";

/** One reference per established Equip, shared by both axes. The host identifies the target. */
export const statEquipmentSchema = z.strictObject({
  source: cardObjectIdSchema,
  definitionId: cardDefinitionIdSchema,
  controllerId: playerIdSchema,
  hostEffectId: effectIdSchema.optional(),
  hostActionPath: resolutionActionPathSchema.optional(),
  sourceEffectId: effectIdSchema.optional(),
  member: z.enum(["host_effect", "source_effect", "count_only", "add", "set_original_atk_by_lp", "scale_original_atk_by_lp", "double_original_during_calculation"]),
  established: timingEventReferenceSchema,
}).readonly();
export type StatEquipment = z.infer<typeof statEquipmentSchema>;
export const attackingAtkSchema = z.strictObject({ attacker: z.int(), target: z.int() });
export type AttackingAtk = z.infer<typeof attackingAtkSchema>;

type Definitions = ReadonlyMap<number, CardDefinition>;

export type StatPlayers = Readonly<Record<PlayerId, Pick<PlayerState, "lifePoints">>>;
export function monsterEquipmentAction(activator: CardDefinition | undefined, effectId: number, selfEquip = false,
  hostActionPath?: StatEquipment["hostActionPath"]) {
  if (activator?.cardType !== "monster") return;
  const effect = activator.effects?.find(e => e.effectId === effectId);
  if (!effect || !("resolution" in effect)) return;
  if (hostActionPath) {
    const [segment, index] = hostActionPath;
    const action = effect.resolution[segment]?.actions[index];
    return !selfEquip && action?.actionType === "equip_to_self" ? action : undefined;
  }
  const actions = effect.resolution.flatMap(segment => segment.actions);
  return selfEquip ? actions.find(a => a.actionType === "equip_self_to_target")
    : actions.find(a => a.actionType === "equip_to_self");
}

export function statEquipmentMember(equip: CardDefinition | undefined, host: CardDefinition | undefined, hostEffectId?: number, sourceEffectId?: number) {
  if (sourceEffectId !== undefined) return hostEffectId === undefined && monsterEquipmentAction(equip, sourceEffectId, true)
    ? "source_effect" : undefined;
  if (hostEffectId !== undefined) return equip?.cardType === "monster" && monsterEquipmentAction(host, hostEffectId)
    ? "host_effect" : undefined;
  if (equip?.cardType !== "spell" || equip.spellType !== "equip") return;
  return equip.equipStat?.operation ??
    (equip.grantEquippedGeminiStatus || providesFieldStats(equip) || equip.effects.some(e => "influence" in e && e.influence.type === "negate_monster_stat_effects") ||
      host?.cardType === "monster" && (host.atkPerEquip || host.defPerEquip || host.fieldStatPerEquip) ? "count_only" : undefined);
}

/** Established equipment references follow their host through live and historical stat reads. */
export function hasEquippedGeminiStatus(cards: Definitions,
  monster: Pick<MonsterInstance, "statEquipment" | "spellTrapImmunity" | "otherEffectImmunity">,
  negated: (ref: NonNullable<MonsterInstance["statEquipment"]>[number]) => boolean) {
  return !monster.otherEffectImmunity && !!monster.statEquipment?.some(ref => {
    if (monster.spellTrapImmunity && !isSameCardObject(monster.spellTrapImmunity, ref.source)) return false;
    const equip = cards.get(ref.definitionId);
    return equip?.cardType === "spell" && equip.spellType === "equip" && equip.grantEquippedGeminiStatus &&
      (equip.negationProtection?.scope === "card" || !negated(ref));
  });
}

export type StatCalculation = {
  inDefense: boolean;
  firstPoint: number | undefined;
  targetAtk?: (readingHighest?: boolean) => number;
  zeroSource?: CardObjectId & { definitionId: number } & CounterHost;
};

export type SynchroStatBasis = Pick<MonsterInstance, "fusionMaterialCount" | "synchroMaterialCount" | "replacedSynchroOriginal">;
type CalculationBonus = { count: number; firstPoint: number | undefined; targetAtk?: () => number };
type StatInputs = CounterHost & SynchroStatBasis & {
  finalStats?: () => bigint;
  zeroAtk?: boolean;
  attackBonus?: CalculationBonus;
  strongerTarget?: () => number;
  defenseBonus?: CalculationBonus;
  attackStatPoint?: number | undefined;
  doubleOriginal?: Pick<StatCalculation, "firstPoint">;
  geminiAtkGain: number;
  battleAtkGain: number;
  attackingDelta: number;
  lifePointDifference: number;
  doubleBattleAtk: boolean;
  swap: boolean;
  suppressed: boolean;
  frozenStats: StatZoneCard["frozenStats"];
  handSize: number;
  zoneMatches: ReturnType<typeof statZoneCount>;
  namedGraveyardCount: number;
  field: ReturnType<typeof fieldStatSources>;
  refs: readonly StatEquipment[];
  deltas: { atk?: number | undefined; def?: number | undefined; point: number }[];
  original?: { value: number; point: number };
  current?: { scale: "double" | "half"; point: number };
};

export function liveMonsterStatInputs(cards: Definitions, monster: MonsterInstance,
  players: StatZonePlayers, controller: PlayerId, damage?: DamageContinuation, readingHighest = false) {
  const definition = monsterZoneDefinition(cards.get(monster.definitionId));
  if (definition?.cardType !== "monster") throw Error("Missing stat definition");
  const { field, fieldCount, suppression, protection } = statZoneDependencies(cards);
  const includeZones = !!(players[0].originalNameNegationsThisTurn || players[1].originalNameNegationsThisTurn) ||
    !!(monster.statEquipment?.length && (players[0].columnNegationsThisTurn || players[1].columnNegationsThisTurn)) ||
    protection || definition.statsAboveHighestOtherNameAtk || definition.statPerMatchingCard || definition.originalPerGraveyardCard || fieldCount || suppression;
  const pending = damage?.calculation.status === "calculated" ? damage.calculation.pendingDestruction : undefined;
  const battle = definition.doubleAtkAgainstAttribute || definition.atkWhileAttackingDefense ||
    (damage?.target.type === "monster" && locateMonsterObject(players, damage.attacker)?.monster.attackingAtkThisTurn)
    ? liveStatBattle(players, damage) : undefined;
  const members = includeZones || field || battle || pending?.length ? new Map(statZoneCards(players, cards, !includeZones)) : undefined;
  if (pending && members) {
    for (const { card, current } of pending) {
      const member = members.get(card.instanceId);
      if (member?.monster?.zoneVersion === card.zoneVersion) member.frozenStats = current;
    }
  }
  const calculating: StatCalculation | undefined = damage?.timing === "calculation" && damage.target.type === "monster" &&
    (isSameCardObject(monster, damage.attacker) || isSameCardObject(monster, damage.target.card))
    ? { inDefense: monster.position === "face_up_defense", firstPoint: damage.firstTimingChain?.activationEvent.timingPointId }
    : undefined;
  if (calculating && damage?.target.type === "monster") {
    const opponent = isSameCardObject(monster, damage.attacker) ? damage.target.card : damage.attacker;
    const source = locateMonsterObject(players, opponent)?.monster;
    if (source?.sameNameFusionMaterial && source.position !== "face_down_defense") calculating.zeroSource = source;
  }
  if (calculating && damage?.target.type === "monster" && isSameCardObject(monster, damage.attacker)) {
    const target = damage.target.card;
    // A target that scans the field may read the attacker back.
    calculating.targetAtk = nested => {
      const read = readMonsterStat(cards, players, target, "atk", "current", damage, nested);
      return read.status === "value" ? read.value : 0;
    };
  }
  return monsterStatInputs(cards, monster, players, definition, controller,
    [players[0].hand.length, players[1].hand.length], members, undefined, calculating, damage?.timing === "calculation", battle,
    readingHighest ? "nested" : !definition.statsAboveHighestOtherNameAtk ? undefined : other => {
      const read = readMonsterStat(cards, players, other.card, "atk", "current", damage, true);
      if (read.status !== "value") throw Error("Missing face-up monster ATK");
      return read.value;
    });
}

export type StatBattle = readonly [attacker: CardObjectId, target: CardObjectId, targetPosition: MonsterInstance["position"] | undefined];

export function liveStatBattle(players: StatZonePlayers, damage?: DamageContinuation): StatBattle | undefined {
  if (damage?.target.type !== "monster") return;
  return [damage.attacker, damage.target.card, locateMonsterObject(players, damage.target.card)?.monster.position];
}

// A resolved grant applies only when this object attacks a monster. The opposing
// monster is affected here, outside the chain that established the grant.
function grantedAtk(members: ReadonlyMap<string, StatZoneCard>, [attacker, target]: StatBattle, id: string) {
  const source = members.get(attacker.instanceId)?.monster;
  const opponent = members.get(target.instanceId)?.monster;
  if (!source?.attackingAtkThisTurn || source.zoneVersion !== attacker.zoneVersion ||
      opponent?.zoneVersion !== target.zoneVersion) return 0;
  if (id === attacker.instanceId) return source.attackingAtkThisTurn.attacker;
  return id === target.instanceId && !opponent.otherEffectImmunity ? source.attackingAtkThisTurn.target : 0;
}

function attackingDefense(members: ReadonlyMap<string, StatZoneCard>, battle: StatBattle, id: string) {
  const [attacker, target, position] = battle;
  return position !== undefined && position !== "attack" && attacker.instanceId === id &&
    members.get(id)?.monster?.zoneVersion === attacker.zoneVersion &&
    members.get(target.instanceId)?.monster?.zoneVersion === target.zoneVersion;
}

function matchesBattleAttribute(cards: Definitions, members: ReadonlyMap<string, StatZoneCard>, battle: StatBattle,
  id: string, attribute: MonsterCardDefinition["attribute"]) {
  const [first, second] = battle;
  const self = first.instanceId === id ? first : second.instanceId === id ? second : undefined;
  if (!self || members.get(id)?.monster?.zoneVersion !== self.zoneVersion) return false;
  const other = self === first ? second : first;
  const opponent = members.get(other.instanceId);
  if (opponent?.monster?.zoneVersion !== other.zoneVersion || opponent.definitionId === undefined) return false;
  const definition = cards.get(opponent.definitionId);
  return definition?.cardType === "monster" && definition.attribute === attribute;
}

/** Resolve every continuous input at the same live or historical boundary. */
export function monsterStatInputs(cards: Definitions, monster: Pick<MonsterInstance, "instanceId" | "acquiredDefinitionId" | "statEquipment" | "spellTrapImmunity" | "targetNegation" | "attackStatPoint" | "geminiSummoned"> & SynchroStatBasis & CounterHost,
  players: StatPlayers | undefined, definition: MonsterCardDefinition, controller: PlayerId,
  sizes: readonly [number, number], members: ReadonlyMap<string, StatZoneCard> | undefined,
  stockAt?: (card: CardObjectId) => CounterHost["counters"], calculating?: StatCalculation, duringCalculation = false, battle?: StatBattle,
  readOtherAtk?: "nested" | ((host: { card: CardObjectId & { ownerId: PlayerId; definitionId: number };
    playerId: PlayerId; zoneIndex: number }) => number)): StatInputs | undefined {
  const suppressed = suppressedStatSources(cards, members, stockAt);
  const handSize = sizes[controller];
  const lifePointDifference = definition.atkByLifePointDifference && players
    ? players[controller].lifePoints - players[controller === 0 ? 1 : 0].lifePoints : 0;
  const zoneMatches = definition.statPerMatchingCard && members
    ? statZoneCount(cards, controller, definition.id, monster.instanceId, definition.statPerMatchingCard, members)
    : { total: 0, commonPosition: undefined };
  const immune = fieldProtection(cards, members, monster.instanceId, "spell_trap_effects", stockAt);
  const field = members && statZoneDependencies(cards).field ? fieldStatSources(cards, definition, monster.instanceId,
    sizes, members, stockAt, suppressed, duringCalculation, monster.spellTrapImmunity,
    source => immune || !monster.targetNegation && (declaresSelfTrapImmunity(definition, source) ||
      !!monster.acquiredDefinitionId && declaresSelfTrapImmunity(cards.get(monster.acquiredDefinitionId), source)))
    : { sources: [], swap: false, finalHalves: 0, calculationAtk: 0n, strongerTargetAtk: 0n };
  // A nested scan reads the underlying values. Propagate that boundary even
  // through an attacker bonus that reads its target, to avoid a recursive scan.
  const readTarget = calculating?.targetAtk;
  const targetAtk = readTarget && readOtherAtk === "nested" ? () => readTarget(true) : readTarget;
  const strongerTarget = field.strongerTargetAtk ? targetAtk : undefined;
  const graveRule = definition.originalPerGraveyardCard;
  const swap = hasMonsterStat(definition, "both") && field.swap;
  const source = calculating?.zeroSource;
  const fusion = source && cards.get(source.definitionId);
  const zeroAtk = !!source && fusion?.cardType === "monster" && !!fusion.zeroOpponentAtkWithSameNameFusionMaterial &&
    !suppressed?.(fusion, stockAt ? { counters: stockAt(source) } : source);
  const geminiAtkGain = definition.atkGainAfterGeminiSummon && (monster.geminiSummoned ||
    (definition.monsterTraits.includes("gemini") && hasEquippedGeminiStatus(cards, monster,
      ref => !!members?.get(ref.source.instanceId)?.nameNegated)))
    ? definition.atkGainAfterGeminiSummon : 0;
  const attackingDelta = battle && members ? grantedAtk(members, battle, monster.instanceId) : 0;
  const battleAtkGain = definition.atkWhileAttackingDefense && battle && members &&
    attackingDefense(members, battle, monster.instanceId) ? definition.atkWhileAttackingDefense : 0;
  const doubleBattleAtk = !!definition.doubleAtkAgainstAttribute && !!battle && !!members &&
    matchesBattleAttribute(cards, members, battle, monster.instanceId, definition.doubleAtkAgainstAttribute);
  const frozenStats = members?.get(monster.instanceId)?.frozenStats;
  const negated = !!monster.targetNegation || !!members?.get(monster.instanceId)?.nameNegated || !immune && deckSummonStatsNegated(cards, members, monster.instanceId, monster.spellTrapImmunity);
  if (!negated && !frozenStats && !definition.statsAboveHighestOtherNameAtk && !geminiAtkGain && !attackingDelta && !battleAtkGain && !doubleBattleAtk && !zeroAtk && !swap && monster.attackStatPoint === undefined && !definition.statPerOpponentActivation && !graveRule && !definition.originalPerFusionMaterial && !monster.synchroMaterialCount && !monster.statEquipment?.length &&
      !monster.counters && !handSize && !zoneMatches.total && !lifePointDifference && !field.sources.length && !field.finalHalves && !field.calculationAtk && !strongerTarget) return;
  const inputs: StatInputs = { geminiAtkGain, attackingDelta, battleAtkGain, doubleBattleAtk, zeroAtk, swap, suppressed: negated || !!suppressed?.(definition, monster), synchroMaterialCount: monster.synchroMaterialCount,
    fusionMaterialCount: monster.fusionMaterialCount,
    frozenStats, lifePointDifference,
    ...(strongerTarget && { strongerTarget }),
    replacedSynchroOriginal: monster.replacedSynchroOriginal,
    attackStatPoint: definition.halveOriginalAtkWhileAttacking ? monster.attackStatPoint : undefined,
    namedGraveyardCount: graveRule && members ? namedGraveyardCount(cards, controller, graveRule.definitionIds, members.values()) : 0,
    refs: monster.statEquipment ?? [], deltas: [], handSize, zoneMatches, field, counters: monster.counters };
  const increment = definition.statsAboveHighestOtherNameAtk;
  if (increment && members && typeof readOtherAtk === "function" && !inputs.suppressed && !inputs.frozenStats) {
    inputs.finalStats = () => {
      let highest = 0;
      for (const [instanceId, { monster, playerId, definitionId }] of members) {
        // Name identity is the definition id. Filter before any cross-monster read.
        if (!monster || definitionId === undefined || definitionId === definition.id) continue;
        const { ownerId, zoneIndex, zoneVersion } = monster;
        highest = Math.max(highest, readOtherAtk({ playerId, zoneIndex, card: { instanceId, definitionId, ownerId, zoneVersion } }));
      }
      return BigInt(highest) + BigInt(increment);
    };
  }
  for (const ref of inputs.refs) {
    const point = ref.established.timingPointId;
    // A host-granted bonus starts with this relation and depends on the host's effects.
    if (ref.member === "host_effect") {
      if (inputs.suppressed || ref.hostEffectId === undefined) continue;
      const action = monsterEquipmentAction(definition, ref.hostEffectId, false, ref.hostActionPath);
      if (action) inputs.deltas.push({ atk: action.atk, def: undefined, point });
      continue;
    }
    // Keep the relation for equip counts. Only the contribution from the Equip Card stops.
    if (immune || monster.spellTrapImmunity && !isSameCardObject(monster.spellTrapImmunity, ref.source)) continue;
    const equip = cards.get(ref.definitionId);
    if (ref.member === "source_effect" && ref.sourceEffectId !== undefined) {
      const action = monsterEquipmentAction(equip, ref.sourceEffectId, true);
      if (!action) throw new Error("Invalid self-equipment effect");
      inputs.deltas.push({ atk: action.atk, def: undefined, point });
      continue;
    }
    if (equip?.cardType !== "spell" || equip.spellType !== "equip" ||
        (equip.equipStat?.operation ?? "count_only") !== ref.member) throw new Error("Invalid Equip stat member");
    const member = members?.get(ref.source.instanceId);
    if ((member?.columnNegated || member?.nameNegated) && equip.negationProtection?.scope !== "card") continue;
    const stat = equip.equipStat;
    if (!stat) continue;
    if (stat.operation === "double_original_during_calculation") {
      if (calculating) inputs.doubleOriginal = { firstPoint: calculating.firstPoint };
      continue;
    }
    if (stat.operation === "add") {
      if (stat.addHalfTargetAtkDuringCalculation && calculating && targetAtk) {
        inputs.attackBonus ??= { count: 0, firstPoint: calculating.firstPoint, targetAtk };
        inputs.attackBonus.count++;
      }
      if (stat.addAtkToDefDuringCalculation && calculating?.inDefense) {
        inputs.defenseBonus ??= { count: 0, firstPoint: calculating.firstPoint };
        inputs.defenseBonus.count++;
      }
      inputs.deltas.push({ atk: stat.atk, def: stat.def, point });
      continue;
    }
    if (!players) throw new Error("Both Life Points required for an Equip stat reading");
    const own = players[ref.controllerId].lifePoints;
    const opposing = players[ref.controllerId === 0 ? 1 : 0].lifePoints;
    if (own === opposing) continue;
    const branch = own < opposing ? "lower" : "higher";
    if (stat.operation === "set_original_atk_by_lp") inputs.original = { value: stat[branch], point };
    else inputs.current = { scale: stat[branch], point };
  }
  return inputs;
}

export const statAxisSchema = z.enum(["atk", "def"]);
export const statOperationSchema = z.enum(["add", "set_current", "double_current", "halve_current", "swap_current", "halve_original", "set_original"]);
export function setsOriginal(operation: z.infer<typeof statOperationSchema>) {
  return operation === "halve_original" || operation === "set_original";
}
function setsCurrent(operation: z.infer<typeof statOperationSchema>) {
  return operation === "set_current" || operation === "double_current" || operation === "halve_current" || operation === "swap_current";
}
const modifierIdentity = {
  axis: statAxisSchema,
  activation: chainReferenceSchema,
  actionPath: z.union([z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]).readonly(),
    z.strictObject({ afterOpponentLink: z.number().int().nonnegative() })]),
};
export const opponentStatGainsSchema = z.array(z.strictObject({
  playerId: playerIdSchema, zoneIndex: z.number().int().nonnegative(),
  beforeAtk: z.number().int().nonnegative(), beforeDef: z.number().int().nonnegative(),
  afterAtk: z.number().int().nonnegative(), afterDef: z.number().int().nonnegative(),
})).min(1).readonly();
export const statComponentReferenceSchema = z.strictObject(modifierIdentity);
export const statPhaseDeadlineSchema = z.strictObject({
  type: z.literal("until_phase"), phase: rulesetPhaseSchema, boundary: z.enum(["start", "end"]), playerId: playerIdSchema,
});
export function expiresAtPhase(lifetime: MonsterStatModifier["lifetime"], phase: PlayingGameState["phase"],
  playerId: PlayerId, boundary: "start" | "end") {
  return lifetime.type === "until_phase" && lifetime.phase === phase && lifetime.playerId === playerId && lifetime.boundary === boundary;
}
export const monsterStatModifierSchema = z.strictObject({
  ...modifierIdentity,
  operation: statOperationSchema,
  onSummon: z.literal(true).optional(),
  selfOnly: z.literal(true).optional(),
  fromEffectSourceAtk: z.literal(true).optional(),
  fromBattleOpponentAtk: z.literal(true).optional(),
  fromOtherMemberAtkSum: z.literal(true).optional(),
  fromControllerAtkSum: z.literal(true).optional(),
  fromStatResult: z.literal(true).optional(),
  readTargetId: z.number().int().nonnegative().optional(),
  otherAxis: z.enum(["current", "original"]).optional(),
  capturedFieldSources: z.array(z.strictObject({
    card: cardObjectIdSchema, cycle: z.number().int().nonnegative(),
  })).min(1).readonly().optional(),
  // A signed delta for add, the captured (already rounded) setting otherwise.
  amount: z.number().int(),
  lifetime: z.union([
    statPhaseDeadlineSchema,
    z.strictObject({ type: z.literal("until_turn_end"), turnNumber: z.number().int().positive() }),
    z.strictObject({ type: z.literal("while_face_up") }),
    z.strictObject({ type: z.literal("until_calculation_end") }),
    z.strictObject({ type: z.literal("until_damage_step_end") }),
  ]),
}).refine(m => {
  const inputs = [m.otherAxis, m.readTargetId, m.fromStatResult, m.fromControllerAtkSum, m.fromOtherMemberAtkSum, m.fromEffectSourceAtk, m.fromBattleOpponentAtk].filter(value => value !== undefined);
  if (inputs.length > 1) return false;
  const dynamic = inputs.length === 1;
  if ("afterOpponentLink" in m.actionPath)
    return m.operation === "add" && !!m.selfOnly && m.lifetime.type === "while_face_up" && !dynamic && m.amount > 0;
  if (m.operation === "add") return m.amount !== 0 || dynamic || !!m.onSummon;
  if (dynamic && m.operation !== "set_current") return false;
  if (m.operation === "set_original") return m.amount >= 0 && !m.capturedFieldSources;
  return m.amount >= 0 && (setsCurrent(m.operation) || m.axis === "atk" && m.lifetime.type === "until_turn_end");
});
export type MonsterStatModifier = z.infer<typeof monsterStatModifierSchema>;

export type MonsterStatAxis = z.infer<typeof statAxisSchema>;
export type MonsterStatPurpose = "printed" | "original" | "current";
export type MonsterStatReading =
  | { readonly status: "value"; readonly value: number }
  | { readonly status: "missing" | "hidden" | "no_stat" | "question" };

export function hasMonsterStat(definition: CardDefinition | undefined, axis: MonsterStatAxis | "both") {
  return definition?.cardType === "monster" && (axis === "atk" || !definition.monsterTraits.includes("link"));
}

type StatAction = Extract<ResolutionAction, { actionType: "modify_monster_stat" }>;

export function statDropShortfall(action: StatAction, at: "activation" | "resolution",
  read: (axis: MonsterStatAxis) => number) {
  return action.operation === "add" && (action.fullDecrease === at || action.fullDecrease === "both") &&
    typeof action.amount === "number" &&
    (action.axis === "both" ? Math.min(read("atk"), read("def")) : read(action.axis)) < -action.amount;
}

export function liveStatDropShortfall(cards: Definitions, players: Players, card: CardObjectId,
  action: StatAction, at: "activation" | "resolution", damage: DamageContinuation | undefined) {
  return statDropShortfall(action, at, axis => {
    const value = readMonsterStat(cards, players, card, axis, "current", damage);
    return value.status === "value" ? value.value : 0;
  });
}

export function statAmount(action: StatAction) {
  return "amount" in action && typeof action.amount !== "number" ? action.amount : undefined;
}

export function statReadTarget(action: StatAction) {
  const amount = statAmount(action);
  return amount?.type === "target_stat" ? amount : undefined;
}

export function isStatGroup(source: StatAction["source"]) {
  return source.type === "selection" || source.type === "battle_pair" || source.type === "counter_payment_hosts" || source.type === "opponent_face_up_monsters" || source.type === "triggering_summons";
}

/** Group halving and setting affect a Link monster only on its existing axis. */
export function statAxes(definition: MonsterCardDefinition, action: StatAction): MonsterStatAxis[] {
  if (action.axis !== "both") return [action.axis];
  if (isStatGroup(action.source) && (action.operation === "halve_current" || action.operation === "set_current") &&
      !hasMonsterStat(definition, "def")) return ["atk"];
  return ["atk", "def"];
}

export function hasActionStats(definition: CardDefinition | undefined, action: StatAction) {
  return definition?.cardType === "monster" && (statAmount(action)?.type === "other_axis"
    ? hasMonsterStat(definition, "both") : statAxes(definition, action).every(axis => hasMonsterStat(definition, axis)));
}

/** Read a known definition without assuming its on-field value. */
export function readPrintedMonsterStat(definition: MonsterCardDefinition, axis: MonsterStatAxis): MonsterStatReading {
  const mark = definition[axis];
  if (mark === undefined) return { status: "no_stat" };
  return mark === "?" ? { status: "question" } : { status: "value", value: mark };
}

export function comparePrintedStats(left: MonsterStatReading, operator: NumericComparisonOperator | "same_mark",
  right: MonsterStatReading): boolean {
  if (operator === "same_mark" && left.status === "question") return right.status === "question";
  return left.status === "value" && right.status === "value" &&
    compareNumeric(left.value, operator === "same_mark" ? "eq" : operator, right.value);
}

/** For a slot already located in the caller's snapshot. Never recompute a frozen result here. */
export function readLocatedMonsterStat(definition: MonsterCardDefinition, monster: MonsterInstance,
  axis: MonsterStatAxis, purpose: MonsterStatPurpose, cards: Definitions, players: StatZonePlayers, controller: PlayerId, damage?: DamageContinuation, readingHighest = false): MonsterStatReading {
  if (monster.position === "face_down_defense") return { status: "hidden" };
  if (definition.id !== monster.definitionId) throw new Error("Mismatched monster definition");
  if (purpose === "printed") return readPrintedMonsterStat(definition, axis);
  if (!hasMonsterStat(definition, axis)) return { status: "no_stat" };
  const equipment = liveMonsterStatInputs(cards, monster, players, controller, damage, readingHighest);
  const read = purpose === "current" ? currentMonsterStat : originalMonsterStat;
  return { status: "value", value: read(definition, axis, monster.statModifiers, equipment) };
}

// Equipment is always Chain 1. Even a higher link of its own Chain resolves before it.
function beforePoint(modifier: MonsterStatModifier, point: number) {
  return ("afterOpponentLink" in modifier.actionPath
    ? modifier.actionPath.afterOpponentLink : modifier.activation.activationEvent.timingPointId) < point;
}

// Until a calculation Chain starts, all existing settings predate the window.
function beforeCalculation(setting: MonsterStatModifier, window: Pick<StatCalculation, "firstPoint">) {
  return window.firstPoint === undefined || beforePoint(setting, window.firstPoint);
}

function originalAxis(axis: MonsterStatAxis, inputs?: StatInputs) {
  return inputs?.swap ? (axis === "atk" ? "def" : "atk") : axis;
}

export function originalMonsterStat(definition: MonsterCardDefinition, axis: MonsterStatAxis,
  modifiers: readonly MonsterStatModifier[] = [], equipment?: StatInputs): number {
  // Only the original reading changes axes. Current settings and deltas keep their own axis.
  const source = originalAxis(axis, equipment);
  const once = modifiers.find(m => m.axis === source && setsOriginal(m.operation));
  const live = source === "atk" && equipment?.original;
  const setting = live && once && beforePoint(once, live.point) ? undefined : once;
  const base = setting?.amount ?? (live ? live.value : underlyingOriginal(definition, source, equipment));
  // A later one-shot setting already replaced the attacking value. An earlier Equip still updates beneath it.
  const attackPoint = axis === "atk" && !equipment?.suppressed ? equipment?.attackStatPoint : undefined;
  const adjusted = attackPoint !== undefined && (!setting || beforePoint(setting, attackPoint))
    ? Math.round(base / 2) : base;
  if (!equipment?.doubleOriginal) return adjusted;
  if (!Number.isSafeInteger(adjusted * 2)) throw new RangeError("Monster stat exceeds the safe integer range");
  return adjusted * 2;
}

function underlyingOriginal(definition: MonsterCardDefinition, axis: MonsterStatAxis, equipment?: StatInputs): number {
  const perCard = definition.originalPerGraveyardCard?.[axis];
  if (perCard && equipment && !equipment.suppressed) {
    const value = perCard * equipment.namedGraveyardCount;
    if (!Number.isSafeInteger(value)) throw new RangeError("Monster stat exceeds the safe integer range");
    return value;
  }
  const count = equipment?.fusionMaterialCount ?? equipment?.synchroMaterialCount;
  const perMaterial = equipment?.fusionMaterialCount ? definition.originalPerFusionMaterial?.[axis]
    : definition.originalPerSynchroMaterial?.[axis];
  const replaced = equipment?.replacedSynchroOriginal;
  return perMaterial && count && replaced !== axis && replaced !== "both"
    ? perMaterial * count : fieldBaseStat(definition[axis]);
}

export function counterStatRules(definition: MonsterCardDefinition) {
  const rules: NonNullable<MonsterCardDefinition["statPerCounter"]>[] = [];
  const bonus = definition.atkPerCounter;
  if (bonus) rules.push({ counterType: bonus.counterType, atk: bonus.amount });
  if (definition.statPerCounter) rules.push(definition.statPerCounter);
  return rules;
}

/** Shared arithmetic for a live host or the audited modifiers at a historical boundary. */
export function currentMonsterStat(definition: MonsterCardDefinition, axis: MonsterStatAxis,
  modifiers: readonly MonsterStatModifier[] = [], equipment?: StatInputs): number {
  const frozen = equipment?.frozenStats?.[axis];
  if (frozen !== undefined) return frozen;
  if (!modifiers.length && !equipment) return fieldBaseStat(definition[axis]);
  const original = originalMonsterStat(definition, axis, modifiers, equipment);
  const capture = modifiers.find(m => m.axis === axis && setsCurrent(m.operation));
  const live = axis === "atk" ? equipment?.current : undefined;
  const attackPoint = equipment?.suppressed ? undefined : equipment?.attackStatPoint;
  // Doubling the original masks an earlier setting, but does not reapply to a later current value.
  const maskedByDoubling = capture && equipment?.doubleOriginal && beforeCalculation(capture, equipment.doubleOriginal);
  const setting = maskedByDoubling || capture && axis === "atk" &&
    (attackPoint !== undefined && beforePoint(capture, attackPoint) ||
      live && beforePoint(capture, live.point) || equipment?.original && beforePoint(capture, equipment.original.point))
    ? undefined : capture;
  // Resolve the base before adding deltas. Only a one-shot current setting captures
  // earlier equipment deltas. A live setting masks earlier one-shot deltas instead.
  let value = setting ? BigInt(setting.amount) : live?.scale === "double" ? 2n * BigInt(original)
    : BigInt(live ? Math.round(original / 2) : original);
  if (axis === "atk" && equipment) value += BigInt(equipment.attackingDelta);
  // This continuous effect belongs to the face-up host, even at zero counters.
  // A later one-shot setting captures it until the setting expires.
  const hostActive = (!setting || setting.onSummon) && !equipment?.suppressed;
  if (hostActive && equipment) {
    if (axis === "atk") value += BigInt(equipment.geminiAtkGain) + BigInt(equipment.battleAtkGain) + BigInt(equipment.lifePointDifference);
    for (const rule of counterStatRules(definition)) {
      if (rule[axis]) value += BigInt(counterCount(equipment, rule.counterType)) * BigInt(rule[axis]);
    }
  }
  for (const modifier of modifiers) {
    if (modifier.axis !== axis || modifier.operation !== "add") continue;
    if (!setting && live && beforePoint(modifier, live.point)) continue;
    value += BigInt(modifier.amount);
  }
  for (const { source, rule, count } of equipment?.field.sources ?? []) {
    if (setting?.capturedFieldSources?.some(s => isSameCardObject(s.card, source.card) && s.cycle === source.cycle)) continue;
    value += BigInt(rule[axis] ?? 0) * BigInt(count);
  }
  const perMatch = definition.statPerMatchingCard?.[axis];
  const requiredPosition = definition.statPerMatchingCard?.allInPosition?.[axis];
  if (hostActive && perMatch && equipment && (!requiredPosition || equipment.zoneMatches.commonPosition === requiredPosition)) {
    const threshold = definition.statPerMatchingCard?.fixedAtLeast;
    const { total } = equipment.zoneMatches;
    const multiplier = threshold === undefined ? total : Number(total >= threshold);
    value += BigInt(perMatch) * BigInt(multiplier);
  }
  const perCard = definition.statPerHandCard?.[axis];
  if (hostActive && perCard && equipment) value += BigInt(perCard) * BigInt(equipment.handSize);
  // The host's count bonus already applies at zero Equips, unlike individual relation bonuses.
  const perEquip = axis === "atk" ? definition.atkPerEquip : definition.defPerEquip;
  if (hostActive && perEquip && equipment) value += BigInt(perEquip) * BigInt(equipment.refs.length);
  for (const change of equipment?.deltas ?? []) {
    if (setting && !beforePoint(setting, change.point)) continue;
    value += BigInt(change[axis] ?? 0);
  }
  // A current setting captures the previous reading, not the live final half.
  // Each source halves the recomputed total once, rounding odd points up.
  if (equipment) {
    for (let i = 0; i < equipment.field.finalHalves; i++) value = (value + 1n) / 2n;
  }
  // The field bonus applies again even if a current setting captured the boosted reading.
  if (axis === "atk" && equipment) value += equipment.field.calculationAtk;
  // Compare the current reading before this field bonus, including any newly captured setting.
  if (axis === "atk" && equipment?.strongerTarget && BigInt(equipment.strongerTarget()) > (value > 0n ? value : 0n))
    value += equipment.field.strongerTargetAtk;
  // A current setting made in this window captures the Equip bonus. Earlier settings
  // precede it, including all settings when no calculation Chain has started.
  const bonus = axis === "def" ? equipment?.defenseBonus : equipment?.attackBonus;
  if (bonus && (!setting || beforeCalculation(setting, bonus)))
    value += BigInt(bonus.count) * BigInt(bonus.targetAtk
      ? Math.round(bonus.targetAtk() / 2) : currentMonsterAtk(definition, modifiers, equipment));
  // Unlike a one-shot doubling, this applies again even after a current setting.
  if (axis === "atk" && equipment?.doubleBattleAtk && !equipment.suppressed) value *= 2n;
  // The battle opponent's continuous zero takes precedence over the Equip bonus.
  if (axis === "atk" && equipment?.zeroAtk) return 0;
  if (equipment?.finalStats) value = equipment.finalStats();
  if (value > Number.MAX_SAFE_INTEGER) throw new RangeError("Monster stat exceeds the safe integer range");
  return value > 0n ? Number(value) : 0;
}

export function currentMonsterAtk(definition: MonsterCardDefinition, modifiers?: readonly MonsterStatModifier[],
  equipment?: StatInputs): number {
  return currentMonsterStat(definition, "atk", modifiers, equipment);
}

/** Relocate an exact object across both controllers and all monster slots. */
export function readMonsterStat(cardsById: ReadonlyMap<CardDefinition["id"], CardDefinition>,
  players: StatZonePlayers, object: CardObjectId, axis: MonsterStatAxis, purpose: MonsterStatPurpose, damage?: DamageContinuation, readingHighest = false): MonsterStatReading {
  const located = locateMonsterObject(players, object);
  if (!located) return { status: "missing" };
  const { monster, playerId } = located;
  if (monster.position === "face_down_defense") return { status: "hidden" };
  const definition = cardsById.get(monster.definitionId);
  if (definition?.cardType !== "monster") throw new Error("Missing monster definition");
  return readLocatedMonsterStat(definition, monster, axis, purpose, cardsById, players, playerId, damage, readingHighest);
}

/** Establish the monster's own originals first. The summoning spell then freezes its independent gain. */
export function fusionStatModifiers(definition: MonsterCardDefinition, count: number, gainOriginalAtk: boolean,
  activation: MonsterStatModifier["activation"], actionPath: readonly [number, number], inputs?: StatInputs) {
  const identity = { activation, actionPath, onSummon: true, lifetime: { type: "while_face_up" } } as const;
  const modifiers: MonsterStatModifier[] = [];
  for (const axis of ["atk", "def"] as const) {
    const rate = definition.originalPerFusionMaterial?.[axis];
    if (!rate || inputs?.suppressed) continue;
    const amount = rate * count;
    if (!Number.isSafeInteger(amount)) throw new RangeError("Fusion original exceeds the safe integer range");
    modifiers.push({ ...identity, axis, operation: "set_original", amount, selfOnly: true });
  }
  if (gainOriginalAtk) modifiers.push({ ...identity, axis: "atk", operation: "add",
    amount: originalMonsterStat(definition, "atk", modifiers, inputs) });
  return modifiers;
}

/** The summon sets the entering object's current value before continuous gains start. */
export function summonStatModifiers(definition: MonsterCardDefinition,
  change: NonNullable<SpecialSummonAction["statChange"]>,
  activation: MonsterStatModifier["activation"], actionPath: readonly [number, number], inputs?: StatInputs): MonsterStatModifier[] {
  const axes: MonsterStatAxis[] = change.axis === "both" ? ["atk", "def"] : [change.axis];
  return axes.map(axis => {
    const base = fieldBaseStat(definition[originalAxis(axis, inputs)]);
    const amount = change.operation === "set_current" || change.operation === "add" ? change.amount :
      change.operation === "double_current" ? base * 2 : Math.round(base / 2);
    return { axis, operation: change.operation, activation, actionPath, amount,
      onSummon: true, lifetime: { type: "while_face_up" } };
  });
}

export function tokenStatModifiers(definition: MonsterCardDefinition, amounts: StatAmounts,
  activation: MonsterStatModifier["activation"], path: readonly [number, number]) {
  return (["atk", "def"] as const).flatMap(axis => summonStatModifiers(definition,
    { axis, operation: "set_current", amount: readStatAmount(amounts, { axis, quantity: "actual" }) }, activation, path));
}

/** Resolve all components from the same pre-action host, also used to audit a historical group. */
export function captureMonsterStats(definition: MonsterCardDefinition, previous: readonly MonsterStatModifier[],
  action: StatAction, resolution: readonly ResolutionSegment[],
  identity: Pick<MonsterStatModifier, "activation" | "actionPath">, turnNumber: number, activatingPlayerId: PlayerId, equipment?: StatInputs,
  targetValue?: number, statAmounts?: StatAmounts) {
  // Scope belongs to the whole activated member, not the chosen host or its other effects.
  const selfOnly = action.source.type === "effect_source" && !resolution.some(segment =>
    segment.actions.some(a => a.actionType === "modify_monster_stat" && (a.source.type === "target" || a.source.type === "declared_attack_target" || isStatGroup(a.source))));
  const axes = statAxes(definition, action);
  const lifetime: MonsterStatModifier["lifetime"] = action.lifetime.type === "until_turn_end"
    ? { type: "until_turn_end", turnNumber } : action.lifetime.type === "until_phase"
    ? { type: "until_phase", phase: action.lifetime.phase, boundary: action.lifetime.boundary,
        playerId: action.lifetime.relativePlayer === "self" ? activatingPlayerId : activatingPlayerId === 0 ? 1 : 0 }
    : action.lifetime;
  const replaces = (m: MonsterStatModifier) => axes.includes(m.axis) && (setsCurrent(action.operation)
    ? !setsOriginal(m.operation) : setsOriginal(action.operation) && m.operation !== "add");
  const prior = axes.map(axis => currentMonsterStat(definition, axis, previous, equipment));
  const components = axes.map((axis, index) => {
    const before = prior[index]!;
    const cross = statAmount(action);
    const read = cross?.type === "other_axis" && cross.purpose === "original" ? originalMonsterStat : currentMonsterStat;
    const external = cross?.type === "effect_source_atk" || cross?.type === "target_stat" || cross?.type === "controller_atk_sum" ||
      cross?.type === "other_member_atk_sum" || cross?.type === "battle_opponent_atk";
    if (external && targetValue === undefined) throw Error("Missing external stat value");
    const readValue = action.operation === "swap_current" ? prior[1 - index]! :
      cross?.type === "stat_result" ? readStatAmount(statAmounts, cross) :
      external ? targetValue! : cross ? read(definition, axis === "atk" ? "def" : "atk", previous, equipment) :
      setsOriginal(action.operation) ? originalMonsterStat(definition, axis, previous, equipment) : before;
    const amount = action.operation === "swap_current" ? readValue :
      cross ? ("subtract" in cross && cross.subtract ? -readValue : readValue) :
      "amount" in action && typeof action.amount === "number" ? action.amount :
      action.operation === "double_current" ? readValue * 2 : Math.round(readValue / 2);
    const captured = setsCurrent(action.operation) && equipment &&
      [...new Set(equipment.field.sources.filter(s => s.rule[axis]).map(s => s.source))];
    const modifier: MonsterStatModifier = { ...identity, axis, operation: action.operation, amount, lifetime,
      ...(selfOnly && { selfOnly: true }),
      ...(cross?.type === "effect_source_atk" && { fromEffectSourceAtk: true }),
      ...(cross?.type === "battle_opponent_atk" && { fromBattleOpponentAtk: true }),
      ...(cross?.type === "other_member_atk_sum" && { fromOtherMemberAtkSum: true }),
      ...(cross?.type === "controller_atk_sum" && { fromControllerAtkSum: true }),
      ...(cross?.type === "stat_result" && { fromStatResult: true }),
      ...(cross?.type === "other_axis" && { otherAxis: cross.purpose }),
      ...(cross?.type === "target_stat" && { readTargetId: cross.targetID }),
      ...(captured && captured.length > 0 && { capturedFieldSources: captured }) };
    const replaced = previous.filter(m => m.axis === axis && replaces(m))
      .map(({ activation, actionPath, axis }) => ({ activation, actionPath, axis }));
    return { before, readValue, modifier, replaced };
  });
  const modifiers = [...previous.filter(m => !replaces(m)), ...components.map(c => c.modifier)];
  // Procedure originals are established once, unlike a live per-card bonus.
  // Keep the count for the other axis, but never reconstruct a replaced value at expiry.
  const priorAxis = equipment?.replacedSynchroOriginal;
  const synchro: SynchroStatBasis | undefined = (equipment?.synchroMaterialCount || equipment?.fusionMaterialCount) &&
    setsOriginal(action.operation) && axes.some(axis => equipment.fusionMaterialCount
      ? definition.originalPerFusionMaterial?.[axis] : definition.originalPerSynchroMaterial?.[axis])
    ? { ...(equipment.fusionMaterialCount ? { fusionMaterialCount: equipment.fusionMaterialCount }
          : { synchroMaterialCount: equipment.synchroMaterialCount }),
        replacedSynchroOriginal: priorAxis && priorAxis !== action.axis ? "both" : action.axis }
    : undefined;
  return { modifiers, synchro, changes: components.map(c => ({
    ...c, after: currentMonsterStat(definition, c.modifier.axis, modifiers, equipment),
  })) };
}

/** A continuous gain belongs to this completed opposing link. It has no resolution action of its own. */
export function gainAfterActivation(definition: MonsterCardDefinition, activation: MonsterStatModifier["activation"], afterOpponentLink: number,
  previous: readonly MonsterStatModifier[], inputs: StatInputs | undefined) {
  const rule = definition.statPerOpponentActivation;
  if (!rule || inputs?.suppressed) return;
  const beforeAtk = currentMonsterStat(definition, "atk", previous, inputs);
  if (beforeAtk >= rule.belowAtk) return;
  const beforeDef = currentMonsterStat(definition, "def", previous, inputs);
  const additions = (["atk", "def"] as const).map((axis): MonsterStatModifier => ({
    activation, actionPath: { afterOpponentLink }, axis, operation: "add", amount: rule.amount,
    lifetime: { type: "while_face_up" }, selfOnly: true,
  }));
  const modifiers = [...previous, ...additions];
  return { modifiers, change: { beforeAtk, beforeDef,
    afterAtk: currentMonsterStat(definition, "atk", modifiers, inputs),
    afterDef: currentMonsterStat(definition, "def", modifiers, inputs) } };
}
