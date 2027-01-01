import type { MonsterCardDefinition } from "../domain/card.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../domain/card-object.js";
import { monsterZoneDefinition, type PrintedMonsterStat } from "../domain/monster-properties.js";
import { liveMonsterStatInputs, currentMonsterAtk, currentMonsterStat, hasMonsterStat } from "../domain/monster-stat.js";
import { monsterSlots } from "../domain/monster-zones.js";
import type { GameState, MonsterInstance, PlayerId } from "../domain/state.js";
import type { TimingPoint, TimingPointDraft } from "../domain/timeline.js";
import type { RuleContext } from "./rules/context.js";

export interface ReplayMonsterStats extends CardObjectId {
  readonly printedAtk: PrintedMonsterStat;
  readonly printedDef?: PrintedMonsterStat;
  readonly currentAtk: number;
  readonly currentDef?: number;
}

export interface ReplayMonsterDelta {
  readonly timingPointId: number;
  readonly removed: readonly CardObjectId[];
  readonly updated: readonly ReplayMonsterStats[];
}

export interface ReplayMonsterBaseline {
  readonly throughTimingPointId: number | null;
  readonly monsters: readonly ReplayMonsterStats[];
}

type Cards = RuleContext["cardsById"];

export function visibleMonsterStats(cards: Cards, state: GameState, playerId: PlayerId, monster: MonsterInstance): {
  definition: MonsterCardDefinition;
  current: Pick<ReplayMonsterStats, "currentAtk" | "currentDef">;
} {
  const definition = monsterZoneDefinition(cards.get(monster.definitionId));
  if (definition?.cardType !== "monster") throw new Error("Missing monster definition for player view");
  const equipment = liveMonsterStatInputs(cards, monster, state.players, playerId,
    state.status === "playing" ? state.battleContinuation : undefined);
  const current = {
    currentAtk: currentMonsterAtk(definition, monster.statModifiers, equipment),
    ...(hasMonsterStat(definition, "def") && { currentDef: currentMonsterStat(definition, "def", monster.statModifiers, equipment) }),
  };
  return { definition, current };
}

export function replayMonsters(cards: Cards, state: GameState): ReplayMonsterStats[] {
  const result: ReplayMonsterStats[] = [];
  for (const playerId of [0, 1] as const) for (const monster of monsterSlots(state.players[playerId])) {
    if (!monster || monster.position === "face_down_defense") continue;
    const { definition, current } = visibleMonsterStats(cards, state, playerId, monster);
    result.push({ ...cardObjectIdOf(monster), printedAtk: definition.atk,
      ...(definition.def !== undefined && { printedDef: definition.def }), ...current });
  }
  return result;
}

// Only the draft carries this private marker. Spreading a draft to append timing
// events preserves it. Committing strips it and binds the actual point identity,
// so a speculative commit with the same id cannot overwrite a real observation.
const boundary = Symbol("replayBoundary");
type Boundary = { readonly states: WeakMap<object, GameState>; readonly state: GameState };
type Draft = TimingPointDraft & { [boundary]?: Boundary };

export function rememberBoundary(context: RuleContext, draft: Draft | undefined, state: GameState) {
  if (context.replay && draft) draft[boundary] = { states: context.replay, state };
}

export function bindBoundary(draft: Draft, point: TimingPoint) {
  const observed = draft[boundary];
  if (observed) observed.states.set(point, observed.state);
}

export function replayDeltas(cards: Cards, before: GameState, states: readonly GameState[], points: readonly TimingPoint[]) {
  let previous = replayMonsters(cards, before);
  return points.map(({ timingPointId }, i): ReplayMonsterDelta => {
    const current = replayMonsters(cards, states[i]!);
    const removed = previous.filter(old => !current.some(card => isSameCardObject(card, old))).map(cardObjectIdOf);
    const updated = current.filter(card => {
      const old = previous.find(other => isSameCardObject(card, other));
      return !old || old.currentAtk !== card.currentAtk || old.currentDef !== card.currentDef;
    });
    previous = current;
    return { timingPointId, removed, updated };
  });
}
