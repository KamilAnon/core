import { spellEffectForActivation, type ActivatedMonsterEffect } from "../../domain/card.js";
import { isSameCardObject } from "../../domain/card-object.js";
import type { Chain, ChainReference } from "../../domain/chain.js";
import { locateMonsterObject } from "../../domain/monster-zones.js";
import type { CardInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import { bindActivatedEffect } from "../activated-effect-binding.js";
import { currentLevel, leveledMonster } from "../materials/level.js";
import { directResponse } from "../responded-source.js";
import type { RuleContext } from "../rules/context.js";
import { getTargetCandidates } from "./target.js";

/** Use the original player's targeting rules, including exclusions, costs and protections. */
function replacement(context: RuleContext, state: PlayingGameState, link: Chain, source: CardInstance) {
  const binding = bindActivatedEffect(context.cardsById, link);
  if (binding.singleTarget?.zone !== "monster_zone") return;
  const pending = link.continuation;
  const definition = context.cardsById.get(pending.effectDefinitionId);
  const effect = definition?.cardType === "spell" && pending.completionStrategy === "resolve_equip_spell"
    ? spellEffectForActivation(definition, pending.effectId) : binding.member;
  const { targetId } = binding.singleTarget;
  const selection = effect?.activation.find(a => a.selection.target.targetID === targetId)?.selection;
  const host = locateMonsterObject(state.players, source);
  if (!selection || !host || host.monster.position === "face_down_defense") return;
  const cost = selection.target.sameLevelAsHandCostID;
  if (cost !== undefined) {
    const paid = pending.effectType === "monster" && pending.paidCards?.find(c => c.costID === cost);
    const sent = paid && leveledMonster(context, paid.card);
    const candidate = leveledMonster(context, host.monster);
    if (!sent || !candidate || currentLevel(host.monster, candidate.level) !== sent.level) return;
  }
  if (!getTargetCandidates(context, state, pending.activatingPlayerId, selection, pending.sourceCard, effect)
      .some(c => isSameCardObject(c.card, source))) return;
  return { card: source, zone: "monster_zone" as const, playerId: host.playerId, zoneIndex: host.zoneIndex };
}

export function canRedirectTarget(context: RuleContext, state: PlayingGameState, player: PlayerId,
  source: CardInstance, effect: ActivatedMonsterEffect) {
  for (const segment of effect.resolution) for (const action of segment.actions) {
    if (action.actionType !== "redirect_single_target_to_self") continue;
    const top = state.chainLifecycle?.status === "chain_building" && state.chainLifecycle.chains.at(-1);
    if (!top || state.battleStep === "damage") return false;
    const original = top.continuation.targetsById[0]?.targets[0];
    if (!original || original.playerId !== player || original.zone !== "monster_zone" ||
        isSameCardObject(original.card, source)) return false;
    const host = locateMonsterObject(state.players, original.card);
    if (!host || host.playerId !== player || host.monster.position === "face_down_defense" ||
        action.fieldId && !context.cardsById.get(original.card.definitionId)?.cardFields?.includes(action.fieldId) ||
        !replacement(context, state, top, source)) return false;
  }
  return true;
}

export function redirectTarget(context: RuleContext, state: PlayingGameState, current?: ChainReference): PlayingGameState | undefined {
  const { lifecycle, current: response, prior } = directResponse(state, current);
  const redirectedTarget = replacement(context, state, prior, response.continuation.sourceCard);
  if (!redirectedTarget) return;
  return { ...state, chainLifecycle: { ...lifecycle, chains: lifecycle.chains.map(link =>
    link === prior ? { ...link, redirectedTarget } : link) } };
}
