import { needsPostReplacementChoice } from "./available-actions/linked-resolution-choices.js";
import { isSameCardObject } from "../domain/card-object.js";
import { flattenTimeline } from "../domain/timeline.js";
import { isPendulumMonster, isPendulumSlot } from "./pendulum-zone.js";
import { exchangeWindow } from "./effects/exchange-window.js";
import { checkFusionPrefix } from "./effects/material-preview.js";
import { FlipChoiceRequired } from "./effects/flip-choice.js";
import { ReplacementRequired, originalResolution } from "./effects/counter-replacement.js";
import { applyResolvePendingEffectRule } from "./rules/resolve-pending-effect.js";
import { sameHistoryIdentity } from "./history-binding.js";
import { paidTargetOptions } from "./paid-activation.js";
import { enumerateActivationsAndActions } from "./available-actions/coordinator.js";
import { currentCards, monsterSlots } from "../domain/monster-zones.js";
import { xyzMaterialDefinition } from "./materials/xyz.js";
import { equippedMonster, faceUpEquipSource } from "../domain/equip.js";
import { assertActiveInfluenceReference } from "./player-influence-validation.js";
import { duelStateSchema, type DuelState } from "../domain/duel-state.js";
import { assertValidPriorityState } from "../domain/state.js";
import type { RuleContext } from "./rules/context.js";
import { assertHistorySemantics, assertKnownCardDefinitions } from "./history-validation.js";
import { assertValidLiveReferences } from "./live-reference-validation.js";

/** Check the supplied facts and return this call's detached, structurally parsed copy. */
export function assertValidDuel(context: RuleContext, duel: DuelState): DuelState {
  const parsed = duelStateSchema.parse(duel);
  if (duel.exchangePrefix) {
    const window = exchangeWindow(context, duel);
    if (!window) throw Error("Invalid exchange prefix");
    assertValidDuel(context, window.original);
    return parsed;
  }
  checkFusionPrefix(context, duel);
  if (duel.afterReplacement) {
    const { state, timeline, input } = originalResolution(duel);
    const { answers, orders } = duel.afterReplacement;
    assertValidDuel(context, { state, timeline });
    if (duel.state.status !== "playing" || duel.state.priorityPlayerId !== input.playerId ||
        !needsPostReplacementChoice({ ...context, counterReplacementAnswers: answers, flipChoices: orders ?? [] },
          state, timeline, input.resolution)) throw Error("Invalid post-replacement choice");
    return parsed;
  }
  const stage = duel.counterReplacement ?? duel.flipChoice;
  if (stage) {
    const { state, timeline, input } = originalResolution(duel);
    assertValidDuel(context, { state, timeline });
    try {
      applyResolvePendingEffectRule({ ...context, counterReplacementAnswers: stage.answers, flipChoices: stage.orders ?? [] }, state, input, timeline);
    } catch (error) {
      if (((duel.counterReplacement && error instanceof ReplacementRequired) ||
          (duel.flipChoice && error instanceof FlipChoiceRequired && duel.flipChoice.kind === error.kind)) && duel.state.status === "playing" &&
          error.playerId === duel.state.priorityPlayerId && sameHistoryIdentity(error.offer, stage.offer)) return parsed;
      throw error;
    }
    throw Error("Missing resolution decision");
  }
  if (duel.paidActivation) {
    const { before } = paidTargetOptions(context, duel, enumerateActivationsAndActions);
    assertValidDuel(context, before);
    return parsed;
  }
  const { state, timeline } = duel;
  for (const card of currentCards(state.players)) {
    const definition = context.cardsById.get(card.definitionId);
    if ((definition?.cardType === "monster" && !!definition.token) !== ("token" in card && card.token === true))
      throw Error("Token definition and field identity disagree");
  }
  if (state.ruleset.id !== context.ruleset.id || state.ruleset.version !== context.ruleset.version) throw new Error("Ruleset mismatch");
  for (const player of [state.players[0], state.players[1]]) {
    if (player.monsterZone.length !== context.ruleset.zones.monster.slots || player.spellTrapZone.length !== context.ruleset.zones.spellTrap.slots)
      throw new Error("Zone count mismatch");
    if (player.fieldZone?.pendulumZone) throw new Error("Field Zone cannot be a Pendulum Zone");
    for (const [index, card] of player.spellTrapZone.entries()) {
      if (card?.pendulumZone && (!isPendulumSlot(index) || card.presentation !== "face_up" ||
          !isPendulumMonster(context.cardsById.get(card.definitionId)) || equippedMonster(state, card)))
        throw new Error("Invalid Pendulum Zone occupant");
    }
    for (const host of monsterSlots(player)) {
      if (!host?.xyzMaterials) continue;
      const definition = context.cardsById.get(host.definitionId);
      const recipe = definition?.cardType === "monster" && definition.xyzMaterials;
      if (!recipe || host.properlySummonedBy !== "xyz_summon" || host.xyzMaterials.length > recipe.count ||
          host.xyzMaterials.some(m => {
            const material = xyzMaterialDefinition(context, m);
            if (!material) return true;
            // A temporary level belongs to the old field object, not the attached card.
            return material.level !== recipe.level && !flattenTimeline(timeline).some(e =>
              e.type === "xyz_material_attached" && isSameCardObject(e.host, host) &&
              isSameCardObject(e.material, m) && e.level === recipe.level && e.levelGain === recipe.level - material.level);
          }))
        throw new Error("Invalid Xyz host or material definition");
    }
    for (const extra of [player.extraMonster?.monster, player.extraMonster?.other]) {
      if (extra && (context.cardsById.get(extra.definitionId)?.cardType !== "monster" || extra.normalSummonProvenance))
        throw new Error("Invalid extra monster occupant");
    }
  }
  for (const player of Object.values(state.players)) for (const influence of player.currentInfluences)
    assertActiveInfluenceReference(context, timeline, player.id, influence);
  assertKnownCardDefinitions(context, state);
  for (const { source } of state.equipRelations ?? []) {
    const card = faceUpEquipSource(state.players, source);
    const definition = card && context.cardsById.get(card.definitionId);
    if (!definition || (definition.cardType === "spell" && definition.spellType !== "equip"))
      throw new Error("Invalid equipment source");
  }
  // duelStateSchema already ran gameTimelineSchema on this call, including its refinements.
  assertHistorySemantics(context, timeline, state);
  if (state.status === "playing") {
    assertValidPriorityState(state);
    assertValidLiveReferences(context, state, timeline);
  }
  return parsed;
}
