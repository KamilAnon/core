import { cardObjectIdOf } from "../../domain/card-object.js";
import type { ResolutionEffectAction } from "../../domain/input.js";
import { monsterAt } from "../../domain/monster-zones.js";
import { getOpponentPlayerId, type PlayerId, type PlayingGameState } from "../../domain/state.js";
import { stageXyzProcedure } from "../rules/xyz-summon.js";
import { GameRuleError } from "../errors.js";
import { fieldTargets } from "../materials/field.js";
import { xyzSolutions } from "../materials/xyz.js";
import type { RuleContext } from "../rules/context.js";
import { placeExtraMonster } from "../rules/extra-procedure.js";
import { getSpecialSummonSourceEligibility } from "./special-summon.js";

export function fixedXyz(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  zones: number[], selectionID: number, answers: readonly ResolutionEffectAction[], preview: boolean) {
  const player = state.players[playerId];
  // Capture the new field occurrences, in the order required for attachment.
  const materials = zones.sort((a, b) => a - b).map(zone => cardObjectIdOf(monsterAt(player, zone)!));
  const options: ResolutionEffectAction[][] = [];
  const [card, zone, position] = answers;
  for (const target of fieldTargets(player)) {
    const [solution] = xyzSolutions(context, player, state.players[getOpponentPlayerId(playerId)],
      t => getSpecialSummonSourceEligibility(context, state, playerId, t, "xyz_summon").allowed,
      { target: cardObjectIdOf(target.card), materials }, state);
    if (!solution) continue;
    for (const landing of solution.landings) {
      if (preview && !answers.length) {
        options.push([{ type: "choose_cards", selectionID, cardInstanceIds: [target.card.instanceId] },
          { type: "choose_zone", zone: "monster_zone", zoneIndex: landing.zoneIndex },
          { type: "choose_position", position: landing.position }]);
        continue;
      }
      if (card?.type !== "choose_cards" || card.selectionID !== selectionID || card.zoneVersions ||
          card.cardInstanceIds.length !== 1 || card.cardInstanceIds[0] !== target.card.instanceId ||
          zone?.type !== "choose_zone" || zone.zone !== "monster_zone" || zone.zoneIndex !== landing.zoneIndex ||
          position?.type !== "choose_position" || position.position !== landing.position) continue;
      const { settled, groups, attempt } = stageXyzProcedure(state, solution, landing);
      const summoned = placeExtraMonster(context, settled, attempt);
      return { status: "done" as const, value: summoned.value, eventGroups: [...groups, ...summoned.eventGroups] };
    }
  }
  if (options.length) return { status: "choice" as const, options };
  throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected an Xyz monster and landing for the summoned pair");
}
