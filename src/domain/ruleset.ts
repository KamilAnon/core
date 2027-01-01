import { z } from "zod";

export const rulesetPhaseSchema = z.enum(["draw", "standby", "main1", "battle", "main2", "end"]);
export type RulesetPhase = z.infer<typeof rulesetPhaseSchema>;

const turnStructureSchema = z.strictObject({
  phases: z.array(rulesetPhaseSchema).min(1),
  firstTurn: z.strictObject({
    skippedPhases: z.array(rulesetPhaseSchema),
  }),
  draw: z.strictObject({
    phase: rulesetPhaseSchema,
    cardsPerTurn: z.number().int().nonnegative(),
    startingPlayerDrawsOnFirstTurn: z.boolean(),
  }),
  endTurn: z.strictObject({
    allowedFrom: z.array(rulesetPhaseSchema).min(1),
    destination: rulesetPhaseSchema,
  }),
});

export const rulesetSchema = z.strictObject({
  id: z.string().min(1),
  description: z.string().min(1),
  version: z.number().int().positive(),
  zones: z.strictObject({
    monster: z.strictObject({
      // Main slots only. Addresses 5 and 6 are reserved on a five-slot field.
      slots: z.number().int().positive().max(5),
    }),
    spellTrap: z.strictObject({
      slots: z.number().int().positive(),
    }),
  }),
  normalSummon: z.strictObject({
    perTurn: z.union([z.literal(1), z.literal("unlimited")]),
  }),
  handLimit: z.number().int().nonnegative(),
  turn: turnStructureSchema,
  deck: z.strictObject({
    main: z.strictObject({
      minCards: z.number().int().positive(),
      maxCards: z.number().int().positive(),
    }),
    extra: z.strictObject({
      minCards: z.number().int().nonnegative(),
      maxCards: z.number().int().nonnegative(),
    }),
    initialHandSize: z.number().int().nonnegative(),
  }),
}).superRefine((ruleset, context) => {
  if (ruleset.deck.main.minCards > ruleset.deck.main.maxCards) {
    context.addIssue({
      code: "custom",
      message: "Minimum main-deck size must not exceed maximum main-deck size",
      path: ["deck", "main", "minCards"],
    });
  }
  if (ruleset.deck.initialHandSize > ruleset.deck.main.minCards) {
    context.addIssue({
      code: "custom",
      message: "Initial hand size must not exceed minimum main-deck size",
      path: ["deck", "initialHandSize"],
    });
  }
  if (ruleset.deck.extra.minCards > ruleset.deck.extra.maxCards) {
    context.addIssue({
      code: "custom",
      message: "Minimum extra-deck size must not exceed maximum extra-deck size",
      path: ["deck", "extra", "minCards"],
    });
  }
  if (new Set(ruleset.turn.phases).size !== ruleset.turn.phases.length) {
    context.addIssue({ code: "custom", message: "Turn phases must be unique", path: ["turn", "phases"] });
  }
  for (const [index, phase] of ruleset.turn.firstTurn.skippedPhases.entries()) {
    if (!ruleset.turn.phases.includes(phase)) {
      context.addIssue({ code: "custom", message: "Skipped phase must belong to the turn", path: ["turn", "firstTurn", "skippedPhases", index] });
    }
  }
  if (new Set(ruleset.turn.firstTurn.skippedPhases).size !== ruleset.turn.firstTurn.skippedPhases.length) {
    context.addIssue({ code: "custom", message: "First-turn skipped phases must be unique", path: ["turn", "firstTurn", "skippedPhases"] });
  }
  if (ruleset.turn.phases[0] !== ruleset.turn.draw.phase) {
    context.addIssue({ code: "custom", message: "The configured draw phase must start the turn", path: ["turn", "draw", "phase"] });
  }
  if (ruleset.turn.phases.at(-1) !== ruleset.turn.endTurn.destination) {
    context.addIssue({ code: "custom", message: "The EndTurn destination must finish the turn", path: ["turn", "endTurn", "destination"] });
  }
  for (const [index, phase] of ruleset.turn.endTurn.allowedFrom.entries()) {
    if (!ruleset.turn.phases.includes(phase) || phase === ruleset.turn.endTurn.destination) {
      context.addIssue({ code: "custom", message: "EndTurn source must be a non-destination turn phase", path: ["turn", "endTurn", "allowedFrom", index] });
    }
  }
});

export type Ruleset = z.infer<typeof rulesetSchema>;

export const fiveMonsterZoneRuleset: Ruleset = rulesetSchema.parse({
  id: "001-five-monster-zones",
  description: "Standard five-zone rules. Each player may Normal Summon once per turn. The Main Deck must contain 40 to 60 cards.",
  version: 1,
  zones: { monster: { slots: 5 }, spellTrap: { slots: 5 } },
  normalSummon: { perTurn: 1 },
  handLimit: 6,
  turn: {
    phases: ["draw", "standby", "main1", "battle", "main2", "end"],
    firstTurn: { skippedPhases: ["battle", "main2"] },
    draw: { phase: "draw", cardsPerTurn: 1, startingPlayerDrawsOnFirstTurn: false },
    endTurn: { allowedFrom: ["main1"], destination: "end" },
  },
  deck: {
    main: { minCards: 40, maxCards: 60 },
    extra: { minCards: 0, maxCards: 15 },
    initialHandSize: 5,
  },
});
