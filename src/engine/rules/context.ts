import type { ProgressionScope } from "../../domain/battle-step.js";
import { normalizeExecutionOptions, type ExecutionOptions } from "../../domain/execution-options.js";
import type { CardDefinition } from "../../domain/card.js";
import type { PlayerInput } from "../../domain/input.js";
import type { Ruleset } from "../../domain/ruleset.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";

export interface MandatoryPhaseProcessingRule {
  readonly id: string;
  readonly scope: ProgressionScope;
  hasObligation(state: PlayingGameState, playerId: PlayerId): boolean;
  enumerateActions(state: PlayingGameState, playerId: PlayerId): readonly PlayerInput[];
}

export interface RuleContext {
  /** Scoped to one replay-enabled transition, keyed by segment groups or committed points. */
  readonly replay?: WeakMap<object, import("../../domain/state.js").GameState>;
  readonly cardsById: ReadonlyMap<CardDefinition["id"], CardDefinition>;
  readonly ruleset: Ruleset;
  /** Scoped to one resolving effect. Later card selections do not become targets. */
  readonly fieldSpellTrapImmunity?: (card: import("../../domain/card-object.js").CardObjectId) => boolean;
  readonly opponentMonsterTargeting?: (card: import("../../domain/card-object.js").CardObjectId) => "targeted" | "untargeted" | undefined;
  /** Only set while rebuilding the target choices for an irrevocably paid activation. */
  readonly paidTargetSource?: string;
  readonly flipChoices?: readonly import("../../domain/card-object.js").CardObjectId[];
  readonly counterReplacementAnswers?: readonly import("../../domain/input.js").CounterReplacementAnswer[];
  /** Identities still hidden while testing a prospective payment. */
  readonly hiddenPaymentCards?: ReadonlySet<string>;
  readonly executionOptions?: ExecutionOptions;
  /** Internal registration seam for non-Chain mandatory phase processing. */
  readonly mandatoryPhaseProcessingRules?: readonly MandatoryPhaseProcessingRule[];
}

/** A fresh context for this call, leaving factory configuration untouched. */
export function withExecutionOptions(context: RuleContext, options?: ExecutionOptions): RuleContext {
  return { ...context, executionOptions: normalizeExecutionOptions(options) };
}
