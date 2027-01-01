import { targetNegationSchema } from "./target-negation.js";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { effectIdSchema } from "./effect-id.js";
import { counterNegationSchema, type CounterNegation } from "./card-counters.js";
import { spellSpeedSchema } from "./spell-speed.js";
import { damageResumeSchema } from "./damage-step.js";
import { attackResumeSchema } from "./attack-context.js";
import { battleStepSchema } from "./battle-step.js";
import { isSameCardObject, type CardObjectId } from "./card-object.js";
import { z } from "zod";

import { playerIdSchema } from "./input.js";
import { pendingEffectResolutionSchema, redirectedTargetSchema, type PendingEffectResolution } from "./pending-effect.js";
import { priorityExchangeSchema } from "./priority-exchange.js";
import { timingEventReferenceSchema, timingWindowContextSchema } from "./timing-window.js";



export const chainReferenceSchema = z.strictObject({
  sequenceId: z.string().min(1),
  chainNumber: z.number().int().positive(),
  activationEvent: timingEventReferenceSchema,
});

// Only public information about the source at the time of resolution.
export const fieldNegationSchema = z.strictObject({
  definitionId: cardDefinitionIdSchema, effectId: effectIdSchema,
  zone: z.enum(["monster_zone", "spell_trap_zone", "field_zone"]),
  playerId: playerIdSchema, zoneIndex: z.number().int().nonnegative(),
});

export const chainSchema = z.strictObject({
  sequenceId: z.string().min(1),
  chainNumber: z.number().int().positive(),
  activatingPlayerId: playerIdSchema,
  spellSpeed: spellSpeedSchema,
  continuation: pendingEffectResolutionSchema,
  activationEvent: timingEventReferenceSchema,
  respondsTo: chainReferenceSchema.optional(),
  redirectedTarget: redirectedTargetSchema.optional(),
  activationNegation: z.strictObject({ source: chainReferenceSchema }).optional(),
  counterNegation: counterNegationSchema.optional(),
  fieldNegation: fieldNegationSchema.optional(),
  targetNegation: targetNegationSchema.optional(),
  effectNegation: z.strictObject({ source: chainReferenceSchema }).optional(),
  resolutionStatus: z.enum(["pending", "applied", "not_applied", "effect_negated", "activation_negated"]),
}).superRefine((chain, refinement) => {
  if ((chain.activationNegation !== undefined && chain.effectNegation !== undefined) ||
      (chain.resolutionStatus === "activation_negated") !== (chain.activationNegation !== undefined && chain.resolutionStatus !== "pending") ||
      (chain.activationNegation !== undefined && (chain.activationNegation.source.sequenceId !== chain.sequenceId ||
        chain.activationNegation.source.chainNumber !== chain.chainNumber + 1))) {
    refinement.addIssue({ code: "custom", message: "Invalid activation negation outcome, category or source", path: ["activationNegation"] });
  }

  // The field source can suppress activations in any zone by original name.
  // History validation checks the actual effect against the activation.
  const targetedSpellTrap = chain.targetNegation?.lifetime === "until_turn_end" && !chain.targetNegation.viaTargeting &&
    chain.continuation.effectType !== "monster" &&
    (chain.continuation.sourceZone === "spell_trap_zone" || chain.continuation.sourceZone === "field_zone");
  const continuous = chain.counterNegation ?? chain.fieldNegation ?? chain.targetNegation;
  if (([chain.counterNegation, chain.fieldNegation, chain.targetNegation].filter(Boolean).length > 1) ||
      (chain.resolutionStatus === "effect_negated" && !chain.effectNegation && !continuous) ||
      (continuous && (chain.effectNegation || chain.resolutionStatus !== "effect_negated" ||
        !chain.fieldNegation && !targetedSpellTrap && (chain.continuation.effectType !== "monster" || chain.continuation.sourceZone !== "monster_zone" && !chain.targetNegation?.viaTargeting))) ||
      (chain.effectNegation !== undefined && chain.resolutionStatus !== "pending" && chain.resolutionStatus !== "effect_negated")) {
    refinement.addIssue({ code: "custom", message: "Negation fact and resolution outcome must agree", path: ["effectNegation"] });
  }
  if (chain.effectNegation !== undefined && (chain.effectNegation.source.sequenceId !== chain.sequenceId ||
      chain.effectNegation.source.chainNumber !== chain.chainNumber + 1)) {
    refinement.addIssue({ code: "custom", message: "Negation must come from the direct response", path: ["effectNegation"] });
  }
  if (chain.activatingPlayerId !== chain.continuation.activatingPlayerId) {
    refinement.addIssue({
      code: "custom",
      message: "Chain activating player must match its continuation",
      path: ["activatingPlayerId"],
    });
  }
  if (!sameEventReference(chain.activationEvent, chain.continuation.activationEvent)) {
    refinement.addIssue({
      code: "custom",
      message: "Chain activation event must match its continuation",
      path: ["activationEvent"],
    });
  }
});

