import { fieldTributeResult } from "./effects/field-tribute.js";
import { meetsTargetDistribution } from "./effects/target.js";
import { declaresSelfTrapImmunity } from "../domain/monster-properties.js";
import { blocksOtherSpellTrap } from "./effects/spell-trap-immunity.js";
import { summonBatch, summonCondition } from "./summon-success.js";
import { groupStatHosts } from "./effects/modify-monster-stat.js";
import { battlePairAt, battleParticipantAt, ownCombatant } from "./battle-participant.js";
import { freezeStatAmounts, readStatAmount, type StatAmounts } from "../domain/stat-result.js";
import { changedSinceActivation } from "./effects/opponent-stat-gain.js";
import { fieldProtection, statZoneDependencies, suppressedStatSources, suppressesStatsOf, providesFieldStats } from "../domain/stat-zone-count.js";
import { statZoneSnapshot, trackStatZone } from "./stat-zone-history.js";
import { counterCount, type CounterHost } from "../domain/card-counters.js";
import { isSuccessFact } from "./effects/success-fact.js";
import { classifyDamageStepEffect, statDeadlinesAllowActivation } from "./damage-effect-eligibility.js";
import { matchesMonsterFilter } from "./card-filter.js";
import { phaseAllows } from "./rules/phase-capabilities.js";
import { hasLevel } from "./materials/level.js";
import { assertMovementPayments } from "./activation-payment-history.js";
import { sharesOriginalName } from "../domain/original-name.js";
import { declaresDeckBanishment, type MonsterCardDefinition, type ResolutionAction, requiresFaceUpChange, spellEffectForActivation, materialSummonOf, spellTypeOf } from "../domain/card.js";
import { isSameCardObject, type CardObjectId } from "../domain/card-object.js";
import type { ChainReference } from "../domain/chain.js";
import { materialSteps } from "./material-prefix-validation.js";
import { damageBehindSummon } from "./trigger-event-predicate.js";
import { isStatGroup, fusionStatModifiers, tokenStatModifiers, summonStatModifiers, gainAfterActivation, expiresAtPhase, statDropShortfall, counterStatRules, captureMonsterStats, currentMonsterStat, originalMonsterStat, statAxes, hasActionStats, hasMonsterStat, statAmount, statReadTarget, monsterStatInputs, monsterEquipmentAction, statEquipmentMember,
  liveStatBattle, type SynchroStatBasis, type StatBattle, type StatCalculation, type StatEquipment, type MonsterStatModifier } from "../domain/monster-stat.js";
import { locateMonsterObject, monsterSlots } from "../domain/monster-zones.js";
import type { CardInstance, GameState, PlayingGameState } from "../domain/state.js";
import { domainEventSchema, type CardEventReference, type DomainEvent, type GameTimeline, type TimingPoint } from "../domain/timeline.js";
import { trackZeroLifePoints } from "./life-point-validation.js";
import { actionRuns } from "./simultaneous-history.js";
import { isActivationEvent, bindHistoryChainReference, bindHistoryActivationDefinition, historyEventAt, resolutionTargetsAt, sameHistoryIdentity as same } from "./history-binding.js";
import { eligibleFusionRecipe, compileFusionRecipe, compileSynchroRecipe, fieldAtkRequirements, thawMaterialAtk,
  type FrozenMaterialAtk } from "./materials/compile.js";
import type { RuleContext } from "./rules/context.js";
import { assertStatEquipmentPairs } from "./equip.js";
import { cardEventReference } from "./timeline.js";

type Definitions = Pick<RuleContext, "cardsById">;
type StatCounters = Map<string, Readonly<Record<string, number>>>;
type TargetNegations = Map<string, Extract<DomainEvent, { type: "monster_negation" }>["negation"]>;
type HandSizes = [number, number];
type Boundary = Definitions & { players: Record<0 | 1, { lifePoints: number }> | undefined; handSizes: HandSizes;
  otherImmunities: Set<string>;
  immunities: Map<string, CardObjectId>;
  targetNegations: TargetNegations;
  duringCalculation: boolean;
  battle: StatBattle | undefined; calculating: Map<string, StatCalculation>; attackPoints: Map<string, number>; synchroBases: Map<string, SynchroStatBasis>; counters: StatCounters; zones: ReturnType<typeof statZoneSnapshot> };

// Rebuild the turn restriction from the actual movement, including field entries after it.
function trackNameNegations(context: Definitions, timeline: GameTimeline, event: DomainEvent,
  names: Set<number>, zones: NonNullable<Boundary["zones"]>) {
  if (event.type === "turn_ended" && names.size) {
    names.clear();
    for (const member of zones.values()) delete member.nameNegated;
    return;
  }
  if (event.type !== "card_moved" && event.type !== "battle_position_changed" &&
      event.type !== "spell_activated" && event.type !== "trap_activated") return;
  if (event.type === "card_moved" && event.fromObject.zone === "deck" && event.toObject.zone === "banished" &&
      "source" in event.cause && event.cause.source === "effect_resolution") {
    const activation = historyEventAt(timeline, event.cause.activationEvent);
    if (activation.type === "spell_activated" && activation.declaredNameId !== undefined) {
      const effect = bindHistoryActivationDefinition(context, activation).effect;
      if (effect && "resolution" in effect && declaresDeckBanishment(effect)) names.add(event.card.definitionId);
    }
  }
  if (!names.size) return;
  for (const member of zones.values()) {
    if (member.zone !== "field" || member.definitionId === undefined) continue;
    const definition = context.cardsById.get(member.definitionId);
    if (!definition) continue;
    for (const id of names) {
      const source = context.cardsById.get(id);
      if (source && sharesOriginalName(source, definition)) member.nameNegated = true;
    }
  }
}

function updateHandSizes(sizes: HandSizes, event: DomainEvent, direction: 1 | -1) {
  if (event.type !== "card_moved") return;
  if (event.fromObject.zone === "hand") sizes[event.fromObject.playerId] -= direction;
  if (event.toObject.zone === "hand") sizes[event.toObject.playerId] += direction;
}

type Applied = Extract<DomainEvent, { type: "monster_stat_applied" }>;
type Expired = Extract<DomainEvent, { type: "monster_stat_expired" }>;
type Host = Pick<Applied, "card" | "playerId" | "zoneIndex">;
type StatAvailability = "target_missing" | "no_eligible_cards" | "face_up";
type Active = Map<string, Host & { modifiers: MonsterStatModifier[]; statEquipment: StatEquipment[] }>;

function removeSelfOnlyModifiers(active: Active, id: string) {
  const host = active.get(id);
  if (!host) return;
  host.modifiers = host.modifiers.filter(m => !m.selfOnly);
  if (!host.modifiers.length && !host.statEquipment.length) active.delete(id);
}

const key = (card: CardObjectId) => card.instanceId + "@" + card.zoneVersion;

function collectHosts(state: GameState): Active {
  const active: Active = new Map();
  for (const playerId of [0, 1] as const) {
    for (const [zoneIndex, monster] of monsterSlots(state.players[playerId]).entries()) {
      if (!monster || !monster.statModifiers && !monster.statEquipment) continue;
      if (monster.statModifiers?.length === 0 || monster.statEquipment?.length === 0 ||
          monster.position === "face_down_defense" || active.has(key(monster)) ||
          (state.status === "playing" && monster.statModifiers?.some(m =>
            m.lifetime.type === "until_damage_step_end" ? !state.battleContinuation :
            m.lifetime.type === "until_calculation_end" ? state.battleContinuation?.calculation.status !== "not_calculated" :
            m.lifetime.type === "until_turn_end" && m.lifetime.turnNumber !== state.turnNumber)))
        throw new Error("Invalid monster stat host or lifetime");
      active.set(key(monster), { card: cardEventReference(monster), playerId, zoneIndex,
        modifiers: [...monster.statModifiers ?? []], statEquipment: [...monster.statEquipment ?? []] });
    }
  }
  return active;
}

function isStatActivation(context: Definitions, event: DomainEvent) {
  if (!isActivationEvent(event)) return false;
  const acquired = event.type === "monster_effect_activated" ? event.acquiredDefinitionId : undefined;
  return context.cardsById.get(acquired ?? event.card.definitionId)?.effects?.some(effect =>
    "resolution" in effect && effect.effectId === event.effectId && effect.resolution.some(segment =>
      segment.actions.some(action => action.actionType === "modify_monster_stat" || action.actionType === "compare_original_stats" ||
        action.actionType === "protect_battle_pair")));
}

function isStatCardResolution(context: Definitions, timeline: GameTimeline, cause: DomainEvent["cause"]) {
  return "source" in cause && cause.source === "effect_resolution" &&
    isStatActivation(context, historyEventAt(timeline, cause.activationEvent));
}

