import { indexCardDefinitions } from "../domain/card-index.js";
import type { ExecutionOptions } from "../domain/execution-options.js";
import { isInitialExtraDeckMonster, type CardDatabase } from "../domain/card.js";
import {
  parseDeckConfiguration,
  type DeckConfiguration,
} from "../domain/deck.js";
import type {
  MonsterZone,
  PlayerId,
  PlayerState,
  PlayingGameState,
  SpellTrapZone,
} from "../domain/state.js";
import type { GameTimeline } from "../domain/timeline.js";
import type { PlayingDuelState } from "../domain/duel-state.js";
import { assertValidDuel } from "./snapshot-validation.js";
import type { Ruleset } from "../domain/ruleset.js";
import { initializeRandomState } from "../domain/random-state.js";
import type { ShuffleMode } from "../domain/game-options.js";
import { drawCards } from "./draw.js";
import { shuffleDeck } from "./deck-shuffle.js";
import {
  commitTimingPointDrafts,
  createEventGroup,
  createRuleTimingBuilder,
  mergeSimultaneousGroups,
} from "./timeline.js";

const emptyMainMonsterZone = (slots: number): MonsterZone => Array.from({ length: slots }, () => null);
const emptySpellTrapZone = (slots: number): SpellTrapZone =>
  Array.from({ length: slots }, () => null);

export type GameSetupResult = PlayingDuelState;

export interface GameSetupOptions {
  readonly ruleset: Ruleset;
  readonly randomSeed: number;
  /** Omitted only by legacy callers and interpreted as randomized shuffling. */
  readonly shuffleMode?: ShuffleMode;
}

export function createInitialGame(
  cardDatabase: CardDatabase,
  deck0Input: DeckConfiguration,
  deck1Input: DeckConfiguration,
  options: GameSetupOptions,
  executionOptions?: ExecutionOptions,
): GameSetupResult {
  const { ruleset, randomSeed, shuffleMode = "randomized" } = options;
  const deck0 = parseDeckConfiguration(deck0Input, ruleset);
  const deck1 = parseDeckConfiguration(deck1Input, ruleset);
  const cardsById = indexCardDefinitions(cardDatabase);
  assertLegalDeckConfiguration(deck0, 0, cardsById);
  assertLegalDeckConfiguration(deck1, 1, cardsById);

  const player0 = createDeckPlayer(0, deck0, ruleset);
  const player1 = createDeckPlayer(1, deck1, ruleset);
  const initialShuffleCause = { source: "setup", setupType: "initial_shuffle" } as const;
  const initialDrawCause = { source: "setup", setupType: "initial_draw" } as const;
  const initialPlayers = { 0: player0, 1: player1 } as const;
  const initialState: PlayingGameState = {
    status: "playing",
    ruleset: { id: ruleset.id, version: ruleset.version },
    gameOptions: { shuffleMode },
    players: initialPlayers,
    randomState: initializeRandomState(randomSeed),
    activePlayerId: 0,
    priorityPlayerId: 0,
    pendingProgression: null,
    turnNumber: 1,
    phase: "draw",
    phaseLifecycle: "open",
    hasSummonedThisTurn: false,
    summonedMonsterIdsThisTurn: [],
    attackedMonsterIds: [],
    positionChangedMonsterIdsThisTurn: [],
    sourceObjectTurnUsages: [],
    cardNameEffectTurnUsages: [],
    cardNameCardActivationTurnUsages: [],
    phaseTriggerUsages: [],
    completedActionCount: 0,
  };
  const player0Shuffle = shuffleDeck(initialState, 0, initialShuffleCause);
  const player1Shuffle = shuffleDeck(player0Shuffle.value, 1, initialShuffleCause);
  const player0Draw = drawCards(
    player1Shuffle.value.players,
    0,
    ruleset.deck.initialHandSize,
    initialDrawCause,
    "rule",
  );
  const player1Draw = drawCards(player0Draw.value, 1, ruleset.deck.initialHandSize, initialDrawCause, "rule");
  const playersAfterInitialDraw = player1Draw.value;
  const firstTurnDraw = ruleset.turn.draw.startingPlayerDrawsOnFirstTurn &&
      ruleset.turn.draw.cardsPerTurn > 0
    ? drawCards(
      playersAfterInitialDraw,
      0,
      ruleset.turn.draw.cardsPerTurn,
      { source: "rule", rule: "turn_start_draw", playerId: 0, turnNumber: 1 },
      "rule",
    )
    : null;
  const state: PlayingGameState = {
    ...player1Shuffle.value,
    players: firstTurnDraw?.value ?? playersAfterInitialDraw,
  };
  const builder = createRuleTimingBuilder();
  builder.appendOperation(player0Shuffle);
  builder.appendOperation(player1Shuffle);
  builder.closeTimingPoint("setup_initial_shuffle_completed");
  builder.appendEventGroup(mergeSimultaneousGroups(player0Draw.eventGroups[0]!, player1Draw.eventGroups[0]!));
  builder.appendEventGroup(mergeSimultaneousGroups(player0Draw.eventGroups[1]!, player1Draw.eventGroups[1]!));
  builder.closeTimingPoint("setup_initial_draw_completed");
  builder.appendEventGroup(createEventGroup([{
      type: "turn_started",
      cause: { source: "setup", setupType: "game_start" },
      previousPlayerId: 1,
      playerId: 0,
      turnNumber: 1,
      phase: "draw",
    }]));
  builder.closeTimingPoint("turn_started");
  builder.appendEventGroup(createEventGroup([{
      type: "phase_started",
      cause: { source: "setup", setupType: "game_start" },
      playerId: 0,
      phase: "draw",
    }]));
  builder.closeTimingPoint("phase_started");
  if (firstTurnDraw !== null) {
    builder.appendOperation(firstTurnDraw);
    builder.closeTimingPoint("phase_automatic_processing_step_completed");
  }
  builder.appendEventGroup(createEventGroup([{
      type: "phase_automatic_processed",
      cause: { source: "rule", rule: "phase_automatic_processing", playerId: 0, turnNumber: 1 },
      playerId: 0,
      phase: "draw",
      outcome: firstTurnDraw === null ? "skipped" : "completed",
      reason: firstTurnDraw === null ? "first_turn_no_draw" : "draw_completed",
    }]));
  builder.closeTimingPoint("phase_automatic_processing_completed");
  const drafts = builder.takeClosedTimingPoints();
  const emptyTimeline: GameTimeline = { schemaVersion: 4, timingPoints: [] };
  const duel: GameSetupResult = {
    state,
    timeline: {
      schemaVersion: 4,
      timingPoints: commitTimingPointDrafts(emptyTimeline, drafts),
    },
  };
  if (executionOptions?.fullValidation) assertValidDuel({ cardsById, ruleset }, duel);
  return duel;
}

