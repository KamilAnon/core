import { counterCount } from "../../domain/card-counters.js";
import type { MonsterInstance } from "../../domain/state.js";
import type { DomainEventDraft, EventCause } from "../../domain/timeline.js";
import { currentLevel, leveledMonster } from "../materials/level.js";
import type { RuleContext } from "../rules/context.js";
import { cardEventReference } from "../timeline.js";

export function applyCounterLevel(context: RuleContext, monster: MonsterInstance, counterType: string,
  assignment: { minimumLevel: number; level: number }, cause: EventCause, events: DomainEventDraft[]) {
  const definition = leveledMonster(context, monster);
  if (!definition) return monster;
  const level = currentLevel(monster, definition.level);
  const delta = assignment.level - level;
  if (!delta || level < assignment.minimumLevel) return monster;

  // Keep the change in the ordinary level total so subsequent gains still apply.
  // Earlier temporary gains are masked until the assignment or the turn ends.
  const { levelGain = 0, turnLevelGain, counterLevelChanges = [], ...rest } = monster;
  events.push({ type: "monster_level_changed", cause, card: cardEventReference(monster), delta });
  return { ...rest, ...(levelGain + delta && { levelGain: levelGain + delta }),
    counterLevelChanges: [...counterLevelChanges, { counterType, delta, ...(turnLevelGain && { turnLevelGain }) }] };
}

export function releaseCounterLevels(monster: MonsterInstance, cause: EventCause, events: DomainEventDraft[]): MonsterInstance {
  if (!monster.counterLevelChanges) return monster;
  const { counterLevelChanges, levelGain = 0, turnLevelGain = 0, ...rest } = monster;
  let delta = 0, temporary = turnLevelGain;
  const retained = counterLevelChanges.filter(change => {
    if (counterCount(monster, change.counterType)) return true;
    delta -= change.delta;
    temporary += change.turnLevelGain ?? 0;
    return false;
  });
  if (retained.length === counterLevelChanges.length) return monster;
  if (delta) events.push({ type: "monster_level_changed", cause, card: cardEventReference(monster), delta });
  return { ...rest, ...(levelGain + delta && { levelGain: levelGain + delta }),
    ...(temporary && { turnLevelGain: temporary }), ...(retained.length && { counterLevelChanges: retained }) };
}