function bindStatTargets(context: Definitions, timeline: GameTimeline, ref: ChainReference, phase: "activation" | "resolution", before?: PlayingGameState) {
  const { event, member } = bindHistoryChainReference(timeline, ref);
  const { definition, effect, procedure } = bindHistoryActivationDefinition(context, event);
  const point = timeline.timingPoints.find(p => p.timingPointId === ref.activationEvent.timingPointId)!;
  const selections = point.eventGroups.flatMap(g => g.events).filter(e => e.type === "target_selected");
  const { battleStep, damageTiming } = event.activationContext;
  if (!effect || !("resolution" in effect) || !procedure) throw Error("Missing stat activation");
  const cardActivation = event.type === "spell_activated" || event.type === "trap_activated";
  const speed = cardActivation && definition.cardType === "trap" ? definition.trapType === "counter" ? 3 : 2 :
    cardActivation && definition.cardType === "spell" ? spellTypeOf(definition) === "quick_play" ? 2 : 1 :
    "spellSpeed" in effect ? effect.spellSpeed ?? 1 : 1;
  const trigger = "activationType" in effect && effect.activationType === "trigger";
  const input = cardActivation ? "activate_" + definition.cardType : "activate_" + definition.cardType + "_effect";
  const eligibility = classifyDamageStepEffect(effect, { definition, activationKind: cardActivation ? "card_activation" : "effect_activation" });
  if (!statDeadlinesAllowActivation(effect, battleStep === "damage" && !!damageTiming,
      damageTiming !== "after_calculation" && damageTiming !== "end"))
    throw Error("Stat modifier outside its battle window");
  if (member.spellSpeed !== speed ||
      (event.type === "spell_activated" && speed === 1 && (member.chainNumber !== 1 ||
        event.activationContext.turnPlayerId !== event.playerId || !phaseAllows(event.activationContext.phase, "activate_spell"))) ||
      (battleStep === "damage" && !trigger && !eligibility.throughoutDamageStep &&
        !(eligibility.startAndBeforeCalculationOnly && (damageTiming === "start" || damageTiming === "before_calculation")) &&
        !("activationEligibility" in effect && effect.activationEligibility?.type === "damage_timing" &&
          effect.activationEligibility.timing === damageTiming)) ||
      !("inputType" in event.cause) || (event.cause.inputType !== input && !(trigger && event.cause.inputType === "select_trigger_effect")) ||
      event.cause.playerId !== event.playerId || (event.cause.inputType !== "select_trigger_effect" &&
        (!("cardInstanceId" in event.cause) || event.cause.cardInstanceId !== event.card.instanceId)) ||
      ("effectId" in event.cause && event.cause.effectId !== undefined && event.cause.effectId !== event.effectId) ||
      selections.some(target => !same(target.cause, event.cause) ||
        !procedure.activation.some(a => a.selection.target.targetID === target.targetId) ||
        !point.eventGroups.slice(0, ref.activationEvent.eventGroupId).some(g => g.events.includes(target))))
    throw new Error("Stat change requires its own earlier activation selections");
  const effective = phase === "activation" ? selections : resolutionTargetsAt(timeline, ref.activationEvent);
  const selectedFor = (targetID: number, eligible: (card: CardEventReference) => boolean, turnsFaceUp = false) => {
    const selected = effective.filter(e => e.targetId === targetID);
    const declaration = procedure.activation.find(a => a.selection.target.targetID === targetID)?.selection.target;
    if (!declaration || selected.length < declaration.count.minimum || selected.length > declaration.count.maximum ||
        new Set(selected.map(t => t.card.instanceId)).size !== selected.length ||
        !meetsTargetDistribution(declaration, selected.map(t => t.location), event.playerId))
      throw new Error("Incorrect stat target selection");
    for (const target of selected) {
      const hidden = target.location.presentation === "face_down";
      if (target.location.zone !== "monster_zone" || (hidden && !turnsFaceUp) ||
          (declaration.exclude && isSameCardObject(event.card, target.card)) ||
          !eligible(target.card))
        throw new Error("Stat action requires face-up targets with the declared axis");
      const { playerId, zoneIndex } = target.location;
      const located = before && locateMonsterObject(before.players, target.card);
      if (before && (!located || (located.monster.position === "face_down_defense") !== hidden ||
          !same(cardEventReference(located.monster), target.card) ||
          located.zoneIndex !== zoneIndex || located.playerId !== playerId))
        throw new Error("Stat selection must identify the monster at the original address");
      // Historical selections record face-up visibility, but not attack vs defense.
      const positions = located ? [located.monster.position] : hidden ? ["face_down_defense"] as const : ["attack", "face_up_defense"] as const;
      if (!positions.some(position => matchesMonsterFilter(context, event.playerId, declaration.filter,
          { playerId, zoneIndex, card: { ...target.card, position } })))
        throw new Error("Stat target does not match its activation filter");
    }
    return selected;
  };
  const changes = effect.resolution.flatMap((segment, i) => segment.actions.flatMap<StatChange>((action, j) => {
    if (action.actionType !== "modify_monster_stat") return [];
    const read = statReadTarget(action);
    if (action.source.type === "battle_pair") {
      const selected = battlePairAt(timeline, point.timingPointId)
        .map(({ card, ...location }) => ({ card, location, targetId: undefined }));
      return [{ action, selected, reading: undefined, actionPath: [i, j] as const }];
    }
    const opponent = statAmount(action)?.type === "battle_opponent_atk"
      ? battleParticipantAt(timeline, point.timingPointId, event.playerId === 0 ? 1 : 0) : undefined;
    const reading = statAmount(action)?.type === "effect_source_atk" && event.type === "monster_effect_activated"
      ? { card: event.card, targetId: undefined, location: { zone: "monster_zone" as const,
          playerId: event.playerId, zoneIndex: event.zoneIndex } }
      : opponent ? { card: opponent.card, targetId: undefined,
      location: { zone: "monster_zone" as const, playerId: opponent.controllerId, zoneIndex: opponent.zoneIndex } }
      : read && selectedFor(read.targetID, card => hasMonsterStat(context.cardsById.get(card.definitionId), read.axis))[0];
    const source = action.source;
    if (isStatGroup(source))
      return [{ action, reading, selected: [], actionPath: [i, j] as const }];
    if (source.type === "declared_attack_target") {
      const declaration = event.type === "monster_effect_activated" && event.triggerEvent && historyEventAt(timeline, event.triggerEvent);
      if (!declaration || declaration.type !== "attack_declared" || declaration.target.type !== "monster")
        throw Error("Stat change requires a declared monster target");
      const { card, playerId, zoneIndex } = declaration.target;
      const location = { zone: "monster_zone" as const, playerId, zoneIndex };
      return [{ action, reading, selected: [{ card, location, targetId: undefined }], actionPath: [i, j] as const }];
    }
    if (source.type === "controller_battle_monster") {
      const { card, zoneIndex } = battleParticipantAt(timeline, point.timingPointId, event.playerId);
      const location = { zone: "monster_zone" as const, playerId: event.playerId, zoneIndex };
      return [{ action, reading, selected: [{ card, location, targetId: undefined }], actionPath: [i, j] as const }];
    }
    if (source.type === "effect_source") {
      const located = before && locateMonsterObject(before.players, event.card);
      if (event.type !== "monster_effect_activated" || event.sourceZone !== "monster_zone" ||
          !hasActionStats(definition, action) || before && (!located || located.playerId !== event.playerId ||
            located.zoneIndex !== event.zoneIndex || located.monster.position === "face_down_defense" ||
            !same(cardEventReference(located.monster), event.card)))
        throw new Error("Stat source must be the activating face-up monster");
      const location = { zone: event.sourceZone, playerId: event.playerId, zoneIndex: event.zoneIndex };
      return [{ action, reading, selected: [{ card: event.card, location, targetId: undefined }], actionPath: [i, j] as const }];
    }
    const selected = selectedFor(source.targetID, card => hasActionStats(context.cardsById.get(card.definitionId), action),
      requiresFaceUpChange(effect.resolution, source.targetID, action.requires?.resultID));
    return [{ action, reading, selected, actionPath: [i, j] as const }];
  }));
  const comparison = effect.resolution.flatMap(segment => segment.actions.filter(a => a.actionType === "compare_original_stats"));
  const protection = effect.resolution.flatMap(segment => segment.actions.filter(a => a.actionType === "protect_battle_pair"));
  if (protection.length) {
    const own = battlePairAt(timeline, point.timingPointId).find(p => p.playerId === event.playerId);
    const participant = own && context.cardsById.get(own.card.definitionId);
    const eligibility = "activationEligibility" in effect && effect.activationEligibility;
    if (battleStep !== "damage" || damageTiming !== "calculation" || !eligibility || eligibility.type !== "damage_timing" ||
        typeof eligibility.condition !== "object" || participant?.cardType !== "monster" ||
        eligibility.condition.cardFieldId && !participant.cardFields?.includes(eligibility.condition.cardFieldId))
      throw Error("Protection requires a matching battle pair");
  }
  if (!changes.length && !comparison.length && !protection.length) throw new Error("Missing stat action in activated effect");
  if (comparison.length && (battleStep !== "damage" || !damageTiming || damageTiming === "after_calculation" ||
      damageTiming === "end" || before && before.battleContinuation?.target.type !== "monster"))
    throw new Error("Original comparison requires a pending monster battle");
  const condition = summonCondition(effect);
  const summons = condition && "triggerEvent" in event && event.triggerEvent
    ? summonBatch(timeline, event.triggerEvent, condition) : undefined;
  const payments = changes.some(c => c.action.source.type === "counter_payment_hosts") ||
      effect.resolution.some(s => s.actions.some(a => a.actionType === "selection" &&
        a.selection.type === "choose_cards" && a.selection.countFromCostID !== undefined))
    ? assertMovementPayments(context, point, event, procedure) : undefined;
  return { event, changes, comparison, protection, ref, effect, definition, summons, payments };
}

function matchesHost(host: Host, other: Host) {
  return same(host.card, other.card) && host.playerId === other.playerId && host.zoneIndex === other.zoneIndex;
}

function hasPendingExpiry(active: Active) {
  return [...active.values()].some(host => host.modifiers.some(m => m.lifetime.type === "until_turn_end"));
}

function assertExpiry(active: Active, point: TimingPoint, index: number, event: Expired) {
  const group = point.eventGroups[index]!;
  const end = point.eventGroups[index + 1]?.events[0];
  const host = active.get(key(event.card));
  const lifetime = event.modifier.lifetime.type;
  const next = host?.modifiers.findIndex(m => same(m.lifetime, event.modifier.lifetime)) ?? -1;
  if (lifetime === "until_phase") {
    if (!["phase_transition_completed", "phase_started", "turn_ended"].includes(point.closedBy) ||
        !end || (end.type !== "phase_started" && end.type !== "phase_ended") ||
        !expiresAtPhase(event.modifier.lifetime, end.phase, end.playerId, end.type === "phase_started" ? "start" : "end") ||
        group.events.some(e => e.type !== "monster_stat_expired") ||
        !host || !matchesHost(host, event) || !same(host.modifiers[next], event.modifier))
      throw Error("Invalid stat expiry at phase boundary");
  } else if (lifetime === "until_calculation_end" || lifetime === "until_damage_step_end") {
    const calculation = lifetime === "until_calculation_end";
    if (point.closedBy !== (calculation ? "damage_timing_transition_completed" : "battle_step_transition_completed") || index !== 0 ||
        end?.type !== "damage_timing_ended" || end.timing !== (calculation ? "calculation" : "end") || !same(event.cause, end.cause) ||
        group.events.some(e => e.type !== "monster_stat_expired") ||
        !host || !matchesHost(host, event) || !same(host.modifiers[next], event.modifier))
      throw Error("Invalid stat expiry in damage step");
  } else if (point.closedBy !== "turn_ended" || end?.type !== "turn_ended" ||
      !point.eventGroups.slice(0, index).some(g => g.events.some(e =>
        e.type === "phase_ended" && e.phase === "end" && e.playerId === end.playerId)) ||
      group.events.some(e => e.type !== "monster_stat_expired") ||
      !("source" in event.cause) || event.cause.source !== "rule" || event.cause.rule !== "turn_end_influence_expiry" ||
      event.cause.turnNumber !== end.turnNumber || event.cause.playerId !== end.playerId ||
      !host || !matchesHost(host, event) || !same(host.modifiers[next], event.modifier))
    throw new Error("Stat expiry requires one batch of exact active modifiers at actual turn end");
  host.modifiers.splice(next, 1);
  if (!host.modifiers.length && !host.statEquipment.length) active.delete(key(event.card));
}

function assertStatNegation(timeline: GameTimeline, point: TimingPoint,
  resolved: Extract<DomainEvent, { type: "chain_resolved" }>, ref: ChainReference) {
  if (resolved.counterNegation || resolved.fieldNegation || resolved.targetNegation) return;
  if (!resolved.negationSource || !timeline.timingPoints.some(p => p.timingPointId < point.timingPointId &&
      p.eventGroups.some(g => g.events.some(e => e.type === "chain_effect_negated" &&
        same(e.target, ref) && same(e.source, resolved.negationSource)))))
    throw new Error("Negated stat resolution requires its earlier negation");
}

type StatLink = ReturnType<typeof bindStatTargets>;
type StatChange = {
  action: Extract<ResolutionAction, { actionType: "modify_monster_stat" }>;
  actionPath: readonly [number, number];
  reading: StatChange["selected"][number] | undefined;
  frozenRead?: number;
  groupInputs?: { active: Active; synchroBases: Boundary["synchroBases"] };
  selected: readonly (Pick<Extract<DomainEvent, { type: "target_selected" }>, "card" | "location"> &
    { targetId: number | undefined })[];
};
type StatResult = { statAmounts: StatAmounts | undefined; link: StatLink; change: StatChange; target: StatChange["selected"][number]; events: readonly DomainEvent[] };

function isStatResult(event: DomainEvent) {
  return event.type === "monster_stat_applied" ||
    event.type === "effect_not_applied" && event.actionType === "modify_monster_stat";
}

