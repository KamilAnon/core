import type { MonsterRace } from "../../domain/card.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import type { PlayingGameState, PlayerId } from "../../domain/state.js";
import { hasContinuousInfluence } from "./continuous-influence.js";
import type { RuleContext } from "./context.js";

type Cards = Pick<RuleContext, "cardsById">;

function hasGlobalRaceInfluence(
  context: Cards, state: PlayingGameState, race: MonsterRace,
  type: "prevent_battle_damage_by_race" | "double_defense_battle_damage_by_race",
): boolean {
  return ([0, 1] as const).some(id => hasContinuousInfluence(context, state, id, op =>
    op.type === type && op.race === race));
}

export function racePreventsBattleDamage(context: Cards, state: PlayingGameState, race: MonsterRace): boolean {
  return hasGlobalRaceInfluence(context, state, race, "prevent_battle_damage_by_race");
}

export function raceDoublesDefenseDamage(context: Cards, state: PlayingGameState, race: MonsterRace): boolean {
  return hasGlobalRaceInfluence(context, state, race, "double_defense_battle_damage_by_race");
}

export function controllerPreventsBattleDamage(context: Cards, state: PlayingGameState, playerId: PlayerId): boolean {
  return monsterSlots(state.players[playerId]).some(card => card !== null) &&
    hasContinuousInfluence(context, state, playerId, op => op.type === "prevent_battle_damage_while_controlling_monster");
}

export function controllerGrantsPiercing(
  context: Cards, state: PlayingGameState, playerId: PlayerId, race: MonsterRace,
): boolean {
  return hasContinuousInfluence(context, state, playerId, op => op.type === "grant_piercing_by_race" && op.race === race);
}
