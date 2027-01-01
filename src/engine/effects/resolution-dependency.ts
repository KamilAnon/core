import type { ResolutionAction } from "../../domain/card.js";
import type { EffectResolutionResult } from "../../domain/effect-resolution-result.js";

export function satisfiesDependency(
  guard: NonNullable<ResolutionAction["requires"]>, result: EffectResolutionResult | undefined, sourceId?: number,
): boolean {
  if (!result?.succeeded) return false;
  switch (guard.type) {
    case "action_succeeded": return true;
    case "die_result": return result.dieFace !== undefined && guard.faces.includes(result.dieFace);
    case "discarded_different_name": return result.discardedCardId !== undefined && result.discardedCardId !== sourceId;
  }
}

export function usesSkippedSelection(action: ResolutionAction, skipped: ReadonlySet<number>): boolean {
  return "source" in action && action.source.type === "selection" && skipped.has(action.source.selectionID) ||
    action.actionType === "send_to_grave" && action.source.type === "deck_top" &&
    action.source.player?.type === "player_selection" && skipped.has(action.source.player.selectionID) ||
    action.actionType === "selection" && action.selection.type === "choose_cards" &&
    action.selection.candidateWindow?.type === "deck_top" && skipped.has(action.selection.candidateWindow.countSelectionID);
}

// References are ordered by the IR. Follow the same skips as resolution when
// a random outcome does not match its guard.
export function randomDependentResults(actions: readonly ResolutionAction[]): ReadonlySet<string> {
  const results = new Set<string>();
  const selections = new Set<number>();
  for (const action of actions) {
    if (action.requires?.type !== "discarded_different_name" && action.requires?.type !== "die_result" &&
        !(action.requires && results.has(action.requires.resultID)) &&
        !usesSkippedSelection(action, selections)) continue;
    if (action.actionType === "selection" && "selectionID" in action.selection)
      selections.add(action.selection.selectionID);
    if ("resultID" in action && action.resultID !== undefined) results.add(action.resultID);
  }
  return results;
}
