import type { PlayingGameState } from "./state.js";
import type { DamageContinuation } from "./damage-step.js";
export function sameDamageResume(resume: { declaration: DamageContinuation["declaration"]; timing: DamageContinuation["timing"] } | undefined,
  damage: DamageContinuation | undefined): boolean {
  return resume === undefined ? damage === undefined : damage !== undefined && resume.timing === damage.timing &&
    resume.declaration.timingPointId === damage.declaration.timingPointId &&
    resume.declaration.eventGroupId === damage.declaration.eventGroupId && resume.declaration.eventId === damage.declaration.eventId;
}
export function assertDamageStateBindings(state: { [K in "battleContinuation" | "chainLifecycle" | "quickTiming" | "pendingEffectResolution"]?: PlayingGameState[K] | undefined }): void {
  const damage = state.battleContinuation;
  const chain = state.chainLifecycle;
  const resumes = [
    ...(state.quickTiming === undefined ? [] : [state.quickTiming.window.damageResume]),
    ...(state.pendingEffectResolution === undefined ? [] : [state.pendingEffectResolution.damageResume]),
    ...(chain === undefined || chain.status === "idle" ? [] : [chain.window.damageResume, chain.resumeState.damageResume, ...chain.chains.map(c => c.continuation.damageResume)]),
  ];
  if (resumes.some(resume => !sameDamageResume(resume, damage))) throw new Error("Active references must preserve exact damage timing");
}