// Bind ordered results within one resolution, then fold them at their actual
// event boundaries so intervening changes to the host or LP are visible.
function bindStatResults(context: Definitions, timeline: GameTimeline, points: readonly TimingPoint[], before?: PlayingGameState) {
  const results = new Map<DomainEvent, StatResult>();
  const comparisons = new Set<DomainEvent>();
  const protections = new Map<DomainEvent, (0 | 1)[]>();
  const emptyGroups = new Set<DomainEvent>();
  const completed = new Set<string>();
  let segments: TimingPoint[] = [];
  for (const point of points) {
    if (point.closedBy === "effect_resolution_segment_completed") {
      segments.push(point);
      continue;
    }
    if (point.closedBy === "effect_resolution_completed") {
      for (const [index, group] of point.eventGroups.entries()) {
        const end = group.events[0];
        if (!end || !(end.type === "chain_resolved" || end.type === "game_finished" && end.reason === "deck_out")) continue;
        const cause = end.cause;
        if (!("source" in cause) || cause.source !== "effect_resolution" || !isStatCardResolution(context, timeline, cause)) continue;
        const { activationEvent } = cause;
        const member = end.type === "chain_resolved" ? end :
          timeline.timingPoints.find(p => p.timingPointId === activationEvent.timingPointId)
            ?.eventGroups[activationEvent.eventGroupId]?.events.find(e => e.type === "chain_added");
        if (!member) throw new Error("Missing stat resolution member");
        const ref = { activationEvent, sequenceId: member.sequenceId, chainNumber: member.chainNumber };
        const id = ref.sequenceId + ":" + ref.chainNumber;
        const link = bindStatTargets(context, timeline, ref, "resolution");
        const { event } = link;
        if (completed.has(id) || point.timingPointId <= activationEvent.timingPointId ||
            !same(cause.sourceCard, event.card) || cause.activatingPlayerId !== event.playerId ||
            (before && event.activationContext.turnNumber !== before.turnNumber))
          throw new Error("Stat resolution does not match the original Chain");
        completed.add(id);
        if (before) {
          const resolving = before.chainLifecycle;
          const current = resolving?.status === "chain_resolving" ? resolving.chains[resolving.currentChainNumber - 1] : undefined;
          if (!current || current.sequenceId !== ref.sequenceId || current.chainNumber !== ref.chainNumber ||
              !same(current.activationEvent, activationEvent) ||
              !same(current.effectNegation?.source, end.type === "chain_resolved" ? end.negationSource : undefined))
            throw new Error("Stat resolution requires the current link and its actual negation status");
        }
        if (end.type === "chain_resolved" && end.outcome === "effect_negated") {
          assertStatNegation(timeline, point, end, ref);
          continue;
        }
        const { definition } = link;
        const requiredSource = definition.cardType === "trap" && definition.trapType === "continuous" ? "continuous_trap" :
          definition.cardType === "spell" && (definition.spellType === "continuous" || definition.spellType === "field")
            ? "continuous_spell" : definition.cardType === "spell" && definition.spellType === "equip" &&
              event.type === "spell_effect_activated" ? "equip_spell" : undefined;
        if (requiredSource) {
          const left = timeline.timingPoints.some(p => p.timingPointId > activationEvent.timingPointId &&
            p.timingPointId < (segments[0] ?? point).timingPointId && p.eventGroups.some(g =>
              g.events.some(e => e.type === "card_moved" && isSameCardObject(e.fromObject.objectId, event.card))));
          const missed = point.eventGroups.slice(0, index).some(g => g.events.some(e =>
            e.type === "effect_not_applied" && e.actionType === requiredSource &&
            e.reason === "source_location_mismatch" && same(e.cause, cause)));
          if (left !== missed || missed && (end.type !== "chain_resolved" || end.outcome !== "not_applied"))
            throw Error("Stat resolution contradicts continuous source movement");
          if (missed) continue;
        }
        const successes = bindStatGroups(results, link, timeline, [...segments, point], index, end, context, emptyGroups, before);
        if (end.type === "chain_resolved" && link.comparison.some(a => !a.requires || successes.has(a.requires.resultID)))
          comparisons.add(end);
        if (end.type === "chain_resolved") for (const action of link.protection) {
          if (action.requires && !successes.has(action.requires.resultID)) continue;
          const players = protections.get(end) ?? [];
          if (action.preventDamageTo)
            players.push(action.preventDamageTo === "self" ? event.playerId : event.playerId === 0 ? 1 : 0);
          protections.set(end, players);
        }
      }
    }
    if (segments.length) segments = [];
  }
  return { results, comparisons, protections, emptyGroups };
}

// A positive stat result is the attempted amount. History identifies the combatant
// but cannot reconstruct all continuous effects between actions of the same link.
function canPreventStatDamage(context: Definitions, timeline: GameTimeline, link: StatLink,
  target: Extract<ResolutionAction, { actionType: "damage" }>["targetPlayer"]) {
  if (link.event.activationContext.battleStep !== "damage") return false;
  const actor = link.event.playerId;
  const playerId = target.relativePlayer === "self" ? actor : actor === 0 ? 1 : 0;
  for (let i = timeline.timingPoints.length - 1; i >= 0; i--) {
    const point = timeline.timingPoints[i]!;
    if (point.timingPointId >= link.ref.activationEvent.timingPointId) continue;
    for (const group of point.eventGroups) for (const event of group.events) {
      if (event.type !== "damage_timing_started" || event.timing !== "start") continue;
      const participant = event.combatants && ownCombatant(event.combatants, playerId);
      const definition = participant && context.cardsById.get(participant.card.definitionId);
      return definition?.cardType === "monster" && definition.preventOwnEffectDamageWhileBattling;
    }
  }
  return false;
}

function bindStatGroups(results: Map<DomainEvent, StatResult>, link: StatLink, timeline: GameTimeline, points: readonly TimingPoint[],
  endIndex: number, end: Extract<DomainEvent, { type: "chain_resolved" | "game_finished" }>,
  context: Definitions, emptyGroups: Set<DomainEvent>, before?: PlayingGameState) {
  const { changes, effect } = link;
  const pending = new Set(changes);
  const successes = new Set<string>();
  const frozen = new Map<string, StatAmounts>();
  const burns = new Set(effect.resolution.flatMap(s => s.actions).filter(a =>
    a.actionType === "damage" && typeof a.amount !== "number" && a.amount.type === "stat_result"));
  const hasStatDamage = burns.size > 0;
  const choices = new Map<number, Extract<DomainEvent, { type: "card_selected" }>[]>();
  let lastAction = -1;
  let failed = false;
  let negation = false;
  let lethal = false;
  let lastPoint = -1;
  let lastSegment = -1;
  let hits = 0;
  let lethalSegment: number | undefined;
  for (const [i, point] of points.entries()) {
    const groups = i === points.length - 1 ? point.eventGroups.slice(0, endIndex) : point.eventGroups;
    for (const group of groups) {
      const interrupted = lethal;
      const zero = new Set<number>();
      for (const fact of group.events) {
        if (!same(fact.cause, end.cause)) continue;
        if (fact.type === "card_selected") {
          const selected = choices.get(fact.selectionId) ?? [];
          selected.push(fact);
          choices.set(fact.selectionId, selected);
        }
        failed ||= fact.type === "effect_not_applied";
        negation ||= fact.type === "chain_activation_negated" || fact.type === "chain_effect_negated";
        if (fact.type === "damage_inflicted") hits++;
        trackZeroLifePoints(zero, fact);
      }
      if (!lethal && zero.size > 0) {
        lethal = true;
        lethalSegment = group.simultaneous?.segmentIndex;
      }
      if (!group.events.some(e => hasStatDamage && e.type === "damage_inflicted" ||
          isStatResult(e) || "successfulResultID" in e && e.successfulResultID)) continue;
      for (const run of actionRuns(group, effect.resolution)) {
        for (const e of run.events) {
          if (!same(e.cause, end.cause)) continue;
          if (hasStatDamage && e.type === "damage_inflicted") {
            const path = group.actionPaths?.[group.events.indexOf(e)];
            const damage = path && effect.resolution[path[0]]?.actions[path[1]];
            if (!damage || damage.actionType !== "damage") throw Error("Missing stat damage attribution");
            if (typeof damage.amount !== "number" && damage.amount.type === "stat_result" &&
                (!burns.delete(damage) || !damage.requires ||
                 readStatAmount(frozen.get(damage.requires.resultID), damage.amount) !== e.amount))
              throw Error("Wrong stat damage amount");
          }
          if (!("successfulResultID" in e) || !e.successfulResultID) continue;
          const id = e.successfulResultID;
          const producer = group.simultaneous && run.actionIndex !== undefined
            ? effect.resolution[group.simultaneous.segmentIndex]?.actions[run.actionIndex]
            : effect.resolution.flatMap(s => s.actions).find(a => "resultID" in a && a.resultID === id);
          if (!producer || !("resultID" in producer) || producer.resultID !== id || successes.has(id) ||
              (producer.requires?.type === "action_succeeded" && !successes.has(producer.requires.resultID)) ||
              !isSuccessFact(producer, e))
            throw Error("Invalid resolution result binding");
          if (producer.actionType === "send_to_grave" && producer.source.type === "all_face_up_monsters") {
            const released = fieldTributeResult(context, run.events);
            if (released.succeeded) frozen.set(id, released.statAmounts);
          }
          successes.add(id);
        }
        const facts = run.events.filter(isStatResult);
        const first = facts[0];
        if (!first) continue;
        const path = first.type === "monster_stat_applied" ? first.modifier.actionPath :
          first.type === "effect_not_applied" ? first.statFailure?.actionPath : undefined;
        // Older failed results carried only their target ID. It must still
        // identify an unambiguous original selection and action.
        const legacy = !path && first.type === "effect_not_applied" ?
          changes.filter(c => c.action.source.type === "target" && c.action.source.targetID === first.targetId && c.selected.length === 1) : [];
        const change = path ? changes.find(c => same(c.actionPath, path)) : legacy.length === 1 ? legacy[0] : undefined;
        if (!change || !pending.delete(change) || (change.action.requires && !successes.has(change.action.requires.resultID)) ||
            facts.some(e => !same(e.cause, end.cause)))
          throw new Error("Unexpected stat result in Chain");
        // Only the first application establishes success, even for several targets or axes.
        const applied = facts.find(e => e.type === "monster_stat_applied");
        if (facts.some(e => e.type === "monster_stat_applied" &&
            e.successfulResultID !== (e === applied ? change.action.resultID : undefined)))
          throw Error("Wrong stat success attribution");
        const statAmounts = change.action.requires ? frozen.get(change.action.requires.resultID) : undefined;
        if (applied?.successfulResultID) frozen.set(applied.successfulResultID, freezeStatAmounts(facts)!);
        const [segment, index] = change.actionPath;
        const previous = effect.resolution[segment]!.actions[index - 1];
        if (previous?.actionType === "negate_activation" && previous.requireNextDecrease && !!applied !== negation)
          throw Error("Guarded negation disagrees with its paired decrease");
        const range = effect.resolution[segment]!.simultaneousActions;
        const shared = range && index >= range[0] && index <= range[1];
        const tail = shared && facts.every(e => e.type === "effect_not_applied");
        if ((shared && !tail ? group.simultaneous?.segmentIndex !== segment || run.actionIndex !== index :
            group.simultaneous !== undefined) || (interrupted && !tail))
          throw new Error("Wrong stat result attribution");
        // A failed action is reported after simultaneous facts. Its original
        // path, not its position in that tail, identifies the declaration.
        if ((segment === lastSegment) !== (i === lastPoint) || i - lastPoint > segment - lastSegment ||
            segment === lastSegment && index <= lastAction && !tail)
          throw new Error("Stat action disagrees with its resolution segment");
        lastAction = segment === lastSegment ? Math.max(index, lastAction) : index;
        lastSegment = segment;
        lastPoint = i;
        if (isStatGroup(change.action.source) && change.action.source.type !== "battle_pair") {
          // The first action can also be checked against the live pre-resolution board.
          // A history alone has no initial board, so bind the affected hosts from the facts.
          const playerId = link.event.playerId === 0 ? 1 : 0;
          const live = before && segment === 0 && index === 0
            ? groupStatHosts(context, before, link.event.playerId, change.action, link.summons, link.payments) : undefined;
          const seen = new Set<string>();
          change.selected = live ? live.map(({ card, ...location }) => ({ card, location, targetId: undefined })) :
            facts.flatMap(e => {
              const host = e.type === "monster_stat_applied" ? e : e.type === "effect_not_applied" ? e.statFailure : undefined;
              const card = host?.card;
              if (!card || seen.has(key(card))) return [];
              if (change.action.source.type === "triggering_summons" &&
                  !link.summons?.members.some(member => same(member.card, card)))
                throw Error("Stat change must belong to the triggering summon batch");
              const source = change.action.source;
              if (source.type === "counter_payment_hosts" &&
                  !link.payments?.some(p => p.costID === source.costID && same(p.card, card)))
                throw Error("Stat change must belong to the counter payment");
              seen.add(key(card));
              const zoneIndex = host?.zoneIndex;
              if (zoneIndex === undefined) throw Error("Missing group stat location");
              const controller = source.type !== "opponent_face_up_monsters" && e.type === "monster_stat_applied"
                ? e.playerId : playerId;
              return [{ card, location: { zone: "monster_zone" as const, playerId: controller, zoneIndex }, targetId: undefined }];
            });
          if (change.action.source.type === "selection") {
            const { selectionID } = change.action.source;
            const selected = choices.get(selectionID) ?? [];
            const choice = effect.resolution.flatMap(s => s.actions).find(a => a.actionType === "selection" &&
              a.selection.type === "choose_cards" && a.selection.selectionID === selectionID);
            const costID = choice?.actionType === "selection" && choice.selection.type === "choose_cards"
              ? choice.selection.countFromCostID : undefined;
            if (costID !== undefined && selected.length && selected.length !== link.payments?.filter(p => p.costID === costID).length)
              throw Error("Resolution choice must match the payment count");
            const eligible = selected.filter(e => e.location.zone === "monster_zone" &&
              hasActionStats(context.cardsById.get(e.card.definitionId), change.action));
            if (eligible.length !== change.selected.length || eligible.some((e, n) => !same(e.card, change.selected[n]?.card)))
              throw Error("Stat group must match resolution selection");
          }
          if (!change.selected.length) {
            if (facts.length !== 1 || first.type !== "effect_not_applied" || first.reason !== "no_eligible_cards" ||
                first.targetId !== undefined || !same(first.statFailure, { actionPath: change.actionPath })) throw Error("Invalid empty stat group");
            emptyGroups.add(first);
            continue;
          }
        }
        let offset = 0;
        for (const target of change.selected) {
          const definition = context.cardsById.get(target.card.definitionId);
          if (definition?.cardType !== "monster" || !hasActionStats(definition, change.action)) throw Error("Invalid stat host");
          const count = facts[offset]?.type === "monster_stat_applied" ? statAxes(definition, change.action).length : 1;
          const events = facts.slice(offset, offset + count);
          if (events.length !== count || events.some(e => results.has(e))) throw Error("Missing or repeated stat facts");
          for (const e of events) results.set(e, { link, change, target, events, statAmounts });
          offset += count;
        }
        if (offset !== facts.length) throw Error("Extra facts attributed to stat action");
      }
    }
  }
  if (!lethal && end.type === "chain_resolved") for (const damage of burns) {
    if (damage.actionType === "damage" && typeof damage.amount !== "number" && damage.amount.type === "stat_result" &&
        damage.requires && successes.has(damage.requires.resultID) &&
        readStatAmount(frozen.get(damage.requires.resultID), damage.amount) > 0 &&
        !canPreventStatDamage(context, timeline, link, damage.targetPlayer))
      throw Error("Missing stat damage");
  }
  const missing = [...pending].find(c => !c.action.requires || successes.has(c.action.requires.resultID));
  if (missing) {
    const [segment, index] = missing.actionPath;
    // Only a real terminal interruption before this action can omit its result.
    const preceding = effect.resolution.slice(0, segment).flatMap(s => s.actions);
    if (end.type === "game_finished") {
      if (![...preceding, ...effect.resolution[segment]!.actions].some(a => a.actionType === "draw"))
        throw new Error("Missing stat result before deck exhaustion");
    } else if (lethalSegment !== undefined) {
      // The whole simultaneous range finishes before lethal damage stops the link.
      const last = effect.resolution[lethalSegment]?.simultaneousActions?.[1];
      if (last === undefined || segment < lethalSegment || segment === lethalSegment && index <= last)
        throw Error("Missing stat result within the lethal group");
    } else if (!lethal || [...preceding, ...effect.resolution[segment]!.actions.slice(0, index)]
        .filter(a => a.actionType === "damage").length < hits) {
      throw new Error("Missing stat result before Chain completion");
    }
  }
  if (end.type === "chain_resolved" && (end.outcome !== (failed && !negation ? "not_applied" : "applied") ||
      !lethal && lastPoint >= 0 && (lastPoint === points.length - 1) !== (lastSegment === effect.resolution.length - 1)))
    throw new Error("Inconsistent stat resolution boundary or Chain outcome");
  return successes;
}

