import type { CardFilterTemplate, CardZone, RelativePlayer } from "../domain/card-filter.js";
import { fusionMaterialZones, type ActivationAction, type ResolutionAction, type ResolutionSegment } from "../domain/card.js";
import type { EffectMatcher } from "../domain/effect-matcher.js";
import type { EffectCardSource } from "../domain/effect-ir-primitives.js";

const zones: readonly CardZone[] = ["deck", "extra_deck", "monster_zone", "spell_trap_zone", "field_zone", "hand", "graveyard", "banished"];
const fieldZones: readonly CardZone[] = ["monster_zone", "spell_trap_zone", "field_zone"];

/** Existential location query; identity/numeric conditions do not inspect available cards. */
export function filterAllowsZone(filter: CardFilterTemplate, zone: CardZone): boolean {
  return (["self", "opponent"] as const).some((relativePlayer: RelativePlayer) =>
    (["face_up", "face_down"] as const).some((presentation) => filter.anyOf.some((clause) =>
      clause.allOf.every((condition) => {
        let matches: boolean;
        switch (condition.type) {
          case "location": matches = condition.zone === zone && condition.relativePlayer === relativePlayer; break;
          case "set_card": matches = fieldZones.includes(zone) && presentation === "face_down"; break;
          case "counter_count": return fieldZones.includes(zone) && presentation === "face_up";
          case "pendulum_zone_card": return condition.negated || (zone === "spell_trap_zone" && presentation === "face_up");
          case "face_up_card": matches = fieldZones.includes(zone) && presentation === "face_up"; break;
          case "banished_presentation": matches = zone === "banished" && condition.presentation === presentation; break;
          case "extra_deck_presentation": matches = zone === "extra_deck" && condition.presentation === presentation; break;
          default: return true;
        }
        return condition.negated ? !matches : matches;
      }))));
}

type MovementAction = Extract<ResolutionAction, { readonly source: EffectCardSource; readonly destination: unknown }>;
export interface ResolutionMovementSource {
  readonly action: MovementAction |
    { actionType: "draw"; destination: { type: "player_zone"; zone: "hand" } } |
    { actionType: "return_to_owner_deck"; destination: { type: "owner_zone"; zone: "deck" } } |
    { actionType: "banish"; destination: { type: "owner_zone"; zone: "banished" } } |
    { actionType: "send_to_grave"; destination: { type: "owner_zone"; zone: "graveyard" } } |
    { actionType: "special_summon"; destination: { type: "player_zone"; zone: "monster_zone" } };
  readonly segmentIndex: number;
  readonly actionIndex: number;
  readonly sourceZones: readonly CardZone[];
}

