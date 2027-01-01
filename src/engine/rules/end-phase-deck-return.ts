import { cardObjectIdOf } from "../../domain/card-object.js";
import type { PlayerInput } from "../../domain/input.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import { DeckAccessAccumulator } from "../deck-access.js";
import { returnSelectedToDeck } from "../effects/return-to-owner.js";
import { settleEquipment } from "../equip.js";
import { GameRuleError } from "../errors.js";
import { sameHistoryIdentity } from "../history-binding.js";
import { eventCause } from "../timeline.js";
import type { MandatoryPhaseProcessingRule, RuleContext } from "./context.js";

type ReturnInput = Extract<PlayerInput, { type: "return_end_phase_batch" }>;

export function deckReturns(state: PlayingGameState, playerId: PlayerId): ReturnInput[] {
  if (state.phase !== "end" || state.phaseLifecycle !== "open" || state.priorityPlayerId !== playerId ||
      state.pendingEffectResolution || state.triggerTiming || state.quickTiming || state.handAdjustment ||
      state.chainLifecycle && state.chainLifecycle.status !== "idle") return [];
  const slots = monsterSlots(state.players[playerId]);
  const batches = new Set(slots.flatMap(card => card?.endPhaseDeckBatch ? [card.endPhaseDeckBatch] : []));
  return [...batches].map(batch => ({ type: "return_end_phase_batch", playerId,
    monsters: slots.flatMap(card => card?.endPhaseDeckBatch === batch ? [cardObjectIdOf(card)] : []) }));
}

export const deckReturnObligation: MandatoryPhaseProcessingRule = {
  id: "return_end_phase_batch", scope: { kind: "phase", phase: "end" },
  hasObligation: (state, id) => state.phaseLifecycle === "open" &&
    monsterSlots(state.players[id]).some(card => !!card?.endPhaseDeckBatch),
  enumerateActions: deckReturns,
};

export function returnEndPhaseBatch(context: RuleContext, state: PlayingGameState, input: ReturnInput) {
  const { playerId, monsters } = input;
  if (!deckReturns(state, playerId).some(option => sameHistoryIdentity(option, input)))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No matching End Phase return");
  const cause = eventCause(input);
  const targets = monsterSlots(state.players[playerId]).flatMap((card, zoneIndex) =>
    card && monsters.some(object => object.instanceId === card.instanceId)
      ? [{ playerId, card, zone: "monster_zone" as const, zoneIndex }] : []);
  const returned = returnSelectedToDeck(context, state.players, targets, cause);
  const groups = [...returned.eventGroups];
  const settled = settleEquipment({ ...state, players: returned.value, pendingProgression: null,
    priorityPlayerId: state.activePlayerId, completedActionCount: state.completedActionCount + 1 }, groups, context, state);
  const decks = new DeckAccessAccumulator();
  decks.record(returned.deckAccess);
  const shuffled = decks.flush(settled, cause);
  return { value: shuffled.value, eventGroups: [...groups, ...shuffled.eventGroups] };
}
