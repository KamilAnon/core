import { monsterAt } from "../domain/monster-zones.js";
import { canDeclareAttacks, hasAttackerBan } from "./rules/attack-declaration.js";
import type { RuleContext } from "./rules/context.js";
import { getMonsterCardDefinition } from "./rules/shared.js";
import { allowsDirectAttack, isAttackTargetProtected, hasAttackOpportunity, isAttackBlockedBySummon } from "./rules/attack.js";
import { currentAttacker, replayTargets } from "./rules/attack-assessment.js";
import { defenderSnapshot, lostDirectPermission } from "./rules/attack-eligibility.js";
import { cardObjectIdOf, isSameCardObject } from "../domain/card-object.js";
import type { AttackContext } from "../domain/attack-context.js";
import type { PlayerInput } from "../domain/input.js";
import type { CardInstance, MonsterInstance, PlayingGameState, GameState } from "../domain/state.js";
import { flattenTimeline, type GameTimeline, type TimingPoint, type DomainEvent } from "../domain/timeline.js";
import { historyEventAt, isActivationEvent, sameHistoryIdentity as same } from "./history-binding.js";

type Definitions = Pick<RuleContext, "cardsById">;
function declarationAt(timeline: GameTimeline, reference: AttackContext["declaration"]) {
  const event = historyEventAt(timeline, reference);
  if (event.type !== "attack_declared") throw new Error("Attack reference must identify its actual declaration");
  return event;
}
const referenceOf = (point: TimingPoint, groupId: number, event: DomainEvent) =>
  ({ timingPointId: point.timingPointId, eventGroupId: groupId, eventId: event.eventId });
const referenceKey = (reference: AttackContext["declaration"]) =>
  `${reference.timingPointId}:${reference.eventGroupId}:${reference.eventId}`;

function movedDefenderObjects(objects: AttackContext["defenderSnapshot"], event: Extract<DomainEvent, { readonly type: "card_moved" }>, playerId: 0 | 1) {
  const remaining = event.fromObject.zone === "monster_zone" && event.fromObject.playerId === playerId
    ? objects.filter(card => !isSameCardObject(card, event.fromObject.objectId)) : [...objects];
  if (event.toObject.zone === "monster_zone" && event.toObject.playerId === playerId) remaining.push(event.toObject.objectId);
  return remaining.sort((a, b) => `${a.instanceId}:${a.zoneVersion}` < `${b.instanceId}:${b.zoneVersion}` ? -1 : 1);
}

function validReplayCause(context: Definitions | undefined, point: TimingPoint, groupId: number,
  events: readonly DomainEvent[], event: Extract<DomainEvent, { type: "attack_replay_required" }>,
  defender: 0 | 1, direct: boolean) {
  if (!same(event.defenderSnapshot, event.currentDefenders))
    return events.slice(0, events.indexOf(event)).some(e => e.type === "card_moved" && same(e.cause, event.cause) &&
      (e.fromObject.zone === "monster_zone" && e.fromObject.playerId === defender ||
       e.toObject.zone === "monster_zone" && e.toObject.playerId === defender));
  const resolved = point.eventGroups[groupId - 1]?.events[0];
  if (!direct || !event.currentDefenders.length || resolved?.type !== "chain_resolved" ||
      !same(resolved.cause, event.cause) || !("source" in event.cause) || event.cause.source !== "effect_resolution")
    return false;
  return !context || context.cardsById.get(event.cause.sourceCard.definitionId)?.effects?.some(e =>
    "influence" in e && e.influence.type === "negate_field_monster_influences");
}

type AttackChoice = Extract<DomainEvent, { type: "attack_declared" | "attack_target_reselected" }>;

