import type { SpecialSummonAction } from "../../domain/card.js";
import type { CardInState } from "../../domain/card-filter.js";
import { emptyMainMonsterIndices } from "../../domain/monster-zones.js";
import type { EffectResolutionResult } from "../../domain/effect-resolution-result.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { TimingPointDraft } from "../../domain/timeline.js";
import type { RuleContext } from "../rules/context.js";
import { findSynchroMaterials } from "../synchro-material-count.js";
import { getSpecialSummonSourceEligibility } from "./special-summon.js";

// Resolve against the field object *before* it was sent and the graveyard
// *after* the send. An incomplete group never produces a choice.
export function revivableSynchroMaterials(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  action: SpecialSummonAction, result: EffectResolutionResult | undefined, history: readonly TimingPointDraft[] = []) {
  if (!result?.succeeded || !result.sentFrom) return;
  const materials = findSynchroMaterials(result.sentFrom, history);
  const player = state.players[playerId];
  if (!materials?.length || materials.length > emptyMainMonsterIndices(player).length) return;
  const group: CardInState[] = [];
  for (const { card: used } of materials) {
    const zoneIndex = player.graveyard.findIndex(card => card.instanceId === used.instanceId &&
      card.zoneVersion === used.zoneVersion + 1);
    const card = player.graveyard[zoneIndex];
    if (!card) return;
    const definition = context.cardsById.get(card.definitionId);
    if (definition?.cardType !== "monster" || !definition.monsterTraits.includes("synchro") ||
        definition.uniqueFaceUpName && group.some(member => member.card.definitionId === card.definitionId)) return;
    const target = { card, zone: "graveyard" as const, playerId, zoneIndex };
    if (!getSpecialSummonSourceEligibility(context, state, playerId, target, "special_summon", action).allowed) return;
    group.push(target);
  }
  return group;
}