function assertStatResult(live: Boundary, binding: StatResult, before: PlayingGameState | undefined,
  availability: Map<string, StatAvailability>, output: Active) {
  const { link: { ref, event }, target, events, change: { action, actionPath } } = binding;
  // Each binding shares its action's inputs. Only later actions see the writes.
  const inputs = isStatGroup(action.source) && binding.change.selected.length > 1
    ? binding.change.groupInputs ??= { active: new Map(output), synchroBases: new Map(live.synchroBases) }
    : undefined;
  const active = inputs?.active ?? output;
  const context = inputs ? { ...live, synchroBases: inputs.synchroBases } : live;
  const result = events[0];
  for (const e of events) domainEventSchema.parse(e);
  const located = before && locateMonsterObject(before.players, target.card);
  const partner = action.source.type === "battle_pair" ? binding.change.selected.find(other => other !== target) : undefined;
  const reading = partner ?? binding.change.reading;
  const failed = (card: CardObjectId) => {
    const prior = availability.get(key(card));
    // A position change earlier in this resolution supersedes the incoming board.
    if (prior === "face_up") return undefined;
    if (prior || !before) return prior;
    const slot = locateMonsterObject(before.players, card);
    return !slot ? "target_missing" : slot.monster.position === "face_down_defense" ? "no_eligible_cards" : undefined;
  };
  const host = { card: target.card, playerId: target.location.playerId, zoneIndex: target.location.zoneIndex };
  const acquired = located?.monster.acquiredDefinitionId;
  const origin = context.cardsById.get(event.card.definitionId);
  const blocked = (origin?.cardType === "spell" || origin?.cardType === "trap") &&
    fieldProtection(context.cardsById, context.zones, target.card.instanceId, "spell_trap_effects", card => context.counters.get(key(card))) ||
    context.otherImmunities.has(key(target.card)) && !same(target.card, event.card) ||
    origin?.cardType === "trap" && !context.targetNegations.has(key(target.card)) &&
    (declaresSelfTrapImmunity(context.cardsById.get(target.card.definitionId), origin) ||
      acquired && declaresSelfTrapImmunity(context.cardsById.get(acquired), origin));
  const failure = failed(target.card) ?? (blocked || blocksOtherSpellTrap(context, context.immunities.get(key(target.card)), event.card) ? "no_eligible_cards" : undefined) ??
    (statDropShortfall(action, "resolution",
    axis => atBoundary(context, active, host, axis)) ? "no_eligible_cards" : undefined);
  const reason = failure === "target_missing" && target.targetId === undefined ? "source_missing" :
    failure ?? (reading && failed(reading.card));
  if (reason) {
    if (events.length !== 1 || result?.type !== "effect_not_applied" ||
        result.actionType !== "modify_monster_stat" || result.targetId !== target.targetId || result.reason !== reason ||
        (result.statFailure ? !same(result.statFailure, { actionPath, card: target.card,
          ...(isStatGroup(action.source) && { zoneIndex: host.zoneIndex }) }) : binding.change.selected.length > 1))
      throw new Error("Incorrect stat target failure");
    return;
  }
  const { card } = target;
  const stored = active.get(key(card));
  const definition = context.cardsById.get(card.definitionId);
  if (definition?.cardType !== "monster" ||
      (located && !matchesHost(host, { ...located, card: cardEventReference(located.monster) })) ||
      (stored && !matchesHost(host, stored)))
    throw new Error("Stat application does not match its selected object");
  const read = statReadTarget(action);
  // All beneficiaries share the pre-action reading even when one is the read target.
  if (reading && !partner) binding.change.frozenRead ??= atBoundary(context, active, {
    card: reading.card, playerId: reading.location.playerId, zoneIndex: reading.location.zoneIndex,
  }, read?.axis, read?.purpose);
  // The historical field need not contain the monsters counted at resolution.
  const amountType = statAmount(action)?.type;
  if ((amountType === "controller_atk_sum" || amountType === "other_member_atk_sum") && result?.type === "monster_stat_applied")
    binding.change.frozenRead ??= result.readValue;
  const statEquipment = stored?.statEquipment ?? [];
  const { modifiers, changes, synchro } = captureMonsterStats(definition, stored?.modifiers ?? [], action, binding.link.effect.resolution,
    { activation: ref, actionPath }, event.activationContext.turnNumber, event.playerId,
    boundaryInputs(context, active, host, definition),
    partner ? atBoundary(context, active, { card: partner.card, playerId: partner.location.playerId,
      zoneIndex: partner.location.zoneIndex }) : binding.change.frozenRead, binding.statAmounts);
  if (changes.length !== events.length || changes.some((change, i) => {
    const e = events[i];
    return e?.type !== "monster_stat_applied" || !matchesHost(host, e) || e.targetId !== target.targetId ||
      !same(e.modifier, change.modifier) || !same(e.replaced, change.replaced) ||
      e.readValue !== change.readValue || e.before !== change.before || e.after !== change.after;
  })) throw new Error("Stat group disagrees with its pre-action readings or replacements");
  if (synchro) live.synchroBases.set(key(card), synchro);
  output.set(key(card), { ...host, modifiers, statEquipment });
}

function usedSameNameMaterial(context: Definitions, timeline: GameTimeline,
  { card, cause }: Extract<DomainEvent, { type: "monster_special_summoned" }>) {
  const definition = context.cardsById.get(card.definitionId);
  if (definition?.cardType !== "monster" || !definition.zeroOpponentAtkWithSameNameFusionMaterial ||
      !("source" in cause) || cause.source !== "effect_resolution") return false;
  const activation = historyEventAt(timeline, cause.activationEvent);
  if (!isActivationEvent(activation)) throw Error("Invalid Fusion activation");
  const { effect } = bindHistoryActivationDefinition(context, activation);
  if (!effect || !("resolution" in effect) || !effect.resolution.some(segment =>
    segment.actions.some(action => action.actionType === "fusion_summon_with_materials"))) return false;
  const steps = materialSteps(timeline.timingPoints, effect.resolution, cause);
  const step = [...steps].find(([summon]) => isSameCardObject(summon.card, card))?.[1];
  return step?.choices.events.some(e => e.type === "card_selected" && e.selectionId === 1 &&
    (e.materialNameId ?? e.card.definitionId) === definition.id);
}

function auditSummonSetting(context: Boundary, timeline: GameTimeline,
  event: Extract<DomainEvent, { type: "monster_special_summoned" }>, active: Active) {
  if (!event.statModifiers) return;
  const { card, playerId, zoneIndex, cause } = event;
  const { activation, actionPath } = event.statModifiers[0]!;
  if (!("source" in cause) || cause.source !== "effect_resolution" ||
      !same(cause.activationEvent, activation.activationEvent) || "afterOpponentLink" in actionPath)
    throw Error("Invalid summon setting source");
  const source = bindHistoryChainReference(timeline, activation).event;
  const { effect, procedure } = bindHistoryActivationDefinition(context, source);
  const action = effect && "resolution" in effect && effect.resolution[actionPath[0]]?.actions[actionPath[1]];
  const definition = context.cardsById.get(card.definitionId);
  if (definition?.cardType !== "monster") throw Error("Invalid summon setting host");
  const inputs = () => monsterStatInputs(context.cardsById, card, context.players, definition, playerId,
    context.handSizes, context.zones, source => context.counters.get(key(source)), undefined, context.duringCalculation);
  if (action && action.actionType === "fusion_summon_with_materials" &&
      effect && "resolution" in effect) {
    // Delta points and the serialized timeline need not share event object identities.
    const steps = materialSteps(timeline.timingPoints, effect.resolution, cause);
    const step = [...steps].find(([summon]) => isSameCardObject(summon.card, card))?.[1];
    if (!step || step.action !== action) throw Error("Missing Fusion material basis");
    if (!same(event.statModifiers, fusionStatModifiers(definition, step.choices.events.length - 1,
        !!action.gainOriginalAtk, activation, actionPath, inputs()))) throw Error("Invalid Fusion original or gain");
  } else if (action && action.actionType === "summon_token" && action.atkAndDef.type === "tribute_result" &&
      effect && "resolution" in effect) {
    const id = action.atkAndDef.resultID;
    const moves = timeline.timingPoints.flatMap(p => p.eventGroups.flatMap(g => g.events.filter((e, i) => {
      if (e.type !== "card_moved" || e.method !== "tribute" || !same(e.cause, cause)) return false;
      const path = g.actionPaths?.[i];
      const producer = path && effect.resolution[path[0]]?.actions[path[1]];
      return producer?.actionType === "send_to_grave" && producer.resultID === id;
    })));
    const result = fieldTributeResult(context, moves);
    if (!result.succeeded || !same(event.statModifiers, tokenStatModifiers(definition, result.statAmounts, activation, actionPath)))
      throw Error("Invalid token tribute totals");
  } else if (action && action.actionType === "summon_token" &&
      source.type === "monster_effect_activated" && source.triggerEvent && effect && "triggerCondition" in effect &&
      effect.triggerCondition.type === "self_summoned_by_damage_effect") {
    const damage = damageBehindSummon(timeline, historyEventAt(timeline, source.triggerEvent), effect.triggerCondition);
    if (!damage || !same(event.statModifiers, summonStatModifiers(definition,
        { axis: "both", operation: "set_current", amount: damage.amount }, activation, actionPath)))
      throw Error("Invalid token damage setting");
  } else if (!action || action.actionType !== "special_summon" || !action.statChange ||
      !same(event.statModifiers, summonStatModifiers(definition, action.statChange, activation, actionPath, inputs())))
    throw Error("Invalid summon setting");
  else if (action.statChange.operation === "add") {
    const { costID, attribute } = action.statChange.ifReturnedCost;
    const point = timeline.timingPoints.find(p => p.timingPointId === activation.activationEvent.timingPointId);
    const paid = point && procedure && assertMovementPayments(context, point, source, procedure).find(p => p.costID === costID);
    const returned = paid && context.cardsById.get(paid.card.definitionId);
    if (card.instanceId !== source.card.instanceId || returned?.cardType !== "monster" || returned.attribute !== attribute)
      throw Error("Summon gain requires the matching returned monster");
  }
  active.set(key(card), { card, playerId, zoneIndex, modifiers: [...event.statModifiers], statEquipment: [] });
}

