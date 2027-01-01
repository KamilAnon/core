import { monsterZoneDefinition } from "../../domain/monster-properties.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import type { CardInState } from "../../domain/card-filter.js";
import { locateMonsterObject, monsterSlots } from "../../domain/monster-zones.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { EventGroupDraft } from "../../domain/timeline.js";
import { activeContinuousEffects, currentMonsterAttributes, faceUpMonsterRace, hasContinuousInfluence } from "../rules/continuous-influence.js";
import type { RuleContext } from "../rules/context.js";
import type { flipChoiceResolver } from "./flip-choice.js";
import { sendSelectedCardsToOwnerGraveyard } from "./send-selected-to-grave.js";

export function activePresenceLimits(context: RuleContext, state: PlayingGameState) {
  const limits = new Set<string>();
  for (const id of [0, 1] as const)
    for (const { effect: { influence } } of activeContinuousEffects(context, state, id))
      if (influence.type === "limit_face_up_monsters") limits.add(influence.mode);
  return limits;
}

// Compare each prospective arrival with the original field, never with its simultaneous peers.
export function allowedByPresence(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  candidates: readonly CardInState[]) {
  const limits = activePresenceLimits(context, state);
  if (!limits.size) return candidates;
  const occupied = monsterSlots(state.players[playerId]).flatMap(card => {
    if (!card || card.position === "face_down_defense") return [];
    const definition = monsterZoneDefinition(context.cardsById.get(card.definitionId));
    if (definition?.cardType !== "monster") return [];
    return [{ race: faceUpMonsterRace(context, state, definition, card),
      attributes: currentMonsterAttributes(context, state, playerId, card, definition) }];
  });
  return candidates.filter(({ card }) => {
    const member = context.cardsById.get(card.definitionId);
    return member?.cardType === "monster" && occupied.every(other =>
      (!limits.has("single_attribute") || other.attributes.every(a => a === member.attribute)) &&
      (!limits.has("single_race") || other.race === member.race) &&
      (!limits.has("one_per_race") || other.race !== member.race));
  });
}

// Earlier occupants take precedence. Only simultaneous arrivals can require a choice.
// Read the surviving objects and continuous sources after every segment has run.
function presenceVictims(context: RuleContext, state: PlayingGameState, segments: readonly (readonly EventGroupDraft[])[],
  choose?: ReturnType<typeof flipChoiceResolver>["choose"]) {
  const arrivals = segments.flatMap(groups => groups.flatMap(group => {
    const summons = group.events.filter(e => e.type === "monster_special_summoned");
    return summons.map(event => ({ event, batch: summons }));
  }));
  if (!arrivals.length) return [];
  const limits = activePresenceLimits(context, state);
  if (!limits.size) return [];
  const victims = [];
  for (const playerId of [0, 1] as const) {
    const entrants = arrivals.flatMap(({ event, batch }) => {
      const host = locateMonsterObject(state.players, event.card);
      if (!host || host.playerId !== playerId || host.monster.position === "face_down_defense") return [];
      const card = host.monster;
      const definition = monsterZoneDefinition(context.cardsById.get(card.definitionId));
      if (definition?.cardType !== "monster") return [];
      return [{ card, batch, playerId, zone: "monster_zone" as const, zoneIndex: host.zoneIndex,
        race: faceUpMonsterRace(context, state, definition, card),
        attributes: currentMonsterAttributes(context, state, playerId, card, definition) }];
    });
    if (!entrants.length) continue;
    type Member = typeof entrants[number];
    // null denotes an occupant that predates the entire effect.
    const firstBatch = new Map<Member["race"], Member["batch"] | null>();
    if (limits.has("one_per_race")) {
      for (const card of monsterSlots(state.players[playerId])) {
        if (!card || card.position === "face_down_defense" || entrants.some(m => isSameCardObject(m.card, card))) continue;
        const definition = monsterZoneDefinition(context.cardsById.get(card.definitionId));
        if (definition?.cardType === "monster") firstBatch.set(faceUpMonsterRace(context, state, definition, card), null);
      }
    }
    const survivors = entrants.filter(m => {
      if (limits.has("one_per_race") && !firstBatch.has(m.race)) firstBatch.set(m.race, m.batch);
      if (firstBatch.has(m.race) && firstBatch.get(m.race) !== m.batch) {
        victims.push(m);
        return false;
      }
      return m.batch.length > 1;
    });
    if (survivors.length < 2) continue;
    function pick(offer: Member[]) {
      if (!choose) return offer[0]!;
      const answer = choose("presenceKeep", playerId, offer.map(m => cardObjectIdOf(m.card)));
      return offer.find(m => isSameCardObject(m.card, answer))!;
    }
    let kept = survivors;
    for (const mode of ["single_attribute", "single_race"]) {
      if (!limits.has(mode)) continue;
      if (mode === "single_attribute") kept = kept.filter(m => m.attributes.length === 1);
      const key = (m: Member) => mode === "single_attribute" ? m.attributes[0] : m.race;
      const representatives = kept.filter((m, i) => kept.findIndex(other => key(other) === key(m)) === i);
      if (representatives.length > 1) {
        const chosen = key(pick(representatives));
        kept = kept.filter(m => key(m) === chosen);
      }
    }
    if (limits.has("one_per_race")) {
      for (const race of new Set(kept.map(m => m.race))) {
        const group = kept.filter(m => m.race === race);
        if (group.length < 2) continue;
        const chosen = pick(group);
        kept = kept.filter(m => m.race !== race || m === chosen);
      }
    }
    victims.push(...survivors.filter(m => !kept.includes(m)));
  }
  return victims;
}

// Any mandatory loss breaks a fixed batch. The survivor's identity matters only
// at settlement, when the controller actually chooses and the rule move is recorded.
export function batchSurvivesPresence(context: RuleContext, state: PlayingGameState, batch: readonly EventGroupDraft[]) {
  return presenceVictims(context, state, [batch]).length === 0;
}

export function settlePresence(context: RuleContext, state: PlayingGameState, segments: EventGroupDraft[][],
  choose: ReturnType<typeof flipChoiceResolver>["choose"]) {
  const victims = presenceVictims(context, state, segments, choose);
  if (!victims.length) return;
  const redirect = ([0, 1] as const).some(id => hasContinuousInfluence(context, state, id,
    op => op.type === "banish_instead_of_presence_to_grave"));
  return sendSelectedCardsToOwnerGraveyard(state.players, victims,
    { source: "rule", rule: "face_up_presence", playerId: state.activePlayerId, turnNumber: state.turnNumber }, "move", redirect && "monster_zone", context);
}
