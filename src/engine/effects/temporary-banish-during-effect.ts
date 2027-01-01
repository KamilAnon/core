import { cardObjectIdOf, type CardObjectId } from "../../domain/card-object.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import { sharesOriginalName } from "../../domain/original-name.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { TimingPointDraft } from "../../domain/timeline.js";
import { fieldTemporaryBanishProhibited } from "../rules/continuous-influence.js";
import type { RuleContext } from "../rules/context.js";

export function temporaryBanishOffer(context: RuleContext, state: PlayingGameState,
  playerId: PlayerId, source: CardObjectId, history: readonly TimingPointDraft[] = []) {
  const player = state.players[playerId];
  const field = player.fieldZone;
  if (!field || field.presentation !== "face_up" || field.continuousCardActivation !== "resolved" ||
      field.instanceId === source.instanceId) return;
  const definition = context.cardsById.get(field.definitionId);
  if (definition?.cardType !== "spell" || definition.spellType !== "field") return;
  const ability = definition.temporaryBanishDuringEffect;
  if (!ability || fieldTemporaryBanishProhibited(context, state)) return;

  // Count actual banishments, even if a different copy of the field is now active.
  const used: import("../../domain/card.js").CardDefinition[] = [];
  for (const point of history) for (const group of point.eventGroups) for (const event of group.events) {
    const prior = event.cause;
    if (event.type !== "card_moved" || event.toObject.zone !== "banished" ||
        !("source" in prior) || prior.source !== "rule" || prior.rule !== "temporary_banish_during_effect" ||
        prior.turnNumber !== state.turnNumber || prior.playerId !== playerId) continue;
    const previous = context.cardsById.get(prior.definitionId);
    const removed = context.cardsById.get(event.card.definitionId);
    if (previous && removed && sharesOriginalName(previous, definition)) used.push(removed);
  }
  const candidates = monsterSlots(player).flatMap((card, zoneIndex) => {
    if (!card || card.position === "face_down_defense") return [];
    const monster = context.cardsById.get(card.definitionId);
    return monster?.cardType === "monster" && monster.monsterTraits.includes(ability.trait) &&
      !used.some(other => sharesOriginalName(other, monster)) ? [{ card, zoneIndex }] : [];
  });
  if (!candidates.length) return;
  const cause = { source: "rule", rule: "temporary_banish_during_effect", playerId,
    turnNumber: state.turnNumber, host: cardObjectIdOf(field), definitionId: definition.id } as const;
  return { candidates, cause, selectionID: ability.selectionID };
}