function auditEquipEstablishment(context: Definitions, timeline: GameTimeline, point: TimingPoint,
  index: number, event: Extract<DomainEvent, { type: "equip_changed" }>, active: Active) {
  const { cause, source, monster } = event;
  if (!("source" in cause) || cause.source !== "effect_resolution") throw new Error("Missing Equip resolution");
  const definition = context.cardsById.get(cause.sourceCard.definitionId);
  const group = point.eventGroups[index]!;
  if (event.hostEffectId !== undefined || event.sourceEffectId !== undefined) {
    const selfEquip = event.sourceEffectId !== undefined;
    const effectId = event.sourceEffectId ?? event.hostEffectId!;
    const activation = historyEventAt(timeline, cause.activationEvent);
    const action = monsterEquipmentAction(definition, effectId, selfEquip, event.hostActionPath);
    const move = group.events.find(e => e.type === "card_moved" && isSameCardObject(e.toObject.objectId, source));
    const selected = resolutionTargetsAt(timeline, cause.activationEvent).find(e => e.targetId === action?.source.targetID);
    if (!action || !selfEquip && !event.hostActionPath || activation.type !== "monster_effect_activated" || activation.effectId !== effectId ||
        activation.sourceZone !== "monster_zone" || activation.playerId !== cause.activatingPlayerId ||
        !same(activation.card, cause.sourceCard) ||
        !selected || selected.type !== "target_selected" || !same(selected.cause, activation.cause) ||
        move?.type !== "card_moved" || move.method !== "move" || move.movementCause !== "effect_resolution" ||
        !same(move.cause, cause) || !isSameCardObject(move.fromObject.objectId, selfEquip ? activation.card : selected.card) ||
        !isSameCardObject(monster, selfEquip ? selected.card : activation.card) ||
        selected.location.zone !== "monster_zone" || selected.location.presentation === "face_down" ||
        move.fromObject.zone !== "monster_zone" || move.toObject.zone !== "spell_trap_zone" ||
        move.fromObject.playerId !== (selfEquip ? activation.playerId : selected.location.playerId) ||
        move.toObject.playerId !== activation.playerId)
      throw new Error("Monster equipment requires its host activation and selected movement");
    const host = selfEquip ? { card: selected.card, playerId: selected.location.playerId, zoneIndex: selected.location.zoneIndex }
      : { card: activation.card, playerId: activation.playerId, zoneIndex: activation.zoneIndex };
    const stored = active.get(key(monster));
    if (stored && (!matchesHost(stored, host) || action.actionType === "equip_to_self" &&
        !action.allowMultiple && stored.statEquipment.some(ref => ref.hostEffectId === effectId)))
      throw new Error("Duplicate equipment from the same host effect");
    const ref: StatEquipment = { source, definitionId: move.card.definitionId, controllerId: activation.playerId,
      ...(selfEquip ? { member: "source_effect", sourceEffectId: effectId } as const
        : { member: "host_effect", hostEffectId: effectId, hostActionPath: event.hostActionPath } as const), established: {
        timingPointId: point.timingPointId, eventGroupId: group.eventGroupId, eventId: event.eventId,
      } };
    active.set(key(monster), { ...host, modifiers: stored?.modifiers ?? [],
      statEquipment: [...stored?.statEquipment ?? [], ref] });
    return;
  }
  if (definition?.cardType !== "spell" || definition.spellType !== "equip") return;
  const resolved = point.eventGroups[index + 1]?.events[0];
  const procedure = spellEffectForActivation(definition);
  const missedAction = resolved?.type === "chain_resolved" && resolved.outcome === "not_applied" &&
    timeline.timingPoints.some(p => p.timingPointId > cause.activationEvent.timingPointId &&
      p.timingPointId <= point.timingPointId && p.eventGroups.some(g => g.events.some(e =>
        e.type === "effect_not_applied" && same(e.cause, cause) &&
        procedure.resolution.some(segment => segment.actions.some(a => a.actionType === e.actionType)))));
  if (point.closedBy !== "effect_resolution_completed" || group.events.length !== 1 ||
      resolved?.type !== "chain_resolved" || !same(resolved.cause, cause) || resolved.chainNumber !== 1 ||
      resolved.outcome !== "applied" && resolved.outcome !== "effect_negated" &&
        !missedAction ||
      !isSameCardObject(source, cause.sourceCard) || point.timingPointId <= cause.activationEvent.timingPointId)
    throw new Error("Equip stat requires its own successful equipment procedure");
  const link = { activationEvent: cause.activationEvent, sequenceId: resolved.sequenceId, chainNumber: resolved.chainNumber };
  if (resolved.outcome === "effect_negated") assertStatNegation(timeline, point, resolved, link);
  const { event: activation } = bindHistoryChainReference(timeline, link);
  const activationPoint = timeline.timingPoints.find(p => p.timingPointId === cause.activationEvent.timingPointId)!;
  const target = resolutionTargetsAt(timeline, cause.activationEvent).find(e => e.targetId === 0);
  if (activation.type !== "spell_activated" || !same(activation.card, cause.sourceCard) ||
      activation.playerId !== cause.activatingPlayerId || !target ||
      !activationPoint.eventGroups.slice(0, cause.activationEvent.eventGroupId).some(g => g.events.some(e => e.type === "target_selected" && e.targetId === 0)) ||
      !same(target.cause, activation.cause) || !isSameCardObject(target.card, monster) ||
      target.location.zone !== "monster_zone" || target.location.presentation === "face_down")
    throw new Error("Equip stat requires its actual source and selected monster");
  assertMovementPayments(context, activationPoint, activation, procedure);
  const monsterDefinition = context.cardsById.get(target.card.definitionId);
  const member = statEquipmentMember(definition, monsterDefinition);
  if (!member) return;
  const filter = definition.equipTarget;
  if (monsterDefinition?.cardType !== "monster" || filter?.race && monsterDefinition.race !== filter.race ||
      filter?.excludeRace === monsterDefinition.race ||
      filter?.trait && !monsterDefinition.monsterTraits.includes(filter.trait) ||
      filter?.cardId && filter.cardId !== monsterDefinition.id ||
      filter?.maxLevel && (monsterDefinition.level === undefined || monsterDefinition.level > filter.maxLevel) ||
      filter?.controller && (filter.controller === "self") !== (activation.playerId === target.location.playerId))
    throw new Error("Equip stat target does not match its declaration");
  const host = { card: target.card, playerId: target.location.playerId, zoneIndex: target.location.zoneIndex };
  const stored = active.get(key(monster));
  if (stored && (!matchesHost(stored, host) || stored.statEquipment.some(ref => isSameCardObject(ref.source, source))))
    throw new Error("Duplicate Equip stat source or incorrect target");
  const ref: StatEquipment = { source, definitionId: definition.id, controllerId: activation.playerId,
    member, established: {
      timingPointId: point.timingPointId, eventGroupId: group.eventGroupId, eventId: event.eventId,
    } };
  active.set(key(monster), { ...host, modifiers: stored?.modifiers ?? [],
    statEquipment: [...stored?.statEquipment ?? [], ref] });
}

/** Inspect simultaneous movements before either endpoint can disappear from the fold. */
function auditEquipReleases(active: Active, events: readonly DomainEvent[]) {
  for (const [id, host] of active) {
    if (!host.statEquipment.length) continue;
    const targetLost = events.some(e => (e.type === "card_moved" || e.type === "xyz_material_attached") && isSameCardObject(e.fromObject.objectId, host.card) ||
      e.type === "battle_position_changed" && e.to === "face_down_defense" && isSameCardObject(e.card, host.card));
    host.statEquipment = host.statEquipment.filter(({ source }) => {
      const releases = events.filter(e => e.type === "equip_changed" && isSameCardObject(e.source, source));
      const move = events.find(e => e.type === "card_moved" && isSameCardObject(e.fromObject.objectId, source));
      if (!targetLost && !move && !releases.length) return true;
      const release = releases[0];
      if (releases.length !== 1 || release?.type !== "equip_changed" || !isSameCardObject(release.monster, host.card) ||
          !("source" in release.cause) || release.cause.source !== "rule" || release.cause.rule !== "equip_release" ||
          move?.type !== "card_moved" || move.fromObject.zone !== "spell_trap_zone" ||
          (release.outcome === "target_lost" ? !targetLost || move.method !== "destroy" || move.movementCause !== "rule" ||
            !same(move.cause, release.cause) || events.filter(e => e.type === "card_destroyed" && e.reason === "rule" &&
              isSameCardObject(e.card, source) && same(e.cause, release.cause)).length !== 1 :
            release.outcome !== "source_lost" || same(move.cause, release.cause)))
        throw new Error("Missing or invalid simultaneous Equip stat release");
      return false;
    });
    if (!host.statEquipment.length && !host.modifiers.length) active.delete(id);
  }
}

/** Compare the actual saved reading before a later move can discard the host. */
function atBoundary(context: Boundary, active: Active, host: Host, axis: "atk" | "def" = "atk", purpose: "current" | "original" = "current", readingHighest = false): number {
  const definition = context.cardsById.get(host.card.definitionId);
  const recorded = active.get(key(host.card));
  if (definition?.cardType !== "monster" || recorded && !matchesHost(recorded, host))
    throw new Error("Wrong monster for frozen stat");
  return (purpose === "original" ? originalMonsterStat : currentMonsterStat)(definition, axis, recorded?.modifiers,
    boundaryInputs(context, active, host, definition, readingHighest));
}

function boundaryInputs(context: Boundary, active: Active, host: Host, definition: MonsterCardDefinition, readingHighest = false) {
  const id = key(host.card);
  return monsterStatInputs(context.cardsById, { instanceId: host.card.instanceId, statEquipment: active.get(id)?.statEquipment,
    spellTrapImmunity: context.immunities.get(id),
    targetNegation: context.targetNegations.get(id), attackStatPoint: context.attackPoints.get(id), ...context.synchroBases.get(id), counters: context.counters.get(id) },
    context.players, definition, host.playerId, context.handSizes, context.zones, source => context.counters.get(key(source)),
    context.calculating.get(id), context.duringCalculation, context.battle,
    readingHighest ? "nested" : !definition.statsAboveHighestOtherNameAtk ? undefined :
      other => atBoundary(context, active, other, "atk", "current", true));
}

function auditOpponentGains(context: Boundary, active: Active, timeline: GameTimeline, point: TimingPoint,
  event: Extract<DomainEvent, { type: "chain_resolved" }>, observed: Set<string>) {
  if (!statZoneDependencies(context.cardsById).activation) {
    if (event.opponentStatGains) throw Error("Unexpected opponent gain");
    return;
  }
  if (!("source" in event.cause) || event.cause.source !== "effect_resolution")
    throw Error("Missing opposing link");
  const { sequenceId, chainNumber } = event;
  const activation = { sequenceId, chainNumber, activationEvent: event.cause.activationEvent };
  const expected = [];
  const linkId = sequenceId + ":" + chainNumber;
  for (const [instanceId, member] of context.zones ?? []) {
    if (!member.monster || member.playerId === event.cause.activatingPlayerId || member.definitionId === undefined) continue;
    const definition = context.cardsById.get(member.definitionId);
    if (definition?.cardType !== "monster" || !definition.statPerOpponentActivation ||
        changedSinceActivation(instanceId, activation, timeline, point.timingPointId)) continue;
    const original = bindHistoryChainReference(timeline, activation).event;
    if (original.playerId !== event.cause.activatingPlayerId || !same(original.card, event.cause.sourceCard) ||
        point.closedBy !== "effect_resolution_completed" || point.timingPointId <= activation.activationEvent.timingPointId ||
        observed.has(linkId)) throw Error("Invalid opposing activation for stat gain");
    const { ownerId, zoneIndex, zoneVersion } = member.monster;
    const card = { instanceId, zoneVersion, ownerId, definitionId: definition.id };
    const host = active.get(key(card)) ?? { card, playerId: member.playerId, zoneIndex, modifiers: [], statEquipment: [] };
    const inputs = boundaryInputs(context, active, host, definition);
    const gain = gainAfterActivation(definition, activation, point.timingPointId, host.modifiers, inputs);
    if (!gain) continue;
    expected.push({ playerId: member.playerId, zoneIndex, ...gain.change });
    active.set(key(card), { ...host, modifiers: gain.modifiers });
  }
  observed.add(linkId);
  if (!same(expected.sort((a, b) => a.zoneIndex - b.zoneIndex), event.opponentStatGains ?? []))
    throw Error("Stat gains disagree with opposing link");
}

