import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import { linkSummonInputSchema, type LinkSummonInput } from "../../domain/input.js";
import { monsterZoneDefinition } from "../../domain/monster-properties.js";
import { linkedExtraDeckIndices, monsterSlots } from "../../domain/monster-zones.js";
import type { PlayingGameState } from "../../domain/state.js";
import { chooseCountRangeCombinations } from "../available-actions/combinations.js";
import type { GameTimeline } from "../../domain/timeline.js";
import { getSpecialSummonSourceEligibility } from "../effects/special-summon.js";
import { settleEquipment } from "../equip.js";
import { GameRuleError } from "../errors.js";
import { routeCardsToOwnersGraveyards } from "../graveyard.js";
import { fieldTargets } from "../materials/field.js";
import { currentLevel, hasLevel } from "../materials/level.js";
import { createRuleTimingBuilder } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { currentMonsterAttributes, currentMonsterName, faceUpMonsterRace, fieldMonsterIdentity } from "./continuous-influence.js";
import { canStartFieldSummon, fieldPaymentRedirect } from "./field-summon.js";
import { resolveExtraProcedure } from "./extra-procedure.js";

// Each selected entity contributes one, with an optional indivisible bonus for a Link monster.
function reachesRating(group: readonly { rating: number }[], target: number) {
  const totals = new Set([group.length]);
  for (const { rating } of group) {
    if (rating <= 1) continue;
    for (const total of [...totals]) totals.add(total + rating - 1);
  }
  return totals.has(target);
}

function* solutions(context: RuleContext, state: PlayingGameState, exact?: LinkSummonInput) {
  if (!canStartFieldSummon(state, exact?.playerId)) return;
  const player = state.players[state.activePlayerId];
  for (const target of fieldTargets(player, exact)) {
    const definition = context.cardsById.get(target.card.definitionId);
    if (definition?.cardType !== "monster" || !definition.linkMaterials || !definition.linkArrows ||
        !getSpecialSummonSourceEligibility(context, state, player.id, target, "link_summon").allowed) continue;
    const { count, trait, fieldId, race, distinctNames, distinctRaces, sameAttribute, sameLevel,
      mainPhase, normalSummoned, specialSummonedFrom } = definition.linkMaterials;
    if (mainPhase && state.phase !== mainPhase) continue;
    const rating = definition.linkArrows.length;
    const pool = monsterSlots(player).flatMap((card, index) => {
      if (!card || card.position === "face_down_defense" ||
          exact && !exact.materials.some(id => isSameCardObject(id, card))) return [];
      if (specialSummonedFrom && card.specialSummonedFrom !== specialSummonedFrom) return [];
      if (normalSummoned && !card.normalSummonProvenance) return [];
      const material = monsterZoneDefinition(context.cardsById.get(card.definitionId));
      if (material?.cardType !== "monster") return [];
      if (trait === "normal" || trait === "effect") {
        if (!fieldMonsterIdentity(context, state, player.id, card, material)[trait]) return [];
      } else if (trait && !material.monsterTraits.includes(trait)) return [];
      if (fieldId && !material.cardFields?.includes(fieldId)) return [];
      if (material.cannotBeLinkMaterialOnLinkSummonTurn && card.linkSummonTurnNumber === state.turnNumber) return [];
      const currentRace = race || distinctRaces ? faceUpMonsterRace(context, state, material, card) : undefined;
      if (race && currentRace !== race) return [];
      const level = sameLevel && hasLevel(material) ? currentLevel(card, material.level) : undefined;
      if (sameLevel && level === undefined) return [];
      return [{ card, index, level, race: currentRace, rating: material.linkArrows?.length ?? 1,
        attributes: sameAttribute ? currentMonsterAttributes(context, state, player.id, card, material) : [],
        name: distinctNames && currentMonsterName(context, state, player.id, card) }];
    });
    if (exact && pool.length !== exact.materials.length) continue;
    const minimum = typeof count === "number" ? count : count.min;
    const maximum = typeof count === "number" ? count : rating;
    for (const group of chooseCountRangeCombinations(pool, minimum, maximum)) {
      if (exact && group.length !== pool.length) continue;
      if (sameLevel && group.some(m => m.level !== group[0]!.level)) continue;
      if (sameAttribute && !group[0]!.attributes.some(attr => group.every(m => m.attributes.includes(attr)))) continue;
      if (distinctRaces && new Set(group.map(m => m.race)).size !== group.length) continue;
      if (distinctNames && new Set(group.map(m => m.name)).size !== group.length) continue;
      if (!reachesRating(group, rating)) continue;
      const preview = { card: target.card, released: group.map(m => m.card) };
      for (const zoneIndex of linkedExtraDeckIndices(state.players, player.id, context.cardsById, preview)) {
        if (exact && exact.zoneIndex !== zoneIndex) continue;
        const input: LinkSummonInput = { type: "link_summon", playerId: player.id, target: cardObjectIdOf(target.card),
          materials: group.map(m => cardObjectIdOf(m.card)), zoneIndex, position: "attack" };
        yield { input, target, group };
      }
    }
  }
}

export function* linkSummons(context: RuleContext, state: PlayingGameState) {
  for (const { input } of solutions(context, state)) yield input;
}

export function applyLinkSummonRule(context: RuleContext, state: PlayingGameState, input: LinkSummonInput, timeline: GameTimeline) {
  const parsed = linkSummonInputSchema.safeParse(input);
  const solution = parsed.success && solutions(context, state, parsed.data).next().value;
  if (!solution) throw new GameRuleError("SPECIAL_SUMMON_PROCEDURE_NOT_AVAILABLE", "Invalid Link Summon");
  const { target, group } = solution;
  const { type: inputType, playerId, materials, zoneIndex, position } = solution.input;
  const cause = { inputType, playerId, materials, target: solution.input.target, turnNumber: state.turnNumber };
  const banishMaterial = fieldPaymentRedirect(context, state)(materials.map(id => ({ id })));
  const payment = routeCardsToOwnersGraveyards(state.players, group.map(({ card, index }) => ({
    card, banishMaterial, previousControllerId: playerId, previousZone: "monster_zone" as const, previousZoneIndex: index,
  })), cause, { method: "move", cause: "summon_procedure" }, context);
  const groups = [...payment.eventGroups];
  const paid = settleEquipment({ ...state, players: payment.value }, groups);
  const builder = createRuleTimingBuilder();
  for (const group of groups) builder.appendEventGroup(group);
  builder.closeTimingPoint("action_completed");
  return resolveExtraProcedure(context, paid, timeline, builder.takeClosedTimingPoints(),
    { method: inputType, card: target.card, extraDeckIndex: target.zoneIndex, zoneIndex, position,
      materialPoint: timeline.timingPoints.length, materials });
}
