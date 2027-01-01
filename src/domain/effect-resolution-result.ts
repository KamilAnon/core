import type { CardObjectId } from "./card-object.js";
import type { ChainReference } from "./chain.js";
import type { CardInState } from "./card-filter.js";
import type { CardInstance, PlayerId } from "./state.js";
import type { StatAmounts } from "./stat-result.js";
export type EffectResolutionResult =
  | { readonly succeeded: false }
  | { readonly succeeded: true;
    readonly summonedMonster?: CardObjectId;
    readonly sentFrom?: CardObjectId;
    readonly dieFace?: number;
    readonly confirmedCount?: number;
    readonly returnedToHandCounts?: Readonly<Record<PlayerId, number>>;
    readonly discardCounts?: Readonly<Record<PlayerId, number>>;
    readonly destroyedByController?: Readonly<Record<PlayerId, number>>;
    readonly destroyedCount?: number;
    /** Original identities from the same destruction batch as destroyedCount. */
    readonly destroyedCardIds?: ReadonlySet<CardInstance["definitionId"]>;
    readonly destroyedAtkTotal?: number;
    readonly removedCounters?: number;
    readonly statAmounts?: StatAmounts;
    /** Definition identity of the card actually discarded, independent of its later zone. */
    readonly discardedCardId?: CardInstance["definitionId"];
    readonly negatedActivation?: {
      readonly reference: ChainReference; readonly source: CardInState;
    };
    readonly banishedLevelSum?: number;
    readonly movedCardAtk?: number; };