function assertMaterialAtk(context: Boundary, active: Active, host: Host, member: FrozenMaterialAtk,
  reads: ReturnType<typeof fieldAtkRequirements>) {
  const stats = thawMaterialAtk(member, reads, true);
  if (!stats || stats.currentAtk !== undefined && stats.currentAtk !== atBoundary(context, active, host) ||
      stats.originalAtk !== undefined && stats.originalAtk !== atBoundary(context, active, host, "atk", "original"))
    throw new Error("Incorrect frozen material ATK");
}

// Material choices are published before their simultaneous outcome. Read only
// earlier actions of that outcome, preserving the chronological LP, hand and counter inputs.
function materialBoundary(context: Boundary, timeline: GameTimeline,
  choice: Extract<DomainEvent, { type: "card_selected" }>): Boundary {
  const { cause } = choice;
  if (!("source" in cause) || cause.source !== "effect_resolution") return context;
  const activation = historyEventAt(timeline, cause.activationEvent);
  if (!isActivationEvent(activation)) throw Error("Invalid material choice activation");
  const { effect } = bindHistoryActivationDefinition(context, activation);
  if (!effect || !("resolution" in effect) || !effect.resolution.some(s => s.simultaneousActions)) return context;
  for (const point of timeline.timingPoints) for (const group of point.eventGroups) {
    if (!group.simultaneous || !group.events.some(e => e.type === "monster_special_summoned" &&
        same(e.cause, cause) && e.card.instanceId === choice.card.instanceId &&
        e.card.zoneVersion === choice.card.zoneVersion + 1)) continue;
    const segment = effect.resolution[group.simultaneous.segmentIndex];
    const players = context.players && { ...context.players };
    const handSizes: HandSizes = [...context.handSizes];
    const targetNegations = new Map(context.targetNegations);
    const counters = new Map(context.counters);
    const zones = context.zones && new Map(context.zones);
    for (const run of actionRuns(group, effect.resolution)) {
      if (run.actionIndex === undefined) throw Error("Missing simultaneous action attribution");
      if (segment?.actions[run.actionIndex]?.actionType === "fusion_summon_with_materials" &&
          run.events.some(e => e.type === "card_moved" && isSameCardObject(e.fromObject.objectId, choice.card)))
        return { ...context, players, handSizes, counters, targetNegations, zones };
      for (const fact of run.events) {
        updateHandSizes(handSizes, fact, 1);
        updateStatCounters(context, counters, fact);
        updateTargetNegations(targetNegations, fact);
        trackStatZone(zones, fact);
        if (!players || !("previousLifePoints" in fact)) continue;
        if (players[fact.playerId].lifePoints !== fact.previousLifePoints)
          throw Error("Invalid material LP boundary");
        players[fact.playerId] = { lifePoints: fact.newLifePoints };
      }
    }
    throw Error("Missing simultaneous material summon");
  }
  return context;
}

function assertFrozenStats(context: Boundary, active: Active, event: DomainEvent, point: TimingPoint, index: number,
  timeline: GameTimeline) {
  if (event.type === "battle_damage_calculated") {
    const { combatants, attackerAtk, targetValue, targetPosition } = event.result;
    if (!combatants) {
      if (active.size || context.counters.size || context.attackPoints.size) throw new Error("Modified battle requires frozen combatants");
      return;
    }
    const { attacker, target } = combatants;
    const purpose = event.result.comparison ?? "current";
    if (attackerAtk !== atBoundary(context, active, { ...attacker, playerId: attacker.controllerId }, "atk", purpose) ||
        targetPosition !== (target.type === "monster" ? target.position : undefined) ||
        targetValue !== (target.type === "monster" ? atBoundary(context, active,
          { ...target, playerId: target.controllerId }, target.position === "attack" ? "atk" : "def", purpose) : undefined))
      throw new Error("Incorrect frozen battle stats");
    for (const { card, current } of event.result.pendingDestruction) {
      const combatant = isSameCardObject(attacker.card, card) ? attacker :
        target.type === "monster" && isSameCardObject(target.card, card) ? target : undefined;
      if (!combatant) throw new Error("Unknown defeated combatant");
      const host = { ...combatant, playerId: combatant.controllerId };
      const hasDef = hasMonsterStat(context.cardsById.get(combatant.card.definitionId), "def");
      if (current.atk !== atBoundary(context, active, host) ||
          current.def !== (hasDef ? atBoundary(context, active, host, "def") : undefined))
        throw new Error("Incorrect frozen battle stats for defeated monster");
    }
    // Only the damage actually applied can change the next LP branch. Match the
    // frozen amount to its own LP fact even after the battle continuation closes.
    if (context.attackPoints.has(key(attacker.card)) || active.get(key(attacker.card))?.statEquipment.length ||
        target.type === "monster" && active.get(key(target.card))?.statEquipment.length) {
      const { damage } = event.result;
      const hits = point.eventGroups.flatMap(g => g.events).filter(e => e.type === "damage_inflicted" && e.damageType === "battle");
      const hit = hits[0];
      if (damage?.amount ? hits.length !== 1 || hit?.type !== "damage_inflicted" ||
          hit !== point.eventGroups[index + 1]?.events[0] || !same(hit.cause, event.cause) ||
          damage.amount !== hit.amount || damage.playerId !== hit.playerId : hits.length !== 0)
        throw new Error("Equipped battle damage differs from its LP event");
    }
  } else if (event.type === "synchro_materials_used") {
    const target = context.cardsById.get(event.target.definitionId);
    if (!("playerId" in event.cause) || target?.cardType !== "monster" || !hasLevel(target) || !target.synchroMaterials)
      throw new Error("Missing Synchro player or recipe");
    const reads = fieldAtkRequirements(compileSynchroRecipe(target.synchroMaterials, target.level));
    for (const member of event.materials)
      assertMaterialAtk(context, active, { ...member, playerId: event.cause.playerId }, member, reads);
  } else if (event.type === "card_selected") {
    const first = point.eventGroups[index]?.events[0];
    const { location, cause } = event;
    const faceUp = event.selectionId === 1 && location.zone === "monster_zone" && location.presentation === "face_up" &&
      first?.type === "card_selected" && first.selectionId === 0 && first.location.zone === "extra_deck";
    const activation = faceUp && "source" in cause && cause.source === "effect_resolution"
      ? historyEventAt(timeline, cause.activationEvent) : undefined;
    const effect = activation && isActivationEvent(activation)
      ? bindHistoryActivationDefinition(context, activation).effect : undefined;
    if (!effect || !("resolution" in effect) || materialSummonOf(effect)?.actionType !== "fusion_summon_with_materials") {
      if (event.materialAtk !== undefined || event.materialOriginalAtk !== undefined)
        throw new Error("Unexpected frozen material ATK");
      return;
    }
    if (first?.type !== "card_selected" || first.selectionId !== 0 || first.location.zone !== "extra_deck")
      throw Error("Missing Fusion target");
    const target = context.cardsById.get(first.card.definitionId);
    if (target?.cardType !== "monster" || !target.fusionMaterials)
      throw new Error("Missing Fusion recipe");
    // A Fusion effect may exclude the only alternative that reads a field stat.
    const { resolution } = effect;
    let recipe = target.fusionMaterials;
    if (resolution.some(s => s.actions.some(a => a.actionType === "fusion_summon_with_materials" && a.requiresSynchroMaterial))) {
      const steps = materialSteps(timeline.timingPoints, resolution, cause);
      const step = [...steps.values()].find(s => isSameCardObject(s.move.fromObject.objectId, first.card));
      const eligible = step?.action.actionType === "fusion_summon_with_materials" && eligibleFusionRecipe(target, step.action);
      if (!eligible) throw Error("Missing eligible Fusion recipe");
      recipe = eligible;
    }
    const reads = fieldAtkRequirements(compileFusionRecipe(recipe));
    assertMaterialAtk(materialBoundary(context, timeline, first), active, { ...location, card: event.card }, event, reads);
  }
}

// A source can read different kinds for its own stats and its field effect.
function statKinds(context: Definitions, definitionId: number) {
  const definition = context.cardsById.get(definitionId);
  if (definition?.cardType !== "monster") {
    return definition && "fieldStatPerCounter" in definition && definition.fieldStatPerCounter
      ? [definition.fieldStatPerCounter.counterType] : [];
  }
  const { negationKinds } = statZoneDependencies(context.cardsById);
  return [...counterStatRules(definition).map(rule => rule.counterType), definition.fieldStatPerCounter?.counterType, ...negationKinds]
    .filter((kind): kind is string => !!kind);
}

// The first change gives the incoming negation in a full replay. During the
// forward pass only later actions see the change, even within one resolution.
function updateTargetNegations(active: TargetNegations, event: DomainEvent, opening?: Set<string>) {
  if (event.type !== "monster_negation" && !("endedNegation" in event && event.endedNegation)) return;
  const id = key(event.type === "card_moved" || event.type === "xyz_material_attached" ? event.fromObject.objectId : event.card);
  if (opening?.has(id)) return;
  opening?.add(id);
  const applied = event.type === "monster_negation" && event.change === "applied";
  const negation = event.type === "monster_negation" ? event.negation : event.endedNegation;
  if (negation && (opening ? !applied : applied)) active.set(id, negation);
  else if (event.type === "monster_negation" && event.otherNegation) active.set(id, event.otherNegation);
  else active.delete(id);
}

function updateStatCounters(context: Definitions, counters: StatCounters, event: DomainEvent, opening?: Set<string>) {
  function set(id: string, kind: string, amount: number) {
    const change = id + "@" + kind;
    if (opening?.has(change)) return;
    opening?.add(change);
    const stock = { ...counters.get(id) };
    if (amount) stock[kind] = amount;
    else delete stock[kind];
    if (Object.keys(stock).length) counters.set(id, stock);
    else counters.delete(id);
  }
  if (event.type === "counters_placed" || event.type === "counters_removed") {
    if (!statKinds(context, event.card.definitionId).includes(event.counterType)) return;
    set(key(event.card), event.counterType, opening ? event.before : event.after);
  } else if (!opening && event.type === "card_moved" && event.transferredCounters) {
    for (const kind of statKinds(context, event.card.definitionId))
      set(key(event.toObject.objectId), kind, counterCount({ counters: event.transferredCounters }, kind));
  } else if (opening && "clearedCounters" in event && event.clearedCounters) {
    const id = key(event.type === "battle_position_changed" ? event.card : event.fromObject.objectId);
    for (const kind of statKinds(context, event.card.definitionId))
      set(id, kind, counterCount({ counters: event.clearedCounters }, kind));
  }
}

/** For each player or host the first change records its incoming value. Without
 * a change, a supplied scene can start with non-default LP or counters. */
