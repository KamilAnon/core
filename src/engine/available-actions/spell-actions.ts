import { isPendulumSlot, isPendulumMonster } from "../pendulum-zone.js";
import { declaresNormalSummonBan } from "../../domain/card.js";
import { declaresDeckBanishment } from "../../domain/card.js";
import { declaresEntryBan } from "../rules/continuous-influence.js";
import { nameDeclarations } from "../rules/name-declaration.js";
import type { ActivateSpellEffectInput, PlayerInput, ZoneIndex } from "../../domain/input.js";
import type { PlayingDuelState } from "../../domain/duel-state.js";
import type { PlayingGameState } from "../../domain/state.js";
import { GameRuleError } from "../errors.js";
import { prepareSpellEffectActivation } from "../rules/activate-continuous-spell-effect.js";
import type { RuleContext } from "../rules/context.js";
import { getSpellActivationAvailability } from "../rules/spell-activation.js";
import { spellTrapSelections } from "./activation-selections.js";

export function availableContinuousSpellEffectActivations(
  context: RuleContext,
  state: PlayingGameState,
  window: "ordinary" | "trigger" | "phase_trigger" = "ordinary",
  timeline?: PlayingDuelState["timeline"],
): readonly PlayerInput[] {
  const playerId = state.priorityPlayerId;
  const field = state.players[playerId].fieldZone;
  const sources = [
    ...(field ? [field] : []),
    ...state.players[playerId].spellTrapZone.filter((source) => source !== null),
    ...state.players[playerId].graveyard,
  ];
  return sources.flatMap((source): readonly PlayerInput[] => {
    const definition = context.cardsById.get(source.definitionId);
    const effects = definition?.cardType === "monster" ? definition.pendulumEffects
      : definition?.cardType === "spell" ? definition.effects : undefined;
    return (effects ?? []).flatMap((effect): readonly PlayerInput[] => {
      if (!("activationKind" in effect) || effect.activationKind !== "effect_activation") return [];
      if (window === "ordinary" ? effect.activationType === "trigger" : effect.activationType !== window) return [];
      return spellTrapSelections(context, state, playerId, effect, source,
        "activate_spell_effect").flatMap((effectSelection): readonly PlayerInput[] => {
        const input: ActivateSpellEffectInput = { type: "activate_spell_effect", playerId,
          cardInstanceId: source.instanceId, effectId: effect.effectId,
          effectSelection };
        try { prepareSpellEffectActivation(context, state, input, timeline); }
        catch (error) { if (error instanceof GameRuleError) return []; throw error; }
        return nameDeclarations(context, declaresNormalSummonBan(effect)).map(name => ({ ...input, ...name }));
      });
    });
  });
}

export function availableSpellActivations(context: RuleContext, duel: PlayingDuelState): readonly PlayerInput[] {
  const state = duel.state;
  const player = state.players[state.priorityPlayerId];
  const emptyZoneIndices = player.spellTrapZone.flatMap((card, index) => card === null ? [index as ZoneIndex] : []);
  const sources: { readonly card: (typeof player.hand)[number]; readonly zoneIndex: ZoneIndex;
    readonly sourceZone?: "hand" | "field_zone" | undefined }[] = [
    ...player.hand.flatMap((card) => {
      const definition = context.cardsById.get(card.definitionId);
      return definition?.cardType === "spell" && definition.spellType === "field"
        ? [{ card, zoneIndex: 0 as ZoneIndex, sourceZone: "hand" as const }]
        : emptyZoneIndices.map((zoneIndex) => ({ card, zoneIndex }));
    }),
    ...player.spellTrapZone.flatMap((card, zoneIndex) =>
      card !== null && card.presentation === "face_down" ? [{ card, zoneIndex }] : []),
    ...(player.fieldZone !== null && player.fieldZone !== undefined &&
      player.fieldZone.presentation === "face_down"
      ? [{ card: player.fieldZone, zoneIndex: 0 as ZoneIndex, sourceZone: "field_zone" as const }]
      : []),
  ];
  return sources.flatMap(({ card, zoneIndex, sourceZone }): readonly PlayerInput[] => {
    const definition = context.cardsById.get(card.definitionId);
    if (!definition || (definition.cardType !== "spell" &&
        (!isPendulumSlot(zoneIndex) || !isPendulumMonster(definition)))) return [];
    const options = "chooseActivation" in definition && definition.chooseActivation
      ? definition.effects.flatMap(e => "activationKind" in e && e.activationKind === "card_activation" ? [e.effectId] : [])
      : [undefined];
    return options.flatMap(effectId => {
      const availability = getSpellActivationAvailability(context, duel, state.priorityPlayerId,
        card.instanceId, zoneIndex, sourceZone, effectId);
      if (!availability.available) return [];
      const { preparedState, sourceCard, effect } = availability;
      const deck = declaresDeckBanishment(effect) ? player.deck : undefined;
      const names = nameDeclarations(context, !!deck || definition.cardType === "spell" && declaresEntryBan(definition), deck);
      return spellTrapSelections(context, preparedState, state.priorityPlayerId, effect, sourceCard, "activate_spell")
        .flatMap(effectSelection => names.map(name => ({ ...name, type: "activate_spell" as const, playerId: state.priorityPlayerId,
          cardInstanceId: card.instanceId, zoneIndex, ...(effectId === undefined ? {} : { effectId }),
          ...(sourceZone === undefined ? {} : { sourceZone }), effectSelection })));
    });
  });
}