/** Per-query, ordered source bindings over validated IR, without simulating any movement. */
export function* resolutionMovementSources(
  effect: { readonly activation: readonly ActivationAction[]; readonly resolution: readonly ResolutionSegment[]; readonly activationEligibility?: { readonly type: string; readonly matchers?: readonly EffectMatcher[] } | undefined },
  sourceZone: CardZone,
): Generator<ResolutionMovementSource> {
  const targets = new Map(effect.activation.map((action) => [action.selection.target.targetID, action.selection.target.filter]));
  const cards = new Map<number, CardFilterTemplate>();
  function allowed(source: EffectCardSource): readonly CardZone[] {
    switch (source.type) {
      case "responded_effect_source": {
        const zones = effect.resolution.some(s => s.actions.some(a => a.actionType === "negate_effect"))
          ? [...fieldZones, "hand" as const] : fieldZones;
        return zones.filter(zone => effect.activationEligibility?.matchers?.some(m => m.allOf.every(p =>
          p.type === "activation_location" ? p.zone === zone : p.type !== "effect_type" ||
          (p.effectType === "monster" ? zone === "monster_zone" || zone === "hand"
            : zone === "spell_trap_zone" || zone === "field_zone" && p.effectType === "spell"))));
      }
      case "negated_activation_source": return (["hand", "monster_zone", "spell_trap_zone", "field_zone"] as const).filter(zone =>
        effect.activationEligibility?.matchers?.some(matcher => matcher.allOf.some(p => p.type === "effect_type" &&
          (p.effectType === "monster" ? zone === "hand" || zone === "monster_zone" : zone === "spell_trap_zone" || zone === "field_zone")) &&
          matcher.allOf.every(predicate => predicate.type !== "activation_location" || predicate.zone === zone)) ?? false);
      case "opponent_field_surplus":
      case "other_own_field_cards": return fieldZones;
      case "own_deck_surplus":
      case "deck_top": return ["deck"];
      case "effect_source": return [sourceZone];
      case "triggering_destroyed_monster":
      case "synchro_material_group": return ["graveyard"];
      case "all_face_up_monsters":
      case "equipped_monster":
      case "triggering_summons":
      case "triggering_battle_opponent":
      case "triggering_attacker": return ["monster_zone"];
      case "matching": return zones.filter((zone) => filterAllowsZone(source.filter, zone));
      case "target": {
        const filter = targets.get(source.targetID);
        if (filter === undefined) throw new Error("Validated target source invariant violated");
        return zones.filter((zone) => filterAllowsZone(filter, zone));
      }
      case "selection": {
        const filter = cards.get(source.selectionID);
        if (filter === undefined) throw new Error("Validated card selection source invariant violated");
        return zones.filter((zone) => filterAllowsZone(filter, zone));
      }
    }
  }
  for (const [segmentIndex, segment] of effect.resolution.entries()) {
    for (const [actionIndex, action] of segment.actions.entries()) {
      if (action.actionType === "draw_to_hand_size" || action.actionType === "draw_per_discard" ||
          action.actionType === "optional_draw_per_destruction")
        yield { segmentIndex, actionIndex, sourceZones: ["deck"],
          action: { actionType: "draw", destination: { type: "player_zone", zone: "hand" } } };
      if (action.actionType === "fusion_summon_with_materials") {
        const sourceZones = fusionMaterialZones[action.materialSource];
        yield { segmentIndex, actionIndex, sourceZones, action: action.materialDestination === "banished"
          ? { actionType: "banish", destination: { type: "owner_zone", zone: "banished" } }
          : action.materialDestination === "deck"
          ? { actionType: "return_to_owner_deck", destination: { type: "owner_zone", zone: "deck" } }
          : { actionType: "send_to_grave", destination: { type: "owner_zone", zone: "graveyard" } } };
      }
      const fusionSummon = action.actionType === "fusion_summon_with_materials" || action.actionType === "fusion_summon_revealed_name";
      if (fusionSummon || action.actionType === "ritual_summon" || action.actionType === "summon_namesakes" ||
          action.actionType === "summon_token" || action.actionType === "summon_token_pair") {
        // Tokens are created in place. They have a destination but no source zone.
        const sourceZones: CardZone[] = fusionSummon ? ["extra_deck"] :
          action.actionType === "summon_namesakes" ? ["hand", "deck", "graveyard"] :
          action.actionType !== "ritual_summon" ? [] :
          action.ritualMonsterSource === "hand_or_graveyard" ? ["hand", "graveyard"] : ["hand"];
        yield { segmentIndex, actionIndex, sourceZones,
          action: { actionType: "special_summon", destination: { type: "player_zone", zone: "monster_zone" } } };
      }
      if ("source" in action && "destination" in action) {
        const sourceZones = action.actionType === "send_to_grave" && action.source.type === "selection" && action.source.project
          ? ["monster_zone", "spell_trap_zone"] as const : allowed(action.source);
        yield { action, segmentIndex, actionIndex, sourceZones };
        if (action.actionType === "banish" && action.thenBanishSameNameFrom)
          yield { action, segmentIndex, actionIndex, sourceZones: ["hand", "deck"] };
      }
      if (action.actionType === "selection" && action.selection.type === "choose_cards") {
        cards.set(action.selection.selectionID, action.selection.source.filter);
        const fallback = action.selection.resolutionShortfall;
        if (typeof fallback === "object")
          yield { action: fallback, segmentIndex, actionIndex, sourceZones: ["hand"] };
      }
    }
  }
}
