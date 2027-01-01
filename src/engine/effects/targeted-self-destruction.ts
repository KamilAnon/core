import { type CardObjectId, cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import type { PendingEffectResolution } from "../../domain/pending-effect.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { EventGroupDraft, GameTimeline } from "../../domain/timeline.js";
import { originalMonsterTarget } from "../history-binding.js";
import { settleEquipment } from "../equip.js";
import { locateFieldSource } from "../responded-source.js";
import type { RuleContext } from "../rules/context.js";
import { activeMonsterSources } from "../rules/continuous-influence.js";
import type { DraftGroupResult } from "../timeline.js";
import { counterReplacementResolver } from "./counter-replacement.js";
import { destroyCardsWithEvents } from "./destroy.js";
import { replaceWithGuard } from "./remove-all-counters.js";

export function destroyTargetedMonsters(context: RuleContext, state: PlayingGameState,
  original: PendingEffectResolution, timeline: GameTimeline | undefined, replace: ReturnType<typeof counterReplacementResolver>): DraftGroupResult {
  const targets = original.targetsById.flatMap(group => group.targets.filter(t => t.zone === "monster_zone"));
  return applySelfDestruction(context, state, targets.map(t => t.card), replace, { timeline, original });
}

export function destroyDeferredTargets(context: RuleContext, state: PlayingGameState, targets: CardObjectId[]) {
  return applySelfDestruction(context, state, targets, counterReplacementResolver(context));
}

function applySelfDestruction(context: RuleContext, state: PlayingGameState, targets: CardObjectId[],
  replace: ReturnType<typeof counterReplacementResolver>,
  link?: { timeline: GameTimeline | undefined; original: PendingEffectResolution }): DraftGroupResult {
  const eventGroups: EventGroupDraft[] = [];
  let value = state;
  if (!targets.length) return { value, eventGroups };
  for (const playerId of [0, 1] as const) {
    for (const { source, definition } of activeMonsterSources(context, state, playerId)) {
      if (!targets.some(t => isSameCardObject(t, source))) continue;
      const effect = definition.effects?.find(e => "influence" in e && e.influence.type === "destroy_self_after_targeted_link");
      if (!effect) continue;
      if (link) {
        // A monster flipped by this link may have been face down when selected.
        const selected = link.timeline && originalMonsterTarget(link.timeline, link.original.activationEvent, source);
        if (!selected) throw new Error("Missing original monster designation");
        if (selected.location.presentation === "face_down") continue;
        const damage = value.battleContinuation;
        if (damage?.calculation.status === "not_calculated" && (isSameCardObject(source, damage.attacker) ||
            damage.target.type === "monster" && isSameCardObject(source, damage.target.card))) {
          const pending = damage.deferredTargetDestruction ?? [];
          if (!pending.some(id => isSameCardObject(id, source)))
            value = { ...value, battleContinuation: { ...damage, deferredTargetDestruction: [...pending, cardObjectIdOf(source)] } };
          continue;
        }
      }
      const host = locateFieldSource(value, source);
      if (!host) continue;
      const cause = { source: "rule", rule: "targeted_self_destruction", playerId,
        host: cardObjectIdOf(source), effectId: effect.effectId } as const;
      const replacement = replaceWithGuard(value, host.card, cause) ?? replace(state, value, host, cause);
      if (replacement) {
        value = replacement.value;
        eventGroups.push(...replacement.eventGroups);
        continue;
      }
      const destroyed = destroyCardsWithEvents(value.players, [host], cause, context);
      value = { ...value, players: destroyed.value };
      eventGroups.push(...destroyed.eventGroups);
    }
  }
  if (eventGroups.length) value = settleEquipment(value, eventGroups, context, state);
  return { value, eventGroups };
}
