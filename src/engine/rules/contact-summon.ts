import { cardObjectIdOf } from "../../domain/card-object.js";
import { contactSummonInputSchema, type ContactSummonInput } from "../../domain/input.js";
import { getOpponentPlayerId, type PlayingGameState } from "../../domain/state.js";
import type { GameTimeline } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import { getSpecialSummonSourceEligibility } from "../effects/special-summon.js";
import { settleEquipment } from "../equip.js";
import { GameRuleError } from "../errors.js";
import { fieldTargets } from "../materials/field.js";
import { extraDeckSummonIndices } from "../../domain/monster-zones.js";
import { enumerate, pickedMembers, validateExact } from "../materials/matching.js";
import { fieldFusionPaymentQuery, fusionMoveOrder } from "../materials/fusion.js";
import { createEventGroup, createRuleTimingBuilder } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { resolveExtraProcedure } from "./extra-procedure.js";
import { canStartFieldSummon, fieldPaymentRedirect } from "./field-summon.js";

function* solutions(context: RuleContext, state: PlayingGameState, exact?: ContactSummonInput) {
  if (!canStartFieldSummon(state, exact?.playerId)) return;
  const player = state.players[state.activePlayerId];
  const opponent = state.players[getOpponentPlayerId(player.id)];
  let redirected: ReturnType<typeof fieldPaymentRedirect> | undefined;
  for (const target of fieldTargets(player, exact)) {
    const definition = context.cardsById.get(target.card.definitionId);
    if (definition?.cardType !== "monster" || !definition.fusionMaterials ||
        definition.extraDeckSpecialSummonRestriction !== "send_field_fusion_materials" ||
        !getSpecialSummonSourceEligibility(context, state, player.id, target, "special_summon",
          { contactProcedure: true }).allowed) continue;
    const query = fieldFusionPaymentQuery({ cardsById: context.cardsById, state }, definition.fusionMaterials, player, opponent, exact?.materials);
    const picked = exact && pickedMembers(query);
    if (exact && (!picked || !validateExact(query))) continue;
    for (const members of picked ? [picked] : enumerate(query)) {
      redirected ??= fieldPaymentRedirect(context, state);
      if (redirected(members)) continue;
      const materials = [...members].sort(fusionMoveOrder);
      const zones = extraDeckSummonIndices(player, opponent, "face_down", materials.map(m => m.id));
      for (const zoneIndex of zones) for (const position of ["attack", "face_up_defense"] as const) {
        if (exact && (zoneIndex !== exact.zoneIndex || position !== exact.position)) continue;
        yield { target, materials, landing: { zoneIndex, position } };
      }
    }
  }
}

export function* contactSummons(context: RuleContext, state: PlayingGameState): Generator<ContactSummonInput> {
  for (const { target, materials, landing } of solutions(context, state))
    yield { type: "contact_summon", playerId: state.activePlayerId, target: cardObjectIdOf(target.card),
      materials: materials.map(m => m.id), ...landing };
}

export function applyContactSummonRule(context: RuleContext, state: PlayingGameState,
  input: ContactSummonInput, timeline: GameTimeline) {
  const parsed = contactSummonInputSchema.safeParse(input);
  const solution = parsed.success && solutions(context, state, parsed.data).next().value;
  if (!solution) throw new GameRuleError("SPECIAL_SUMMON_PROCEDURE_NOT_AVAILABLE", "Invalid field material payment");
  const { target, materials, landing } = solution;
  const cause = { inputType: input.type, playerId: input.playerId, turnNumber: state.turnNumber,
    target: cardObjectIdOf(target.card), materials: materials.map(m => m.id) };
  let players = state.players;
  const moves = materials.map(m => {
    const owner = m.card.ownerId;
    const moved = moveCardObject(players, { objectId: m.id, playerId: m.playerId, zone: m.zone, zoneIndex: m.zoneIndex },
      { playerId: owner, zone: "graveyard", zoneIndex: players[owner].graveyard.length });
    players = moved.players;
    return cardMovedEvent({ movement: moved.movement, cause, method: "move", movementCause: "summon_procedure",
      fromPresentation: "position" in m && m.position === "face_down_defense" ? "face_down" : "face_up" });
  });
  const groups = [createEventGroup(moves)];
  const paid = settleEquipment({ ...state, players }, groups);
  const builder = createRuleTimingBuilder();
  for (const group of groups) builder.appendEventGroup(group);
  builder.closeTimingPoint("action_completed");
  return resolveExtraProcedure(context, paid, timeline, builder.takeClosedTimingPoints(),
    { method: input.type, card: target.card, extraDeckIndex: target.zoneIndex,
      materialPoint: timeline.timingPoints.length, materials: cause.materials, ...landing });
}
