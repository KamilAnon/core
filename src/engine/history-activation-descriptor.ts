import { publicEffectIdentity, type EffectIdentity } from "../domain/effect-id.js";
import type { ChainReference } from "../domain/chain.js";
import { activationContextSchema, gameTimelineSchema, type ActivationContext, type CardEventReference, type GameTimeline } from "../domain/timeline.js";
import type { ActivatedEffectContext } from "./effect-matcher.js";
import { bindHistoryActivationDefinition, bindHistoryChainReference, isActivationEvent } from "./history-binding.js";
import type { RuleContext } from "./rules/context.js";

export interface HistoryActivationDescriptor extends Omit<ActivatedEffectContext, "member"> {
  readonly activation: ChainReference;
  readonly activationContext: ActivationContext;
  readonly sourceCard: CardEventReference;
  readonly effectIdentity?: EffectIdentity;
  readonly effectId?: number | undefined;
  readonly hasEffectMember: boolean;
}
/** Exact original facts only: no continuation or current source lookup. */
export function bindHistoryActivations(context: Pick<RuleContext, "cardsById" | "executionOptions">, timeline: GameTimeline): readonly HistoryActivationDescriptor[] {
  if (context.executionOptions?.fullValidation) gameTimelineSchema.parse(timeline);
  const descriptors: HistoryActivationDescriptor[] = [];
  for (const point of timeline.timingPoints) for (const group of point.eventGroups) for (const event of group.events) {
    if (!isActivationEvent(event)) continue;
    const activationContext = activationContextSchema.parse(event.activationContext);
    const members = group.events.filter(e => e.type === "chain_added");
    if (members.length !== 1) throw new Error("History activation requires its unique exact Chain member");
    const member = members[0]!;
    const activation = { sequenceId: member.sequenceId, chainNumber: member.chainNumber,
      activationEvent: { timingPointId: point.timingPointId, eventGroupId: group.eventGroupId, eventId: event.eventId } };
    bindHistoryChainReference(timeline, activation);
    const { definition, effect } = bindHistoryActivationDefinition(context, event);
    descriptors.push({ ...publicEffectIdentity(event), activation, activationContext, sourceCard: event.card,
      activatingPlayerId: event.playerId, sourceZone: event.sourceZone,
      effectType: definition.cardType,
      activationKind: event.type === "spell_activated" || event.type === "trap_activated" ? "card_activation" : "effect_activation",
      effectId: event.effectId, hasEffectMember: effect !== undefined });
  }
  return descriptors;
}