// Responses may change the board after a choice. Only its frozen set applies here.
function assertFrozenTarget(context: Definitions | undefined, attacker: CardInstance, choice: AttackChoice,
  evidence: PlayingGameState | { events: readonly DomainEvent[]; turnNumber: number | undefined }): void {
  const choiceState = "events" in evidence ? undefined : evidence;
  const { target, defenderSnapshot: snapshot } = choice;
  if (target.playerId === choice.playerId) throw new Error("Attack target must belong to the defender");
  if (target.type === "player") {
    // Legacy declarations without a snapshot only establish the attacker's own restriction.
    if (context && !allowsDirectAttack(context, attacker, !!snapshot?.length, choiceState)) {
      // A resolved grant may have expired by the time this choice is audited.
      if ("events" in evidence && getMonsterCardDefinition(context, attacker).cannotDirectAttack !== true) {
        for (let i = evidence.events.indexOf(choice) - 1; i >= 0; --i) {
          const event = evidence.events[i]!;
          if (event.type !== "direct_attack_permission" || event.turnNumber !== evidence.turnNumber ||
              !isSameCardObject(event.card, attacker)) continue;
          if (event.change === "applied") return;
          break;
        }
      }
      throw new Error("Prohibited direct attack at target selection");
    }
  } else if (snapshot && !snapshot.some(card => isSameCardObject(card, target.card))) {
    throw new Error("Attack target must be a member of its defending snapshot");
  }
}

function assertChosenSlot(context: Definitions | undefined, before: PlayingGameState, attacker: MonsterInstance, { target, targetHasXyzMaterials }: AttackChoice): void {
  if (target.type === "player") return;
  const card = monsterAt(before.players[target.playerId], target.zoneIndex);
  if (!card || !!targetHasXyzMaterials !== !!card.xyzMaterials?.length || !isSameCardObject(card, target.card) || card.definitionId !== target.card.definitionId ||
      card.ownerId !== target.card.ownerId || target.presentation !== (card.position === "face_down_defense" ? "face_down" : "face_up"))
    throw new Error("Attack target must match the selected monster slot");
  if (context && isAttackTargetProtected(context, before, target.playerId, card, attacker))
    throw new Error("Attack target was protected at selection");
}

/** Current scene and history stay independent; only the current attack's necessary closure is bound. */
export function assertAttackLiveReferences(state: PlayingGameState, timeline: GameTimeline, context?: Definitions): void {
  const attack = state.attackContext;
  if (attack === undefined) return;
  const declaration = declarationAt(timeline, attack.declaration);
  if (context && attack.stage === "replay_selection" && replayTargets(context, attack, state).length === 0)
    throw new Error("Live replay must have a legal target");
  const events = flattenTimeline(timeline);
  const facts = events.filter(e => "declaration" in e && same(e.declaration, attack.declaration));
  const reselections = facts.filter(e => e.type === "attack_target_reselected");
  const latest = reselections.at(-1);
  const current = latest ?? declaration;
  assertFrozenTarget(context, declaration.attacker, current, { events, turnNumber: declaration.turnNumber });
  const snapshot = current.defenderSnapshot;
  if (snapshot === undefined || !same(snapshot, attack.defenderSnapshot) ||
      (latest === undefined ? attack.latestReselection !== undefined : attack.latestReselection === undefined || !same(historyEventAt(timeline, attack.latestReselection), latest)))
    throw new Error("Current attack snapshot and latest reselection must bind their actual responsibility");
  const conditions = facts.filter(e => e.type === "attack_replay_required");
  const opened = facts.filter(e => e.type === "attack_replay_selection_opened");
  const condition = conditions.at(-1);
  if (conditions.length !== reselections.length + (attack.replayRequired ? 1 : 0) ||
      opened.length !== reselections.length + (attack.stage === "replay_selection" ? 1 : 0) ||
      (attack.replayRequired && (condition === undefined || attack.replayCondition === undefined ||
        !same(historyEventAt(timeline, attack.replayCondition), condition) || !same(condition.roundStart, attack.latestReselection ?? attack.declaration))) ||
      (!attack.replayRequired && attack.replayCondition !== undefined))
    throw new Error("Live replay state requires its current round's exact condition and opening");
  const target = current.target.type === "monster"
    ? { type: "monster", playerId: current.target.playerId, card: cardObjectIdOf(current.target.card) }
    : current.target;
  if (!isSameCardObject(attack.attacker, declaration.attacker) || attack.playerId !== declaration.playerId ||
      !same(target, attack.target) || declaration.turnNumber !== state.turnNumber ||
      declaration.attackOpportunityConsumed !== true || !state.attackedMonsterIds.includes(attack.attacker.instanceId))
    throw new Error("Current attack must match its frozen declaration and consumed entity opportunity");
  const closed = facts.filter(e => e.type === "attack_declaration_window_closed");
  if (closed.length !== (attack.stage === "declaration_response" ? 0 : 1) ||
      facts.some(e => e.type === "attack_terminated" || e.type === "damage_entry_confirmed") ||
      facts.filter(e => e.type === "attack_eligibility_lost").length !== (attack.eligibilityLost ? 1 : 0))
    throw new Error("Attack live state conflicts with its actual lifecycle facts");
  const requests = facts.filter(e => e.type === "damage_entry_requested");
  const cancellations = facts.filter(e => e.type === "damage_entry_cancelled");
  if (requests.length !== cancellations.length + (attack.stage === "damage_confirmation" ? 1 : 0))
    throw new Error("Current attack requires exactly its open damage request");
  if (attack.stage === "damage_confirmation") {
    const request = historyEventAt(timeline, attack.request);
    if (request.type !== "damage_entry_requested" || !same(request.declaration, attack.declaration) ||
        request.playerId !== attack.playerId || requests.at(-1) !== request)
      throw new Error("Attack confirmation must bind its latest actual request");
  }
}

