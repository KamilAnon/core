import { spellTrapCardActivationEffect } from "../../domain/card.js";
import type { PlayingDuelState } from "../../domain/duel-state.js";
import type { ActivateTrapEffectInput, PlayerInput } from "../../domain/input.js";
import { getOpponentPlayerId } from "../../domain/state.js";
import type { RuleContext } from "../rules/context.js";
import { getTrapActivationAvailability } from "../rules/trap-activation.js";
import { applyActivateTrapEffectRule } from "../rules/activate-continuous-trap-effect.js";
import { GameRuleError } from "../errors.js";
import { spellTrapSelections } from "./activation-selections.js";

export function availableTrapActivations(context: RuleContext, duel: PlayingDuelState): readonly PlayerInput[] {
  const state = duel.state;
  const playerId = state.priorityPlayerId;
  const player = state.players[playerId];
  const sources = [
    ...player.spellTrapZone.filter(card => card?.presentation === "face_down"),
    ...player.hand.filter(card => {
      const definition = context.cardsById.get(card.definitionId);
      return definition?.cardType === "trap" && definition.trapType === "normal" && definition.handActivationCondition;
    }),
  ];
  return sources.flatMap((card): readonly PlayerInput[] => {
    if (!card) return [];
    const definition = context.cardsById.get(card.definitionId);
    const activationEffect = definition?.cardType === "trap" ? spellTrapCardActivationEffect(definition.effects) : undefined;
    const eventResponse = definition?.cardType === "trap" && definition.trapType === "normal" &&
      definition.effects.some(effect => effect.activationKind === "card_activation" &&
        (effect.activationEligibility?.type === "event_response" || effect.activationEligibility?.type === "summon_success"));
    const effectIds = definition?.cardType === "trap" && definition.trapType === "continuous"
      ? [undefined, ...(definition.effects ?? []).flatMap((effect) =>
          "activationKind" in effect && effect.activationKind === "effect_activation" &&
            "mayActivateWithCard" in effect &&
            effect.mayActivateWithCard === true
            ? [effect.effectId] : [])]
      : eventResponse && activationEffect
        ? [activationEffect.effectId] : [undefined];
    return effectIds.flatMap((effectId): readonly PlayerInput[] => {
      const availability = getTrapActivationAvailability(
        context, duel, playerId, card.instanceId, effectId,
      );
      if (!availability.available) return [];
      const { effect, preparedState, sourceCard, declarationAttacker } = availability;
      return spellTrapSelections(context, preparedState, playerId, effect, sourceCard, "activate_trap", declarationAttacker)
        .map(effectSelection => ({ type: "activate_trap" as const, playerId, cardInstanceId: card.instanceId,
          ...(effectId === undefined ? {} : { effectId }), effectSelection }));
    });
  });
}

export function availableTrapEffectActivations(
  context: RuleContext,
  duel: PlayingDuelState,
  triggerOnly = false,
): readonly PlayerInput[] {
  const { state } = duel;
  const playerId = state.priorityPlayerId;
  const opponentZone = state.players[getOpponentPlayerId(playerId)].spellTrapZone;
  const sources = [
    ...state.players[playerId].spellTrapZone.filter((source) => source !== null),
    ...opponentZone.flatMap(source => source?.presentation === "face_up" ? [source] : []),
    ...state.players[playerId].graveyard,
    ...state.players[playerId].banishedCards.flatMap(({ card, presentation }) =>
      presentation === "face_up" ? [card] : []),
  ];
  return sources.flatMap((source): readonly PlayerInput[] => {
    const definition = context.cardsById.get(source.definitionId);
    if (definition?.cardType !== "trap") return [];
    const opposing = opponentZone.some(card => card?.instanceId === source.instanceId);
    return (definition.effects ?? []).flatMap((effect): readonly PlayerInput[] => {
      if (!("activationKind" in effect) || effect.activationKind !== "effect_activation") return [];
      if (opposing && !("usableByEitherPlayer" in effect && effect.usableByEitherPlayer)) return [];
      if (triggerOnly && effect.activationType !== "trigger") return [];
      if (!triggerOnly && effect.activationType !== "quick") return [];
      return spellTrapSelections(context, state, playerId, effect, source,
        "activate_trap_effect").flatMap((effectSelection): readonly PlayerInput[] => {
        const input: ActivateTrapEffectInput = { type: "activate_trap_effect", playerId,
          cardInstanceId: source.instanceId, effectId: effect.effectId,
          effectSelection };
        try { applyActivateTrapEffectRule(context, state, input, duel.timeline); return [input]; }
        catch (error) { if (error instanceof GameRuleError) return []; throw error; }
      });
    });
  });
}
