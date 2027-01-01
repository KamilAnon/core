import { isLinkMonster } from "../../domain/monster-properties.js";
import { resolutionActionsOf, type ResolutionAction } from "../../domain/card.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import type { MonsterInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import { matchesFaceUpMonsterFilter } from "../card-filter.js";
import type { RuleContext } from "../rules/context.js";

export type MassPositionAction = Extract<ResolutionAction, { actionType: "set_battle_position"; scope: string }>;

export function canChangeMassPosition(
  context: Pick<RuleContext, "cardsById">, perspectivePlayerId: PlayerId, action: MassPositionAction,
  candidate: { card: MonsterInstance; playerId: PlayerId; zoneIndex: number },
  state?: PlayingGameState,
): boolean {
  const { card, playerId } = candidate;
  if (action.scope === "all_face_down_monsters")
    return card.position === "face_down_defense" && !isLinkMonster(context.cardsById.get(card.definitionId));
  if (card.position === "face_down_defense" || card.position === action.position) return false;
  const own = perspectivePlayerId === playerId;
  if (action.scope === "self_face_up_monsters" && !own) return false;
  if ((action.scope === "opponent_face_up_monsters" || action.scope === "opponent_face_up_defense_monsters") && own) return false;
  // The two narrower scopes also constrain the original position, independent of the destination.
  if (action.scope === "opponent_face_up_defense_monsters" && card.position !== "face_up_defense") return false;
  if (action.scope === "all_face_up_attack_monsters" && card.position !== "attack") return false;
  const definition = context.cardsById.get(card.definitionId);
  return definition?.cardType === "monster" && !isLinkMonster(definition) &&
    (!action.filter || matchesFaceUpMonsterFilter(context, perspectivePlayerId, action.filter, candidate, state));
}

export function massPositionCandidates(
  context: Pick<RuleContext, "cardsById">,
  state: PlayingGameState,
  perspectivePlayerId: PlayerId,
  action: MassPositionAction,
) {
  return ([0, 1] as const).flatMap(playerId =>
    monsterSlots(state.players[playerId]).flatMap((card, zoneIndex) => {
      if (!card) return [];
      const candidate = { card, playerId, zoneIndex, zone: "monster_zone" as const };
      return canChangeMassPosition(context, perspectivePlayerId, action, candidate, state) ? [candidate] : [];
    }));
}

/** Mandatory triggers still activate. A dependent action is only evaluated once its result is known. */
export function massPositionFailure(
  context: Pick<RuleContext, "cardsById">, state: PlayingGameState, playerId: PlayerId,
  effect: Parameters<typeof resolutionActionsOf>[0],
): string | undefined {
  if ("optional" in effect && effect.optional === false) return undefined;
  for (const action of resolutionActionsOf(effect)) {
    if (action.actionType !== "set_battle_position" || !("scope" in action) || action.requires ||
        massPositionCandidates(context, state, playerId, action).length) continue;
    if (action.scope === "all_face_down_monsters") {
      if (action.allowEmpty) continue;
      return "No face-down monster can change position";
    }
    if (action.scope === "opponent_face_up_monsters" && action.position === "toggle" && !action.filter)
      return "No opposing face-up monster can change position";
    if (action.scope === "all_face_up_attack_monsters" && action.position === "face_up_defense" && !action.filter)
      return "No attacking monster can change to defense";
    return "No matching face-up monster can change position";
  }
}