/** History checks lifecycle causality, not replay of the current board or temporary continuation policy. */
export function assertAttackHistory(timeline: GameTimeline, context?: Definitions): void {
  const seen = new Map<string, { closed: boolean; lost: boolean; ended: boolean; replay?: { condition: AttackContext["declaration"]; opened: boolean } | undefined; roundStart?: AttackContext["declaration"] | undefined; snapshot?: AttackContext["defenderSnapshot"] | undefined; defenders?: AttackContext["defenderSnapshot"] | undefined; defenderId: 0 | 1; request?: AttackContext["declaration"] | undefined }>();
  const events = flattenTimeline(timeline);
  for (const point of timeline.timingPoints) for (const group of point.eventGroups) for (const event of group.events) {
    if (event.type === "attack_declared") {
      assertFrozenTarget(context, event.attacker, event, { events, turnNumber: event.turnNumber });
      if (!("inputType" in event.cause) || event.cause.playerId !== event.playerId ||
          event.cause.inputType !== (event.target.type === "player" ? "attack_player" : "attack_monster"))
        throw new Error("Attack declaration must match the chosen input");
      const key = referenceKey(referenceOf(point, group.eventGroupId, event));
      seen.set(key, { closed: false, lost: false, ended: false, roundStart: referenceOf(point, group.eventGroupId, event), snapshot: event.defenderSnapshot, defenders: event.defenderSnapshot, defenderId: event.target.playerId });
      continue;
    }
    if (event.type === "card_moved") for (const tracked of seen.values()) {
      if (!tracked.ended && tracked.defenders !== undefined)
        tracked.defenders = movedDefenderObjects(tracked.defenders, event, tracked.defenderId);
    }
    if ("source" in event.cause && event.cause.source === "battle") {
      const source = declarationAt(timeline, event.cause.declaration);
      if (events.indexOf(source) >= events.indexOf(event) || source.playerId !== event.cause.playerId)
        throw new Error("Battle cause must bind its earlier declaration and player");
    }
    if (!("declaration" in event) || isDamageFact(event.type)) continue;
    const declaration = declarationAt(timeline, event.declaration);
    const tracked = seen.get(referenceKey(event.declaration));
    if (tracked === undefined || tracked.ended) throw new Error("Attack lifecycle requires an earlier, unfinished declaration");
    // Only fixed bans rule out replay unconditionally. Live validation also knows
    // current materials and grants that might permit a second ordinary attack.
    const definition = context && tracked.defenders?.length === 0
      ? getMonsterCardDefinition(context, declaration.attacker) : undefined;
    const blocked = definition?.cannotDirectAttack === true;
    switch (event.type) {
      case "attack_declaration_window_closed":
        if (tracked.closed || !("source" in event.cause) || event.cause.source !== "battle" || !same(event.cause.declaration, event.declaration))
          throw new Error("Declaration window closes once under its own responsibility");
        tracked.closed = true; break;
      case "attack_eligibility_lost":
        if (tracked.lost || !isSameCardObject(event.attacker, declaration.attacker)) throw new Error("Eligibility loss must identify the original attacker once");
        tracked.lost = true; break;
      case "attack_replay_required": {
        const choice = historyEventAt(timeline, event.roundStart);
        if (tracked.lost || tracked.replay !== undefined || !same(event.roundStart, tracked.roundStart) ||
            !same(tracked.snapshot, event.defenderSnapshot) || !same(tracked.defenders, event.currentDefenders) ||
            group.events.length !== 1 || !validReplayCause(context, point, group.eventGroupId, events, event,
              declaration.target.playerId, (choice.type === "attack_declared" || choice.type === "attack_target_reselected") &&
                choice.target.type === "player"))
          throw new Error("Replay requires defender movement or loss of direct attack permission in this round");
        tracked.replay = { condition: referenceOf(point, group.eventGroupId, event), opened: false }; break;
      }
      case "attack_replay_selection_opened":
        if (blocked || !tracked.closed || tracked.lost || tracked.request !== undefined || tracked.replay?.opened !== false || !same(tracked.replay.condition, event.condition) ||
            !("source" in event.cause) || event.cause.source !== "battle" || !same(event.cause.declaration, event.declaration))
          throw new Error("Replay selection requires its exact pending condition and closed responsibilities");
        tracked.replay.opened = true; break;
      case "attack_target_reselected":
        assertFrozenTarget(context, declaration.attacker, event, { events, turnNumber: declaration.turnNumber });
        if (blocked || tracked.lost || tracked.replay?.opened !== true || !same(tracked.replay.condition, event.condition) || event.playerId !== declaration.playerId ||
            event.target.playerId !== declaration.target.playerId || !("inputType" in event.cause) || event.cause.inputType !== "reselect_attack_target" || event.cause.playerId !== event.playerId || !same(tracked.defenders, event.defenderSnapshot))
          throw new Error("Reselection requires its opened condition and attacking player input");
        tracked.replay = undefined; tracked.roundStart = referenceOf(point, group.eventGroupId, event); tracked.snapshot = event.defenderSnapshot; break;
      case "damage_entry_requested":
        if (!tracked.closed || tracked.lost || tracked.replay !== undefined || tracked.request !== undefined || event.playerId !== declaration.playerId ||
            !("inputType" in event.cause) || event.cause.inputType !== "enter_damage_step" || event.cause.playerId !== event.playerId)
          throw new Error("Damage request requires the turn player's continuing attack");
        tracked.request = referenceOf(point, group.eventGroupId, event); break;
      case "damage_entry_cancelled":
        if (!same(tracked.request, event.request) || !point.eventGroups.some(g => g.events.some(e => isActivationEvent(e) && same(e.cause, event.cause))))
          throw new Error("Damage cancellation requires the exact open request and actual legal activation");
        tracked.request = undefined; break;
      case "damage_entry_confirmed":
        if (tracked.lost || tracked.replay !== undefined || !same(tracked.request, event.request) || event.playerId !== declaration.target.playerId ||
            !("inputType" in event.cause) || event.cause.inputType !== "pass" || event.cause.playerId !== event.playerId ||
            !point.eventGroups.some(g => g.events.some(e => e.type === "battle_step_started" && e.step === "damage")))
          throw new Error("Damage confirmation requires its request, defender and actual entry");
        tracked.ended = true; break;
      case "attack_terminated": {
        const restriction = definition?.cannotDirectAttack ||
          (definition?.attacksPerBattlePhase === "fusion_material_count_vs_monsters" &&
            events.slice(0, events.indexOf(declaration)).some(prior => prior.type === "attack_declared" &&
              prior.turnNumber === declaration.turnNumber && prior.attacker.instanceId === declaration.attacker.instanceId));
        if (context && event.reason !== "replay_declined" &&
            (event.reason === "battle_phase_ended" ? !tracked.closed || point.closedBy !== "effect_resolution_completed" :
              tracked.lost ? event.reason !== "attacker_ineligible" :
              !(tracked.closed && tracked.replay?.opened === false &&
                (event.reason === "all_targets_protected" ? tracked.defenders?.length :
                  restriction && event.reason === "direct_attack_blocked") &&
                point.closedBy === "attack_response_completed")))
          throw new Error("Termination reason conflicts with attack eligibility or replay targets");
        if (event.reason === "replay_declined") {
          if (tracked.lost || tracked.replay?.opened !== true || !("inputType" in event.cause) ||
              event.cause.inputType !== "decline_attack" || event.cause.playerId !== declaration.playerId)
            throw new Error("Decline requires an opened replay and attacking player input");
        } else if (!("source" in event.cause) || event.cause.source !== "battle" || !same(event.cause.declaration, event.declaration))
          throw new Error("Termination must belong to the actual attack");
        tracked.ended = true; break;
      }
    }
  }
}

