import type { PlayerId } from "./state.js";

export type VisibilityZone =
  | "deck"
  | "extra_deck"
  | "hand"
  | "monster_zone"
  | "spell_trap_zone"
  | "field_zone"
  | "graveyard"
  | "banished";

export type CardPresentation = "face_up" | "face_down" | "not_applicable";

export type EffectDisclosure =
  | { readonly type: "default" }
  | { readonly type: "public" }
  | { readonly type: "selecting_player_only"; readonly selectingPlayerId: PlayerId };

export interface CardVisibilityContext {
  readonly viewerId: PlayerId;
  /** Player whose zone contains the card; this may differ from its owner. */
  readonly relatedPlayerId: PlayerId;
  readonly zone: VisibilityZone;
  readonly presentation: CardPresentation;
  readonly disclosure: EffectDisclosure;
}

export type CardVisibility = "visible" | "hidden";
export type PlayerActionAccess = "allowed" | "forbidden";

/**
 * The single policy boundary for disclosing a card identity in state or events.
 * Callers provide effect disclosure explicitly instead of inferring it from a move.
 */
export function getCardVisibility(context: CardVisibilityContext): CardVisibility {
  if (context.disclosure.type === "public") return "visible";
  if (context.disclosure.type === "selecting_player_only") {
    return context.viewerId === context.disclosure.selectingPlayerId
      ? "visible"
      : "hidden";
  }

  if (context.zone === "graveyard") return "visible";
  if (context.zone === "deck") return "hidden";
  if (context.zone === "hand") {
    return context.viewerId === context.relatedPlayerId ? "visible" : "hidden";
  }
  if (context.presentation === "face_down") {
    return context.viewerId === context.relatedPlayerId ? "visible" : "hidden";
  }
  return "visible";
}

/** Only the current actor may cross the application boundary to private inputs. */
export function getPlayerActionAccess(
  viewerId: PlayerId,
  activePlayerId: PlayerId | null,
): PlayerActionAccess {
  return viewerId === activePlayerId ? "allowed" : "forbidden";
}

/** Monster-effect targets use string keys in player actions. Escape visible IDs in the reserved namespace. */
const monsterTargetPrefix = "@monster:";
const reservedTargetPrefix = new RegExp("^" + monsterTargetPrefix);
export function visibleMonsterTargetKey(instanceId: string): string {
  // Double only the leading wire delimiter, leaving the opaque payload intact.
  return instanceId.replace(reservedTargetPrefix, "$&$&");
}

export function hiddenMonsterTargetKey(playerId: PlayerId, zoneIndex: number,
  zone: "monster_zone" | "spell_trap_zone" | "field_zone" = "monster_zone"): string {
  const prefix = zone === "monster_zone" ? "" : zone + ":";
  return monsterTargetPrefix + prefix + playerId + ":" + zoneIndex;
}

export function readMonsterTargetKey(key: string) {
  if (!key.startsWith(monsterTargetPrefix)) return key;
  const value = key.slice(monsterTargetPrefix.length);
  if (value.startsWith(monsterTargetPrefix)) return value;
  const zone = value.startsWith("spell_trap_zone:") ? "spell_trap_zone"
    : value.startsWith("field_zone:") ? "field_zone" : "monster_zone";
  const slot = zone === "monster_zone" ? value : value.slice(zone.length + 1);
  const match = /^([01]):(0|[1-9][0-9]*)$/.exec(slot);
  if (!match || !Number.isSafeInteger(Number(match[2]))) return;
  return { playerId: match[1] === "0" ? 0 : 1, zone, zoneIndex: Number(match[2]) } as const;
}
