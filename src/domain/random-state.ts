import { z } from "zod";

export const RANDOM_ALGORITHM = "mulberry32-v1" as const;
export const UINT32_MAX = 0xffff_ffff;
export const UINT32_RANGE = 0x1_0000_0000;

export interface RandomState {
  readonly algorithm: typeof RANDOM_ALGORITHM;
  readonly state: number;
}

export interface RandomStep {
  readonly value: number;
  readonly randomState: RandomState;
}

const uint32Schema = z.number().int().min(0).max(UINT32_MAX);

export const randomStateSchema: z.ZodType<RandomState> = z.strictObject({
  algorithm: z.literal(RANDOM_ALGORITHM),
  state: uint32Schema,
});

export function initializeRandomState(seed: number): RandomState {
  return randomStateSchema.parse({ algorithm: RANDOM_ALGORITHM, state: seed });
}

/** Advances the versioned Mulberry32 stream and returns one unsigned 32-bit value. */
export function nextRandomUint32(randomState: RandomState): RandomStep {
  const current = randomStateSchema.parse(randomState);
  const nextState = (current.state + 0x6d2b_79f5) >>> 0;
  let mixed = nextState;
  mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
  mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
  return {
    value: (mixed ^ (mixed >>> 14)) >>> 0,
    randomState: { algorithm: RANDOM_ALGORITHM, state: nextState },
  };
}

/** Returns an unbiased integer in [0, maxExclusive), consuming as many draws as needed. */
export function nextRandomInteger(
  randomState: RandomState,
  maxExclusive: number,
): RandomStep {
  if (!Number.isInteger(maxExclusive) || maxExclusive < 1 || maxExclusive > UINT32_RANGE) {
    throw new RangeError(`Random upper bound must be an integer between 1 and ${UINT32_RANGE}`);
  }

  const acceptanceLimit = Math.floor(UINT32_RANGE / maxExclusive) * maxExclusive;
  let current = randomStateSchema.parse(randomState);
  while (true) {
    const step = nextRandomUint32(current);
    current = step.randomState;
    if (step.value < acceptanceLimit) {
      return { value: step.value % maxExclusive, randomState: current };
    }
  }
}