const resumeStateSchema = z.strictObject({
  attackResume: attackResumeSchema.optional(),
  damageResume: damageResumeSchema.optional(),
  battleStep: battleStepSchema.optional(),
  priorityPlayerId: playerIdSchema,
  pendingProgression: z.enum(["next_phase", "end_turn", "next_battle_step"]).nullable(),
});

const sequenceShape = {
  sequenceId: z.string().min(1),
  chains: z.array(chainSchema).min(1).readonly(),
  window: timingWindowContextSchema,
  resumeState: resumeStateSchema,
} as const;

const chainBuildingStateSchema = z.strictObject({
  status: z.literal("chain_building"),
  ...sequenceShape,
  priorityExchange: priorityExchangeSchema,
});

const chainResolvingStateSchema = z.strictObject({
  status: z.literal("chain_resolving"),
  ...sequenceShape,
  currentChainNumber: z.number().int().positive(),
});

export const chainLifecycleSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("idle") }),
  chainBuildingStateSchema,
  chainResolvingStateSchema,
]).superRefine((lifecycle, refinement) => {
  if (lifecycle.status === "idle") return;

  lifecycle.chains.forEach((chain, index) => {
    const expectedNumber = index + 1;
    if (chain.redirectedTarget) {
      const responder = lifecycle.chains[index + 1];
      const groups = chain.continuation.targetsById;
      if (lifecycle.status !== "chain_resolving" || !responder || responder.continuation.effectType !== "monster" ||
          responder.continuation.sourceZone !== "monster_zone" || responder.chainNumber <= lifecycle.currentChainNumber ||
          responder.resolutionStatus === "effect_negated" || responder.resolutionStatus === "activation_negated" ||
          !isSameCardObject(responder.continuation.sourceCard, chain.redirectedTarget.card) ||
          groups.length !== 1 || groups[0]?.targets.length !== 1 || groups[0].targets[0]?.zone !== "monster_zone" ||
          isSameCardObject(groups[0].targets[0].card, chain.redirectedTarget.card))
        refinement.addIssue({ code: "custom", message: "Invalid single-target redirection", path: ["chains", index, "redirectedTarget"] });
    }
    const negation = chain.activationNegation ?? chain.effectNegation;
    if (negation !== undefined) {
      const source = lifecycle.chains[negation.source.chainNumber - 1];
      if (lifecycle.status !== "chain_resolving" || source === undefined ||
          source.chainNumber < lifecycle.currentChainNumber || source.resolutionStatus === "effect_negated" ||
          source.resolutionStatus === "not_applied" || source.resolutionStatus === "activation_negated" ||
          !sameEventReference(source.activationEvent, negation.source.activationEvent) ||
          source.respondsTo?.chainNumber !== chain.chainNumber ||
          !sameEventReference(source.respondsTo.activationEvent, chain.activationEvent)) {
        refinement.addIssue({ code: "custom", message: "Invalid negation source identity or lifecycle", path: ["chains", index, "effectNegation"] });
      }
    }
    if (lifecycle.status === "chain_building" && chain.resolutionStatus !== "pending") {
      refinement.addIssue({ code: "custom", message: "Building Links must be pending", path: ["chains", index, "resolutionStatus"] });
    }
    if (chain.sequenceId !== lifecycle.sequenceId) {
      refinement.addIssue({
        code: "custom",
        message: "Every Chain must belong to its containing ChainSequence",
        path: ["chains", index, "sequenceId"],
      });
    }
    if (chain.chainNumber !== expectedNumber) {
      refinement.addIssue({
        code: "custom",
        message: "Chain numbers must be contiguous and start at 1",
        path: ["chains", index, "chainNumber"],
      });
    }
    if (index === 0 && chain.respondsTo !== undefined) {
      refinement.addIssue({
        code: "custom",
        message: "Chain 1 cannot respond to another Chain",
        path: ["chains", index, "respondsTo"],
      });
    }
    if (index > 0) {
      const previous = lifecycle.chains[index - 1];
      const response = chain.respondsTo;
      if (previous === undefined || response === undefined ||
          response.sequenceId !== lifecycle.sequenceId ||
          response.chainNumber !== previous.chainNumber ||
          !sameEventReference(response.activationEvent, previous.activationEvent)) {
        refinement.addIssue({
          code: "custom",
          message: "A response must stably reference the immediately preceding Chain",
          path: ["chains", index, "respondsTo"],
        });
      }
    }
  });

  const lastChain = lifecycle.chains.at(-1);
  if (lifecycle.status === "chain_building") {
    if (lifecycle.window.windowType !== "chain_response" ||
        lifecycle.window.responsePolicy !== "open_priority_exchange" ||
        lifecycle.window.resume !== "continue_chain_resolution" ||
        lastChain === undefined ||
        !lifecycle.window.sourceEvents.some((event) =>
          sameEventReference(event, lastChain.activationEvent))) {
      refinement.addIssue({
        code: "custom",
        message: "A building ChainSequence requires an open response window sourced by its last Chain",
        path: ["window"],
      });
    }
    if (lastChain?.resolutionStatus !== "pending") {
      refinement.addIssue({
        code: "custom",
        message: "A building ChainSequence must end in a pending Chain",
        path: ["chains"],
      });
    }
  } else {
    if (lifecycle.window.windowType !== "chain_response" ||
        lifecycle.window.responsePolicy !== "suppressed_during_chain_resolution" ||
        lifecycle.window.resume !== "continue_chain_resolution") {
      refinement.addIssue({
        code: "custom",
        message: "A resolving ChainSequence requires a suppressed chain-resolution window",
        path: ["window"],
      });
    }
    const current = lifecycle.chains[lifecycle.currentChainNumber - 1];
    if (current?.resolutionStatus !== "pending" || current.activationNegation !== undefined) {
      refinement.addIssue({
        code: "custom",
        message: "Current resolution position must identify a pending Chain",
        path: ["currentChainNumber"],
      });
    }
    lifecycle.chains.slice(lifecycle.currentChainNumber).forEach((chain, offset) => {
      if (chain.resolutionStatus === "pending") {
        refinement.addIssue({
          code: "custom",
          message: "Higher-numbered Chains must be resolved before the current Chain",
          path: ["chains", lifecycle.currentChainNumber + offset, "resolutionStatus"],
        });
      }
    });
    lifecycle.chains.slice(0, lifecycle.currentChainNumber - 1).forEach((chain, index) => {
      if (chain.resolutionStatus !== "pending") {
        refinement.addIssue({
          code: "custom",
          message: "Lower-numbered Chains cannot resolve before the current Chain",
          path: ["chains", index, "resolutionStatus"],
        });
      }
    });
  }
});

