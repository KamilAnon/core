import { z } from "zod";

export const shuffleModeSchema = z.enum(["randomized", "identity"]);
export type ShuffleMode = z.infer<typeof shuffleModeSchema>;

export const gameOptionsSchema = z.strictObject({
  shuffleMode: shuffleModeSchema,
});
export type GameOptions = z.infer<typeof gameOptionsSchema>;

export const DEFAULT_GAME_OPTIONS: GameOptions = { shuffleMode: "randomized" };

/** Legacy states omit gameOptions and use the pre-option randomized shuffle behavior. */
export function getGameOptions(gameOptions: GameOptions | undefined): GameOptions {
  return gameOptions ?? DEFAULT_GAME_OPTIONS;
}