function openingStats(context: Definitions, timeline: GameTimeline, after?: GameState, before?: GameState) {
  const state = before ?? after;
  // Recover opening hand sizes from the net movements, without reading identities.
  const handSizes: HandSizes = state ? [state.players[0].hand.length, state.players[1].hand.length] : [0, 0];
  const attackPoints = new Map<string, number>();
  const synchroBases = new Map<string, SynchroStatBasis>();
  const otherImmunities = new Set<string>();
  const immunities = new Map<string, CardObjectId>();
  const targetNegations: TargetNegations = new Map();
  const counters: StatCounters = new Map();
  const zones = statZoneSnapshot(context.cardsById, state);
  const calculating = new Map<string, StatCalculation>();
  const damage = before?.status === "playing" ? before.battleContinuation : undefined;
  const battle = before && liveStatBattle(before.players, damage);
  if (zones && damage?.calculation.status === "calculated") for (const { card, current } of damage.calculation.pendingDestruction) {
    const member = zones.get(card.instanceId);
    if (member?.monster?.zoneVersion === card.zoneVersion) member.frozenStats = current;
  }
  function seedCounters(source: CardInstance & CounterHost) {
    if (!source.counters) return;
    for (const kind of statKinds(context, source.definitionId)) {
      const amount = counterCount(source, kind);
      if (amount) counters.set(key(source), { ...counters.get(key(source)), [kind]: amount });
    }
  }
  const hasLPStats = statZoneDependencies(context.cardsById).lifePoints;
  function usesLP(id: number) {
    const definition = context.cardsById.get(id);
    return definition?.cardType === "monster" && !!definition.atkByLifePointDifference;
  }
  // An independent history need not end at the scene's LP. Only a source
  // actually face-up in the scene or its history can bind the two for stats.
  let needsLP = false;
  if (state) for (const player of Object.values(state.players)) {
    for (const monster of monsterSlots(player)) {
      if (!monster) continue;
      if (!before && hasLPStats && monster.position !== "face_down_defense") needsLP ||= usesLP(monster.definitionId);
      if (before && monster.attackStatPoint !== undefined) attackPoints.set(key(monster), monster.attackStatPoint);
      if (before && (monster.synchroMaterialCount || monster.fusionMaterialCount)) synchroBases.set(key(monster), {
        fusionMaterialCount: monster.fusionMaterialCount,
        synchroMaterialCount: monster.synchroMaterialCount, replacedSynchroOriginal: monster.replacedSynchroOriginal });
      if (before && monster.otherEffectImmunity) otherImmunities.add(key(monster));
      if (before && monster.spellTrapImmunity) immunities.set(key(monster), monster.spellTrapImmunity);
      if (monster.targetNegation) targetNegations.set(key(monster), monster.targetNegation);
      seedCounters(monster);
    }
    for (const source of player.spellTrapZone) if (source) seedCounters(source);
    if (player.fieldZone) seedCounters(player.fieldZone);
  }
  const players = state && { 0: { lifePoints: state.players[0].lifePoints }, 1: { lifePoints: state.players[1].lifePoints } };
  if (before) return { ...context, duringCalculation: damage?.timing === "calculation", attackPoints, battle, calculating, synchroBases, players, counters, otherImmunities, immunities, targetNegations, handSizes, zones };
  // A full replay rebuilds both the source's face-up lifetime and its equipment.
  if (zones) for (const member of zones.values()) if (member.monster) {
    member.monster.cycle = 0;
    member.monster.equips = 0;
  }
  const levelChanges = new Map<string, number>();
  const foundZones = zones && new Set<string>();
  const foundNegations = new Set<string>();
  const foundCounters = new Set<string>();
  const found = new Set<number>();
  for (const point of timeline.timingPoints) for (const group of point.eventGroups) for (const event of group.events) {
    updateTargetNegations(targetNegations, event, foundNegations);
    updateStatCounters(context, counters, event, foundCounters);
    if (event.type === "monster_level_changed" && !foundZones?.has(event.card.instanceId))
      levelChanges.set(event.card.instanceId, (levelChanges.get(event.card.instanceId) ?? 0) + event.delta);
    trackStatZone(zones, event, foundZones);
    if (hasLPStats && !needsLP &&
        (event.type === "monster_normal_summoned" || event.type === "monster_special_summoned" ||
         event.type === "battle_position_changed" || event.type === "xyz_material_attached" ||
         event.type === "monster_control_changed" && event.position !== "face_down_defense" ||
         event.type === "card_moved" && event.fromObject.zone === "monster_zone" && event.fromObject.presentation === "face_up"))
      needsLP = usesLP(event.card.definitionId);
    if (state) updateHandSizes(handSizes, event, -1);
    if (event.type === "equip_changed" && event.outcome === "equipped" && "source" in event.cause &&
        event.cause.source === "effect_resolution") {
      const card = context.cardsById.get(event.cause.sourceCard.definitionId);
      if (card?.cardType === "spell" && card.spellType === "equip" && card.equipStat && card.equipStat.operation !== "add" &&
          card.equipStat.operation !== "double_original_during_calculation")
        needsLP = true;
    }
    if (!players || !("previousLifePoints" in event) || found.has(event.playerId)) continue;
    found.add(event.playerId);
    players[event.playerId].lifePoints = event.previousLifePoints;
  }
  for (const [id, gain] of levelChanges) {
    const monster = zones?.get(id)?.monster;
    if (monster) monster.levelGain = (monster.levelGain ?? 0) - gain;
  }
  return { ...context, duringCalculation: false, attackPoints, battle, calculating, synchroBases, players: needsLP ? players : undefined, handSizes, counters, otherImmunities, immunities, targetNegations, zones };
}

/** Delta mode seeds the fold from the real input and visits new groups only. History mode
 * checks the relevant causal chains, without requiring a reconstructed opening scene. */