export type Chain = z.infer<typeof chainSchema>;
/** Preserve the paid continuation for activation checks. Only resolution consumers use this view. */
export function resolutionContinuation(link: Chain): PendingEffectResolution {
  const { continuation, redirectedTarget } = link;
  if (!redirectedTarget) return continuation;
  return { ...continuation, targetsById: [{ targetId: continuation.targetsById[0]!.targetId, targets: [redirectedTarget] }] };
}

export type ChainLifecycle = z.infer<typeof chainLifecycleSchema>;

function sameEventReference(
  left: z.infer<typeof timingEventReferenceSchema>,
  right: z.infer<typeof timingEventReferenceSchema>,
): boolean {
  return left.timingPointId === right.timingPointId &&
    left.eventGroupId === right.eventGroupId &&
    left.eventId === right.eventId;
}

export type ChainReference = z.infer<typeof chainReferenceSchema>;

export function validateChainResolvedNegation(
  event: { sequenceId: string; chainNumber: number; outcome: string; fieldNegation?: z.infer<typeof fieldNegationSchema> | undefined;
    targetNegation?: z.infer<typeof targetNegationSchema> | undefined; counterNegation?: CounterNegation | undefined; negationSource?: ChainReference | undefined },
  refinement: z.RefinementCtx,
): void {
  const sources = [event.negationSource, event.counterNegation, event.fieldNegation, event.targetNegation].filter(Boolean);
  if (sources.length !== (event.outcome === "effect_negated" ? 1 : 0) ||
      (event.negationSource !== undefined && (event.negationSource.sequenceId !== event.sequenceId ||
        event.negationSource.chainNumber !== event.chainNumber + 1))) {
    refinement.addIssue({ code: "custom", message: "Negated outcome requires exactly one valid negation source", path: ["negationSource"] });
  }
}


/** A rejected card activation still occupies storage, but no longer qualifies as a field card. */
export function isNegatedCardActivationSource(lifecycle: ChainLifecycle | undefined, object: CardObjectId): boolean {
  return lifecycle !== undefined && lifecycle.status !== "idle" && lifecycle.chains.some(chain =>
    chain.activationNegation !== undefined && chain.continuation.effectType !== "monster" &&
    chain.continuation.activationKind === "card_activation" && isSameCardObject(chain.continuation.sourceCard, object));
}
