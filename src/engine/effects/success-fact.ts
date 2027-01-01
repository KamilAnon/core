import type { ResolutionAction } from "../../domain/card.js";
import { isSubstituteDestruction, type DomainEventDraft } from "../../domain/timeline.js";

/** A result belongs to the operation that produced it, even when other
 * operations emit movement facts in the same simultaneous group. */
export function isSuccessFact(action: ResolutionAction, event: DomainEventDraft) {
  if (event.type === "life_points_recovered") return action.actionType === "recover_life_points" &&
    event.newLifePoints > event.previousLifePoints;
  if (event.type === "die_rolled") return action.actionType === "roll_die";
  if (event.type === "battle_position_changed") return action.actionType === "set_battle_position" &&
    "targets" in action && event.reason === "effect" && event.from !== event.to &&
    (action.position === "toggle" || event.to === action.position);
  if (event.type === "spell_trap_negation") return action.actionType === "negate_card_effects";
  if (event.type === "monster_negation") return action.actionType === "negate_monster_effects" || action.actionType === "negate_card_effects";
  if (event.type === "monster_stat_applied") return action.actionType === "modify_monster_stat";
  if (event.type === "counters_removed") return action.actionType === "remove_source_counters";
  if (event.type === "attack_eligibility_lost") return event.reason === "attack_negated" && action.actionType === "negate_attack";
  if (event.type === "chain_activation_negated") return action.actionType === "negate_activation";
  if (event.type !== "card_moved" || event.movementCause !== "effect_resolution") return false;
  switch (action.actionType) {
    case "destroy": return event.method === "destroy" && !isSubstituteDestruction(event.cause);
    case "banish": return event.toObject.zone === "banished";
    case "place_face_up_from_deck":
    case "set_from_deck": return event.method === "move" && event.fromObject.zone === "deck" &&
      event.toObject.zone === "spell_trap_zone" &&
      event.toObject.presentation === (action.actionType === "set_from_deck" ? "face_down" : "face_up") &&
      event.fromObject.playerId === event.toObject.playerId;
    case "add_to_hand": return event.method === "move" && event.toObject.zone === "hand";
    case "discard_all_hands": return event.method === "discard" && event.randomlySelectedBy === undefined;
    case "random_hand_discard": return event.method === "discard" && event.randomlySelectedBy !== undefined &&
      "source" in event.cause && event.cause.source === "effect_resolution" &&
      event.cause.activatingPlayerId === (action.relativePlayer === "opponent" ? event.randomlySelectedBy : event.fromObject.playerId);
    case "return_to_owner_deck": return event.method === "move" &&
      (event.toObject.zone === "deck" || (action.resultIncludesExtraDeck === true && event.toObject.zone === "extra_deck"));
    case "return_to_owner_hand": return event.toObject.zone === "hand" || event.toObject.zone === "extra_deck";
    case "ritual_summon":
    case "fusion_summon_with_materials":
    case "special_summon": return event.toObject.zone === "monster_zone";
    case "send_to_grave":
      if (action.source.type === "all_face_up_monsters") return event.method === "tribute" && event.fromObject.zone === "monster_zone";
      return event.method === ("method" in action ? action.method ?? "move" : "move") && event.toObject.zone === "graveyard" &&
      (action.source.type === "selection" || action.source.type === "target" ||
        action.source.type === "effect_source" || event.fromObject.zone === "deck");
    default: return false;
  }
}