export function assertMonsterStats(context: Definitions, timeline: GameTimeline, after?: GameState,
  delta?: { before: PlayingGameState; points: readonly TimingPoint[] }): void {
  const boundary = openingStats(context, timeline, after, delta?.before);
  // A complete replay starts before the declarations present in the final snapshot.
  const negatedNames = new Set<number>();
  if (delta) {
    for (const player of Object.values(delta.before.players))
      for (const entry of player.originalNameNegationsThisTurn ?? []) negatedNames.add(entry.banishedDefinitionId);
  } else if (boundary.zones) {
    for (const member of boundary.zones.values()) delete member.nameNegated;
  }
  // Attachments precede entry into the monster zone, potentially across a summon response.
  const pending = delta?.before.pendingSummon;
  const attachments = new Map<string, number>();
  if (pending?.method === "xyz_summon")
    attachments.set(key(pending.attachment.host), pending.attachment.materials.length);
  const { players, counters, handSizes } = boundary;
  const active: Active = delta ? collectHosts(delta.before) : new Map();
  const sameNameFusions = new Set<string>();
  if (delta) for (const player of Object.values(delta.before.players)) for (const monster of monsterSlots(player)) {
    if (monster?.sameNameFusionMaterial) sameNameFusions.add(key(monster));
  }
  const incoming = delta?.before.battleContinuation;
  if (delta && incoming?.timing === "calculation" && incoming.target.type === "monster") {
    const firstPoint = incoming.firstTimingChain?.activationEvent.timingPointId;
    const attacker = locateMonsterObject(delta.before.players, incoming.attacker);
    const target = locateMonsterObject(delta.before.players, incoming.target.card);
    const calculation: StatCalculation = { inDefense: attacker?.monster.position === "face_up_defense", firstPoint };
    boundary.calculating.set(key(incoming.attacker), calculation);
    const defending: StatCalculation = { inDefense: target?.monster.position === "face_up_defense", firstPoint };
    boundary.calculating.set(key(incoming.target.card), defending);
    if (attacker?.monster.sameNameFusionMaterial && attacker.monster.position !== "face_down_defense")
      defending.zeroSource = attacker.monster;
    if (target && target.monster.position !== "face_down_defense") {
      const host = { ...target, card: cardEventReference(target.monster) };
      calculation.targetAtk = nested => atBoundary(boundary, active, host, "atk", "current", nested);
      if (target.monster.sameNameFusionMaterial) calculation.zeroSource = target.monster;
    }
  }
  const availability = new Map<string, StatAvailability>();
  let comparison = delta?.before.battleContinuation?.comparison;
  let protectedPlayers = delta?.before.battleContinuation?.protectedBattlePlayers;
  const { results, comparisons, protections, emptyGroups } = bindStatResults(context, timeline, delta?.points ?? timeline.timingPoints, delta?.before);
  // Only a change active during this attack makes the calculation mandatory.
  // Once observed, battle destruction cannot erase that dependency.
  const damage = !delta && after?.status === "playing" ? after.battleContinuation : undefined;
  let synchroMaterials: Extract<DomainEvent, { type: "synchro_materials_used" }> | undefined;
  if (delta?.before.pendingSummon?.method === "synchro_summon") {
    const prior = timeline.timingPoints[delta.before.pendingSummon.materialPoint]?.eventGroups[0]?.events[0];
    if (prior?.type === "synchro_materials_used") synchroMaterials = prior;
  }
  const observedLinks = new Set<string>();
  let currentTurn = delta?.before.turnNumber;
  let modifiedCombatant = false;
  let foundCalculation = false;
  let terminal = false;
  for (const point of delta?.points ?? timeline.timingPoints) {
    // Replaying long histories repeatedly makes per-group iterator pairs and
    // repeated discriminant reads across many event shapes costly.
    const groups = point.eventGroups;
    if (!Array.isArray(point.eventGroups)) throw Error("Expected stat event groups");
    for (let index = 0; index < groups.length; index++) for (const event of groups[index]!.events) {
      const group = groups[index]!;
      const { type } = event;
      if (type === "attack_declared") {
        const definition = context.cardsById.get(event.attacker.definitionId);
        if (definition?.cardType === "monster" && definition.halveOriginalAtkWhileAttacking)
          boundary.attackPoints.set(key(event.attacker), point.timingPointId);
      }
      if (type === "attack_terminated" || type === "battle_step_ended" && event.step === "damage")
        boundary.attackPoints.clear();
      if (type === "battle_step_ended" && event.step === "damage") boundary.battle = undefined;
      if (type === "damage_timing_started" && event.combatants?.target.type === "monster")
        boundary.battle = [event.combatants.attacker.card, event.combatants.target.card, event.combatants.target.position];
      if (type === "damage_timing_started" && event.timing === "calculation") boundary.duringCalculation = true;
      if (type === "damage_timing_started" && event.timing === "calculation" && event.combatants?.target.type === "monster") {
        const { attacker, target } = event.combatants;
        const firstPoint = point.timingPointId;
        boundary.calculating.set(key(target.card), { inDefense: target.position === "face_up_defense", firstPoint,
          ...(sameNameFusions.has(key(attacker.card)) && { zeroSource: attacker.card }) });
        boundary.calculating.set(key(attacker.card), { inDefense: attacker.position === "face_up_defense", firstPoint,
          ...(sameNameFusions.has(key(target.card)) && { zeroSource: target.card }),
          targetAtk: nested => atBoundary(boundary, active, { ...target, playerId: target.controllerId }, "atk", "current", nested) });
      }
      if (type === "damage_timing_ended" && event.timing === "calculation") {
        boundary.duringCalculation = false;
        boundary.calculating.clear();
      }
      if (type === "turn_started") currentTurn = event.turnNumber;
      if ("activationContext" in event) currentTurn ??= event.activationContext.turnNumber;
      if (type === "synchro_materials_used") synchroMaterials = event;
      if (type === "monster_special_summoned") auditSummonSetting(boundary, timeline, event, active);
      if (type === "monster_special_summoned" && event.summonMethod === "fusion_summon" &&
          usedSameNameMaterial(context, timeline, event)) sameNameFusions.add(key(event.card));
      if (type === "monster_special_summoned" && "inputType" in event.cause && event.cause.inputType === "contact_summon") {
        const definition = context.cardsById.get(event.card.definitionId);
        if (definition?.cardType === "monster" && definition.originalPerFusionMaterial &&
            !suppressedStatSources(context.cardsById, boundary.zones)?.(definition))
          boundary.synchroBases.set(key(event.card), { fusionMaterialCount: event.cause.materials.length });
      }
      if (type === "monster_special_summoned" && event.summonMethod === "synchro_summon") {
        const definition = context.cardsById.get(event.card.definitionId);
        if (definition?.cardType === "monster" && definition.originalPerSynchroMaterial) {
          if (!synchroMaterials || synchroMaterials.target.instanceId !== event.card.instanceId ||
              synchroMaterials.target.zoneVersion + 1 !== event.card.zoneVersion)
            throw Error("Missing Synchro material basis");
          if (!suppressedStatSources(context.cardsById, boundary.zones)?.(definition))
            boundary.synchroBases.set(key(event.card), { synchroMaterialCount: synchroMaterials.materials.length });
        }
        synchroMaterials = undefined;
      }
      if (event === group.events[0] && active.size && group.events.some(e => e.type === "card_moved" || e.type === "xyz_material_attached" ||
          e.type === "equip_changed" || e.type === "battle_position_changed")) auditEquipReleases(active, group.events);
      if (type === "chain_resolved" && event.outcome === "applied" && "source" in event.cause &&
          event.cause.source === "effect_resolution") {
        const cause = event.cause;
        const spell = context.cardsById.get(cause.sourceCard.definitionId);
        if (spell?.cardType === "spell" && spell.spellType === "equip" &&
            bindHistoryChainReference(timeline, { ...event, activationEvent: cause.activationEvent }).event.type === "spell_activated" &&
            !groups[index - 1]?.events.some(e => e.type === "equip_changed" && e.outcome === "equipped" && same(e.cause, cause)))
          throw new Error("Missing successful Equip establishment");
      }
      if (type === "equip_changed" && event.outcome === "equipped")
        auditEquipEstablishment(context, timeline, point, index, event, active);
      updateStatCounters(context, counters, event);
      if (comparisons.has(event)) comparison = "original";
      const added = protections.get(event);
      if (added) protectedPlayers = [...new Set([...(protectedPlayers ?? []), ...added])];
      if (type === "damage_timing_ended" && event.timing === "end") {
        comparison = undefined;
        protectedPlayers = undefined;
      }
      if (type === "battle_damage_calculated" && protectedPlayers &&
          (event.result.pendingDestruction.length || event.result.damage?.amount && protectedPlayers.includes(event.result.damage.playerId)))
        throw Error("Calculation ignored battle protection");
      if (type === "battle_damage_calculated" && (event.result.comparison !== comparison ||
          comparison && event.result.combatants?.target.type !== "monster"))
        throw Error("Battle comparison disagrees with resolved effects");
      if (type === "battle_destruction_determined") {
        const calculation = groups[0]?.events.find(fact => fact.type === "battle_damage_calculated");
        if (calculation && !calculation.result.pendingDestruction.some(entry => same(entry, event.object)))
          throw new Error("Destruction determination disagrees with frozen battle stats");
      }
      assertFrozenStats(boundary, active, event, point, index, timeline);
      updateHandSizes(handSizes, event, 1);
      if (type === "spell_trap_immunity") {
        if (event.change === "applied" && "source" in event.cause && event.cause.source === "effect_resolution")
          boundary.immunities.set(key(event.card), event.cause.sourceCard);
        else boundary.immunities.delete(key(event.card));
      }
      if (type === "other_effect_immunity") {
        if (event.change === "applied") boundary.otherImmunities.add(key(event.card));
        else boundary.otherImmunities.delete(key(event.card));
      }
      if (type === "battle_position_changed" && event.to === "face_down_defense") {
        boundary.otherImmunities.delete(key(event.card));
        boundary.immunities.delete(key(event.card));
      }
      updateTargetNegations(boundary.targetNegations, event);
      if (type === "monster_negation" && event.change === "applied") {
        const id = key(event.card);
        boundary.synchroBases.delete(id);
        removeSelfOnlyModifiers(active, id);
      }
      const established = trackStatZone(boundary.zones, event);
      if (boundary.zones) trackNameNegations(context, timeline, event, negatedNames, boundary.zones);
      if (type === "xyz_material_attached") attachments.set(key(event.host), event.materialIndex + 1);
      if (type === "card_moved" && event.toObject.zone === "monster_zone") {
        const host = boundary.zones?.get(event.card.instanceId)?.monster;
        if (host) host.materials = attachments.get(key(event.toObject.objectId)) ?? 0;
      }
      if (established !== undefined && (active.size || boundary.synchroBases.size)) {
        const suppresses = suppressesStatsOf(context.cardsById.get(established));
        if (suppresses && boundary.synchroBases.size && boundary.zones) {
          for (const [instanceId, member] of boundary.zones) {
            if (member.monster && member.definitionId !== undefined && suppresses(context.cardsById.get(member.definitionId)))
              boundary.synchroBases.delete(key({ instanceId, zoneVersion: member.monster.zoneVersion }));
          }
        }
        if (suppresses) for (const [id, host] of active) {
          if (!suppresses(context.cardsById.get(host.card.definitionId))) continue;
          removeSelfOnlyModifiers(active, id);
        }
      }
      if (type === "chain_resolved") auditOpponentGains(boundary, active, timeline, point, event, observedLinks);
      if (players && "previousLifePoints" in event) {
        const player = players[event.playerId];
        // Transaction deltas already have assertLifePointDelta. Replays must
        // also establish continuity between successive historical readings.
        if (!delta) {
          const expected = type === "life_points_recovered" ? player.lifePoints + event.amount
            : Math.max(0, player.lifePoints - event.amount);
          if (player.lifePoints !== event.previousLifePoints || expected !== event.newLifePoints)
            throw new Error("Invalid Life Point boundary for monster stats");
        }
        player.lifePoints = event.newLifePoints;
      }
      if (damage?.calculation.status === "calculated" && type === "battle_damage_calculated" &&
          same(event.declaration, damage.declaration)) {
        if (!same(event.result, damage.calculation)) throw new Error("Damage continuation disagrees with its frozen calculation");
        foundCalculation = true;
      }
      if (type === "game_finished") {
        terminal = true;
      }
      if (type === "monster_stat_expired") {
        const deadline = event.modifier.lifetime.type;
        if (terminal || !("source" in event.cause) || event.cause.source !== "rule" ||
            !("turnNumber" in event.cause) || (deadline === "until_phase" && event.cause.turnNumber !== currentTurn) ||
            (delta && deadline !== "until_phase" && (event.cause.playerId !== delta.before.activePlayerId ||
            event.cause.turnNumber !== delta.before.turnNumber ||
            (deadline === "until_damage_step_end" && delta.before.battleContinuation?.timing !== "end") ||
            (deadline === "until_calculation_end" && delta.before.battleContinuation?.timing !== "calculation") ||
            (deadline === "until_turn_end" && delta.before.phase !== "end")))) throw new Error("Stat expiry outside its deadline");
        domainEventSchema.parse(event);
        assertExpiry(active, point, index, event);
      } else if (active.size && (type === "phase_started" || type === "phase_ended") &&
          [...active.values()].some(host => host.modifiers.some(m =>
            expiresAtPhase(m.lifetime, event.phase, event.playerId, type === "phase_started" ? "start" : "end")))) {
        throw Error("Stat modifiers survived their phase deadline");
      } else if (active.size && type === "damage_timing_ended" && (event.timing === "calculation" || event.timing === "end") &&
          [...active.values()].some(host => host.modifiers.some(m =>
            m.lifetime.type === (event.timing === "calculation" ? "until_calculation_end" : "until_damage_step_end")))) {
        throw Error("Stat modifiers survived their damage deadline");
      } else if (active.size && type === "turn_ended" && hasPendingExpiry(active)) {
        throw new Error("Stat modifiers survived actual turn end");
      } else if (type === "xyz_material_attached" || type === "card_moved" && event.fromObject.zone === "monster_zone") {
        const id = key(event.fromObject.objectId);
        const host = active.get(id);
        if (host && !matchesHost(host, { ...event.fromObject, card: { ...event.card, ...event.fromObject.objectId } }))
          throw new Error("Stat exit at the wrong monster location");
        active.delete(id);
        counters.delete(id);
        availability.set(id, "target_missing");
      } else if (type === "monster_control_changed" || type === "monster_relocated") {
        const id = key(event.card);
        const host = active.get(id);
        if (host) active.set(id, { ...host, playerId: event.playerId,
          zoneIndex: type === "monster_relocated" ? event.toZoneIndex : event.zoneIndex });
      } else if (type === "battle_position_changed") {
        const id = key(event.card);
        const host = active.get(id);
        const calculation = boundary.calculating.get(id);
        if (boundary.battle && isSameCardObject(boundary.battle[1], event.card))
          boundary.battle = [boundary.battle[0], boundary.battle[1], event.to];
        if (calculation) calculation.inDefense = event.to === "face_up_defense";
        if (host && !matchesHost(host, event)) throw new Error("Wrong stat position change");
        if (event.to === "face_down_defense") {
          active.delete(id);
          counters.delete(id);
          availability.set(id, "no_eligible_cards");
        } else if (availability.get(id) !== "target_missing") availability.set(id, "face_up");
      } else if (isStatResult(event)) {
        if (!terminal && emptyGroups.has(event)) continue;
        const binding = results.get(event);
        if (terminal || !binding) throw new Error("Stat result is missing its own Chain completion");
        if (event === binding.events[0]) assertStatResult(boundary, binding, delta?.before, availability, active);
      } else if (terminal && type === "chain_resolved" && isStatCardResolution(context, timeline, event.cause)) {
        throw new Error("Stat resolution after game end");
      } else if (isActivationEvent(event) && isStatActivation(context, event)) {
        const member = group.events.find(e => e.type === "chain_added");
        if (!member) throw new Error("Missing stat Chain member");
        const ref = { sequenceId: member.sequenceId, chainNumber: member.chainNumber,
          activationEvent: { timingPointId: point.timingPointId, eventGroupId: group.eventGroupId, eventId: event.eventId } };
        const { changes } = bindStatTargets(context, timeline, ref, "activation", delta?.before);
        const lifecycle = after?.status === "playing" && after.chainLifecycle;
        const chain = lifecycle && lifecycle.status !== "idle" && lifecycle.chains.find(c => same(c.activationEvent, ref.activationEvent));
        const checkSelection = (selected: StatChange["selected"]) => {
          if (terminal || selected.some(target => {
            const prior = availability.get(key(target.card));
            return prior === "target_missing" ||
              (prior !== undefined && (prior === "no_eligible_cards") !== (target.location.presentation === "face_down"));
          })) throw new Error("Unavailable stat target at activation");
          const targetId = selected[0]?.targetId;
          if (targetId === undefined) return;
          const targets = selected.map(({ card, location: { playerId, zone, zoneIndex } }) => ({ card, playerId, zone, zoneIndex }));
          if (chain && !same(chain.continuation.targetsById.filter(t => t.targetId === targetId), [{ targetId, targets }]))
            throw new Error("Stat continuation target mismatch");
        };
        for (const { selected, reading } of changes) {
          checkSelection(selected);
          if (reading) checkSelection([reading]);
        }
      }
    }
    if (damage?.calculation.status === "calculated" && point.timingPointId >= damage.declaration.timingPointId)
      modifiedCombatant ||= boundary.attackPoints.has(key(damage.attacker)) || active.has(key(damage.attacker)) || counters.has(key(damage.attacker)) ||
        (damage.target.type === "monster" && (active.has(key(damage.target.card)) || counters.has(key(damage.target.card))));
  }
  if (!after) return;
  if (after.status === "playing" && after.battleContinuation?.comparison !== comparison)
    throw Error("Unbound battle comparison");
  if (after.status === "playing" && !same(after.battleContinuation?.protectedBattlePlayers, protectedPlayers))
    throw Error("Unbound battle protection");
  if (!delta && players && (players[0].lifePoints !== after.players[0].lifePoints || players[1].lifePoints !== after.players[1].lifePoints))
    throw new Error("Monster stat history disagrees with final Life Points");
  if (modifiedCombatant && !foundCalculation) throw new Error("Modified battle requires its frozen calculation");
  for (const player of Object.values(after.players)) for (const monster of monsterSlots(player)) {
    if (!monster) continue;
    const definition = context.cardsById.get(monster.definitionId);
    if (!!monster.sameNameFusionMaterial !== sameNameFusions.has(key(monster)))
      throw Error("Same-name material disagrees with Fusion history");
    if (monster.attackStatPoint !== boundary.attackPoints.get(key(monster)))
      throw Error("Attack stat marker disagrees with declaration");
    const basis = boundary.synchroBases.get(key(monster));
    if (monster.fusionMaterialCount !== basis?.fusionMaterialCount) throw Error("Incorrect Fusion material basis");
    if (monster.synchroMaterialCount !== basis?.synchroMaterialCount)
      throw Error("Synchro material count disagrees with summon history");
    if (monster.replacedSynchroOriginal !== basis?.replacedSynchroOriginal)
      throw Error("Synchro original replacement disagrees with stat history");
    if (boundary.zones && definition?.cardType === "monster" && providesFieldStats(definition) &&
        (monster.fieldStatCycle ?? 0) !== boundary.zones.get(monster.instanceId)?.monster?.cycle)
      throw Error("Field stat cycle disagrees with position changes");
  }
  if (!delta) assertStatEquipmentPairs(context.cardsById, after);
  const actual = collectHosts(after);
  if (actual.size !== active.size || [...active].some(([id, expected]) => !same(expected, actual.get(id))))
    throw new Error("Current stat modifiers disagree with the ordered transaction facts");
}
