import type { ResolutionAction } from "../../domain/card.js";
import type { CardObjectId } from "../../domain/card-object.js";
import type { ResolutionEffectAction } from "../../domain/input.js";
import { emptyMainMonsterIndices, locateMonsterObject, monsterSlots } from "../../domain/monster-zones.js";
import { getOpponentPlayerId, type PlayerId, type PlayingGameState } from "../../domain/state.js";
import { GameRuleError } from "../errors.js";
import { currentMonsterName, hasContinuousInfluence } from "../rules/continuous-influence.js";
import type { RuleContext } from "../rules/context.js";
import { summonPositions, getSpecialSummonEligibility } from "./special-summon.js";
import type { SpecialSummonParameters } from "./special-summon-input.js";

export function summonableNamesakes(context: RuleContext, state: PlayingGameState, playerId: PlayerId, name: number) {
  const player = state.players[playerId];
  const excludeGraveyard = [playerId, getOpponentPlayerId(playerId)].some(controller =>
    hasContinuousInfluence(context, state, controller, op => op.type === "exclude_graveyard_from_namesake_summons"));
  const zones = excludeGraveyard ? ["hand", "deck"] as const : ["hand", "deck", "graveyard"] as const;
  return zones.flatMap(zone =>
    player[zone].flatMap((card, zoneIndex) => {
      if (card.definitionId !== name) return [];
      const target = { card, zoneIndex, playerId, zone };
      return getSpecialSummonEligibility(context, state, playerId, target, "special_summon").allowed ? [target] : [];
    }));
}

function invalid(): never {
  throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected a namesake and a legal placement");
}

// Lock choices against the same field. Only once both players have chosen do
// the cards move, so a new monster cannot change the other side's candidates.
export function namesakePlacements(context: RuleContext, state: PlayingGameState, actor: PlayerId,
  groups: Extract<ResolutionAction, { actionType: "summon_namesakes" }>["groups"], summoned: CardObjectId | undefined,
  answers: readonly ResolutionEffectAction[], preview: boolean) {
  const placements: SpecialSummonParameters[] = [];
  let consumed = 0;
  for (const [index, group] of groups.entries()) {
    const chooser = group.relativePlayer === "self" ? actor : getOpponentPlayerId(actor);
    const player = state.players[chooser];
    const choice = (options: ResolutionEffectAction[][]) => ({ status: "choice" as const, chooser, state, options });
    const select = (id: number, ids: readonly string[]) => {
      const input = answers[consumed++];
      if (!input && preview) return;
      if (input?.type !== "choose_cards" || input.selectionID !== id || input.zoneVersions ||
          input.cardInstanceIds.length !== 1 || !ids.includes(input.cardInstanceIds[0]!)) invalid();
      return input.cardInstanceIds[0]!;
    };
    const offer = (selectionID: number, ids: readonly string[]) => choice(ids.map(id =>
      [{ type: "choose_cards", selectionID, cardInstanceIds: [id] }]));
    // One identifier for choosing a reference, another for its copies.
    const referenceId = index * 2, copyId = referenceId + 1;
    let reference;
    if (group.reference === "triggering_summon") {
      const live = summoned && locateMonsterObject(state.players, summoned);
      if (!live || live.playerId !== chooser || live.monster.position === "face_down_defense") continue;
      reference = live.monster;
    } else {
      const monsters = monsterSlots(player).flatMap(m => m && m.position !== "face_down_defense" ? [m] : []);
      if (!monsters.length) continue;
      const ids = monsters.map(m => m.instanceId);
      const selected = select(referenceId, ids);
      if (!selected) return offer(referenceId, ids);
      reference = monsters.find(m => m.instanceId === selected)!;
    }
    const slots = new Set(emptyMainMonsterIndices(player));
    const options = group.position === "face_up" ? ["attack", "face_up_defense"] as const : [group.position];
    const candidates = summonableNamesakes(context, state, chooser, currentMonsterName(context, state, chooser, reference))
      .filter(target => summonPositions(context, target, options).length);
    while (slots.size && candidates.length) {
      const ids = candidates.map(c => c.card.instanceId);
      const selected = select(copyId, ids);
      if (!selected) return offer(copyId, ids);
      const target = candidates.splice(ids.indexOf(selected), 1)[0]!;
      const positions = summonPositions(context, target, options);
      const zone = answers[consumed++], position = answers[consumed++];
      if (!zone && preview) return choice([...slots].flatMap(zoneIndex => positions.map((position): ResolutionEffectAction[] => [
        { type: "choose_zone", zone: "monster_zone", zoneIndex }, { type: "choose_position", position },
      ])));
      if (zone?.type !== "choose_zone" || zone.zone !== "monster_zone" || !slots.delete(zone.zoneIndex) ||
          position?.type !== "choose_position" || !positions.includes(position.position)) invalid();
      placements.push({ target, receivingPlayerId: chooser, zoneIndex: zone.zoneIndex, position: position.position });
    }
  }
  return { status: "done" as const, placements, consumed };
}