/** Fold responsibility events against this transaction's input, including intermediate damage entry. */
export function assertAttackDelta(before: PlayingGameState, input: PlayerInput, points: readonly TimingPoint[], after: GameState, context?: Definitions, timeline?: GameTimeline): void {
  let attack = before.attackContext;
  let opportunities = [...before.attackedMonsterIds];
  const events = flattenTimeline({ schemaVersion: 4, timingPoints: points });
  let terminal = false;
  let defenders = defenderSnapshot(before, before.attackContext?.target.playerId ?? (before.activePlayerId === 0 ? 1 : 0));
  const defenderId = before.attackContext?.target.playerId ?? (before.activePlayerId === 0 ? 1 : 0);
  for (const point of points) for (const group of point.eventGroups) for (const event of group.events) {
    if (terminal && ("declaration" in event || event.type === "attack_declared")) throw new Error("No attack facts after terminal completion");
    if (event.type === "card_moved") {
      defenders = movedDefenderObjects(defenders, event, defenderId);
    }
    if (event.type === "turn_started") opportunities = [];
    if (event.type === "attack_declared") {
      if (context && !canDeclareAttacks(context, before)) throw new Error("Prohibited attack declaration");
      assertFrozenTarget(context, event.attacker, event, before);
      const attacker = monsterAt(before.players[before.activePlayerId], event.zoneIndex);
      if (context && attacker && hasAttackerBan(context, before, before.activePlayerId, attacker))
        throw new Error("Prohibited attack declaration");
      if (!attacker || !isSameCardObject(attacker, event.attacker) || attacker.definitionId !== event.attacker.definitionId ||
          (context && isAttackBlockedBySummon(context, before, attacker)) ||
          attack !== undefined || !hasAttackOpportunity(context, before, attacker, timeline, opportunities) || event.attackOpportunityConsumed !== true ||
          event.turnNumber !== before.turnNumber || event.playerId !== before.activePlayerId ||
          event.target.playerId !== defenderId || input.playerId !== event.playerId ||
          !("inputType" in event.cause) || event.cause.inputType !== input.type || event.cause.playerId !== input.playerId ||
          (event.target.type === "player" ? input.type !== "attack_player" :
            input.type !== "attack_monster" || input.targetId !== event.target.card.instanceId) ||
          !("attackerId" in input) || input.attackerId !== event.attacker.instanceId || !same(event.defenderSnapshot, defenders))
        throw new Error("Declaration must consume exactly one new entity attack opportunity");
      assertChosenSlot(context, before, attacker, event);
      opportunities.push(event.attacker.instanceId);
      attack = { stage: "declaration_response", attacker: cardObjectIdOf(event.attacker), playerId: event.playerId,
        target: event.target.type === "monster" ? { type: "monster", playerId: event.target.playerId, card: cardObjectIdOf(event.target.card) } : event.target,
        declaration: referenceOf(point, group.eventGroupId, event), eligibilityLost: false, defenderSnapshot: event.defenderSnapshot ?? [], replayRequired: false };
      if (after.status !== "playing" || !same(after.triggerTiming?.sourceEvent, attack.declaration) ||
          after.triggerTiming?.layer !== "turn_player_mandatory" ||
          after.triggerScope?.type !== "rule_action" || after.triggerScope.scopeId !== after.triggerTiming.scopeId ||
          !same(after.triggerScope.eventReferences, [attack.declaration]) ||
          !after.triggerScope.eligibilities.every(candidate =>
            (candidate.sourceType === "monster_effect" && candidate.sourceZone === "monster_zone" ||
             candidate.sourceType === "monster_effect" && candidate.sourceZone === "hand" &&
             event.target.type === "player" && candidate.controllerId === event.target.playerId &&
             !candidate.mandatory && candidate.timingPolicy === "when_optional" ||
             candidate.sourceType === "trap_card_activation" && candidate.sourceZone === "spell_trap_zone" &&
             !candidate.mandatory && candidate.timingPolicy === "when_optional") &&
            same(candidate.matchedEvents, [attack!.declaration])) ||
          !after.triggerTiming.candidates.every(candidate => after.triggerScope!.eligibilities.some(
            collected => same(collected, candidate))) ||
          !point.eventGroups.slice(group.eventGroupId + 1).some(g => g.events.some(e =>
            e.type === "trigger_timing_opened" && e.scopeId === after.triggerTiming!.scopeId)) ||
          point.closedBy !== "attack_declared" || after.quickTiming !== undefined)
        throw new Error("Declaration must atomically open its trigger confirmation after the declaration group");
    }
    if ("declaration" in event && !isDamageFact(event.type)) {
      if (attack === undefined || !same(attack.declaration, event.declaration)) throw new Error("Attack fact must belong to the current declaration");
      const attacker = currentAttacker(attack, before.players);
      const blocked = context && attacker && attack.replayRequired && replayTargets(context, attack, before).length === 0;
      switch (event.type) {
        case "attack_declaration_window_closed":
          if (attack.stage !== "declaration_response") throw new Error("Duplicate declaration window closure");
          attack = { ...attack, stage: "continuing" }; break;
        case "attack_eligibility_lost": {
          if (attack.eligibilityLost || !isSameCardObject(attack.attacker, event.attacker)) throw new Error("Duplicate or wrong eligibility loss");
          if (event.reason === "attack_negated") {
            const cause = event.cause;
            const pending = before.pendingEffectResolution;
            if (!pending || input.type !== "resolve_pending_effect" || !("source" in cause) || cause.source !== "effect_resolution" ||
                !same(cause.activationEvent, pending.activationEvent) ||
                context && !context.cardsById.get(pending.sourceCard.definitionId)?.effects?.some(effect =>
                  "resolution" in effect && effect.effectId === pending.effectId &&
                  effect.resolution.some(segment => segment.actions.some(a => a.actionType === "negate_attack"))))
              throw new Error("Attack negation requires a resolving negation effect");
            attack = { ...attack, eligibilityLost: true }; break;
          }
          const prior = events.slice(0, events.indexOf(event));
          const evidence = prior.find(e =>
            e.type === "card_moved" && isSameCardObject(e.fromObject.objectId, attack!.attacker) && e.fromObject.zone === "monster_zone" && e.fromObject.playerId === attack!.playerId ||
            e.type === "battle_position_changed" && isSameCardObject(e.card, attack!.attacker) && e.playerId === attack!.playerId && e.from === "attack" && e.to !== "attack");
          if (!evidence || !same(evidence.cause, event.cause)) throw new Error("Eligibility loss requires its actual movement or position responsibility");
          attack = { ...attack, eligibilityLost: true }; break;
        }
        case "attack_replay_required":
          if (attack.replayRequired || attack.eligibilityLost || !same(attack.defenderSnapshot, event.defenderSnapshot) ||
              !same(event.roundStart, attack.latestReselection ?? attack.declaration) || !same(defenders, event.currentDefenders) ||
              !validReplayCause(context, point, group.eventGroupId, events, event, defenderId, attack.target.type === "player") ||
              (same(event.defenderSnapshot, event.currentDefenders) && context && after.status === "playing" &&
                !lostDirectPermission(context, before, after)))
            throw new Error("Replay delta requires defender movement or loss of direct attack permission");
          attack = { ...attack, replayRequired: true, replayCondition: referenceOf(point, group.eventGroupId, event) }; break;
        case "attack_replay_selection_opened":
          if (blocked || attack.stage !== "continuing" || !attack.replayRequired || attack.eligibilityLost || !same(attack.replayCondition, event.condition) ||
              !("source" in event.cause) || event.cause.source !== "battle" || !same(event.cause.declaration, attack.declaration) || event.cause.playerId !== attack.playerId)
            throw new Error("Replay opening delta conflicts with current attack");
          attack = { ...attack, stage: "replay_selection" }; break;
        case "attack_target_reselected": {
          if (!attacker) throw new Error("Reselection requires the original eligible attacker");
          assertFrozenTarget(context, attacker, event, before);
          assertChosenSlot(context, before, attacker, event);
          if (blocked || attack.stage !== "replay_selection" || !same(attack.replayCondition, event.condition) ||
              input.type !== "reselect_attack_target" || input.playerId !== attack.playerId || event.playerId !== attack.playerId || !same(event.defenderSnapshot, defenders) ||
              event.target.playerId !== defenderId ||
              !("inputType" in event.cause) || event.cause.inputType !== input.type || event.cause.playerId !== input.playerId ||
              (event.target.type === "player" ? input.target.type !== "player" :
                input.target.type !== "monster" || input.target.zoneIndex !== event.target.zoneIndex))
            throw new Error("Reselection delta requires its explicit player choice");
          const { replayCondition: _condition, ...rest } = attack;
          attack = { ...rest, stage: "continuing", replayRequired: false, defenderSnapshot: event.defenderSnapshot,
            latestReselection: referenceOf(point, group.eventGroupId, event),
            target: event.target.type === "player" ? event.target : { type: "monster", playerId: event.target.playerId, card: cardObjectIdOf(event.target.card) } }; break;
        }
        case "damage_entry_requested":
          if (attack.stage !== "continuing" || attack.replayRequired || attack.eligibilityLost || input.type !== "enter_damage_step" || input.playerId !== attack.playerId)
            throw new Error("Unexpected damage request");
          attack = { ...attack, stage: "damage_confirmation", request: referenceOf(point, group.eventGroupId, event) }; break;
        case "damage_entry_cancelled": {
          if (attack.stage !== "damage_confirmation" || !same(attack.request, event.request) || !events.some(e => isActivationEvent(e) && same(e.cause, event.cause)))
            throw new Error("Cancellation requires the exact request and legal activation");
          const { request: _request, ...rest } = attack;
          attack = { ...rest, stage: "continuing" }; break;
        }
        case "damage_entry_confirmed":
          if (attack.stage !== "damage_confirmation" || attack.replayRequired || attack.eligibilityLost || !same(attack.request, event.request) || input.type !== "pass" || input.playerId !== attack.target.playerId)
            throw new Error("Unexpected damage confirmation");
          break;
        case "attack_terminated":
          if (context && event.reason !== "replay_declined" &&
              (!("source" in event.cause) || event.cause.source !== "battle" || !same(event.cause.declaration, attack.declaration) ||
                event.cause.playerId !== attack.playerId || (event.reason === "battle_phase_ended"
                  ? !events.some(e => e.type === "battle_step_ended" && e.next === "end" && "source" in e.cause && e.cause.source === "effect_resolution")
                  : attack.eligibilityLost ? event.reason !== "attacker_ineligible" :
                  !(attack.stage === "continuing" && attack.replayRequired && blocked &&
                    event.reason === (defenders.length ? "all_targets_protected" : "direct_attack_blocked") &&
                    point.closedBy === "attack_response_completed"))))
            throw new Error("Termination delta conflicts with attack eligibility or replay targets");
          if (event.reason === "replay_declined" && (blocked || attack.stage !== "replay_selection" || input.type !== "decline_attack" || input.playerId !== attack.playerId))
            throw new Error("Decline delta requires its attacking player choice");
          attack = undefined; break;
      }
    }
    if (event.type === "battle_step_started" && event.step === "damage") attack = undefined;
    if (event.type === "game_finished") { terminal = true; attack = undefined; }
  }
  if (after.status === "playing" && attack !== undefined && !attack.eligibilityLost && !attack.replayRequired &&
      !same(attack.defenderSnapshot, defenderSnapshot(after, attack.target.playerId)))
    throw new Error("Changed defending monster set requires a replay condition");
  if (after.status === "playing" && (!same(attack, after.attackContext) || !same(opportunities, after.attackedMonsterIds)))
    throw new Error("Attack lifecycle and opportunity state must match responsibility events");
  if (after.status === "finished" && !terminal) throw new Error("Attack cleanup requires an actual terminal fact");
}

function isDamageFact(type: string): boolean {
  return ["damage_timing_started", "damage_timing_ended", "battle_damage_calculated", "battle_damage_calculation_skipped", "battle_destruction_determined"].includes(type);
}
