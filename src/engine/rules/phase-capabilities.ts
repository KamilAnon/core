import type { GamePhase } from "../../domain/state.js";

export type OrdinaryPhaseAction = "summon" | "change_position" | "activate_spell" | "ignition_effect" | "attack";

const capabilities: Readonly<Record<GamePhase, ReadonlySet<OrdinaryPhaseAction>>> = {
  draw: new Set(),
  standby: new Set(),
  main1: new Set(["summon", "change_position", "activate_spell", "ignition_effect"]),
  battle: new Set(["attack"]),
  main2: new Set(["summon", "change_position", "activate_spell", "ignition_effect"]),
  end: new Set(),
};

export function phaseAllows(phase: GamePhase, action: OrdinaryPhaseAction): boolean {
  return capabilities[phase].has(action);
}