function createDeckPlayer(
  playerId: PlayerId,
  deck: DeckConfiguration,
  ruleset: Ruleset,
): PlayerState {
  return {
    id: playerId,
    lifePoints: 8000,
    currentInfluences: [],
    deck: deck.main.map((definitionId, index) => ({
      instanceId: `player-${playerId}-card-${index + 1}`,
      zoneVersion: 0,
      definitionId,
      ownerId: playerId,
    })),
    extraDeck: deck.extra.map((definitionId, index) => ({
      card: {
        instanceId: `player-${playerId}-extra-card-${index + 1}`,
        zoneVersion: 0,
        definitionId,
        ownerId: playerId,
      },
      presentation: "face_down",
    })),
    hand: [],
    monsterZone: emptyMainMonsterZone(ruleset.zones.monster.slots),
    spellTrapZone: emptySpellTrapZone(ruleset.zones.spellTrap.slots),
    fieldZone: null,
    graveyard: [],
    banishedCards: [],
  };
}

export function assertLegalDeckConfiguration(
  deck: DeckConfiguration,
  playerId: PlayerId,
  cardsById: ReadonlyMap<CardDatabase[number]["id"], CardDatabase[number]>,
): void {
  for (const [section, definitionIds] of [["main", deck.main], ["extra", deck.extra]] as const) {
    for (const definitionId of definitionIds) {
      const definition = cardsById.get(definitionId);
      if (definition === undefined) {
        throw new Error(`deck${playerId}.${section} references unknown card id: ${definitionId}`);
      }
      if (definition.cardType === "monster" && definition.token)
        throw new Error("Tokens cannot be included in decks");
      const isExtraDeckMonster = definition.cardType === "monster" &&
        isInitialExtraDeckMonster(definition);
      if (section === "main" && isExtraDeckMonster) {
        throw new Error(`deck${playerId}.main cannot contain Extra Deck Monster id: ${definitionId}`);
      }
      if (section === "extra" && !isExtraDeckMonster) {
        throw new Error(`deck${playerId}.extra can only contain Extra Deck Monsters; found id: ${definitionId}`);
      }
    }
  }
}
