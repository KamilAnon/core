import { z } from "zod";
import {
  effectCardReferenceSchema, effectPlayerReferenceSchema,
  dieResultSchema, discardedDifferentNameSchema, effectResolutionDependencySchema, effectResolutionResultIdSchema,
} from "./effect-ir-primitives.js";

const referenceIdSchema = z.number().int().nonnegative();
const pathSchema = z.array(z.union([z.string(), referenceIdSchema])).readonly();
const selectionDeclarationSchema = z.strictObject({
  kind: z.enum(["card_selection", "player_selection", "number_selection"]),
  selectionID: referenceIdSchema,
}).readonly();
const referenceUseSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("card"), reference: effectCardReferenceSchema, path: pathSchema }),
  z.strictObject({ kind: z.literal("player"), reference: effectPlayerReferenceSchema, path: pathSchema }),
  z.strictObject({
    kind: z.literal("number"), reference: z.strictObject({ selectionID: referenceIdSchema }), path: pathSchema,
  }),
  z.strictObject({ kind: z.literal("follow_up"), reference: z.strictObject({ selectionID: referenceIdSchema }), path: pathSchema }),
  z.strictObject({ kind: z.literal("destruction"), reference: z.strictObject({ resultID: effectResolutionResultIdSchema }), path: pathSchema }),
  z.strictObject({ kind: z.literal("card_property"), reference: z.strictObject({ resultID: effectResolutionResultIdSchema }), path: pathSchema }),
  z.strictObject({ kind: z.literal("negated_activation"), reference: z.strictObject({ resultID: effectResolutionResultIdSchema }), path: pathSchema }),
  z.strictObject({ kind: z.literal("die_result"), reference: dieResultSchema, path: pathSchema }),
  z.strictObject({ kind: z.literal("discarded_card"), reference: discardedDifferentNameSchema, path: pathSchema }),
  z.strictObject({ kind: z.literal("discard_counts"), reference: effectResolutionDependencySchema, path: pathSchema }),
  z.strictObject({ kind: z.literal("success"), reference: effectResolutionDependencySchema, path: pathSchema }),
]);
const referenceNodeSchema = z.strictObject({
  selectionDeclaration: selectionDeclarationSchema.optional(),
  resultID: effectResolutionResultIdSchema.optional(),
  resultKind: z.enum(["die_result", "negated_activation", "discarded_card", "discard_counts", "destruction"]).optional(),
  uses: z.array(referenceUseSchema).readonly(),
}).readonly();

/** Schema relationships only; not a second executable effect IR. */
export const effectIrReferencesSchema = z.strictObject({
  activationTargets: z.array(z.strictObject({ targetID: referenceIdSchema }).readonly()).readonly(),
  resolutionSegments: z.array(z.strictObject({
    actions: z.array(referenceNodeSchema).min(1).readonly(),
  }).readonly()).readonly(),
}).readonly();
export type EffectIrReferences = z.infer<typeof effectIrReferencesSchema>;
export type EffectIrReferencePath = readonly (string | number)[];
export interface EffectIrReferenceIssue {
  readonly code: "duplicate_id" | "missing_reference" | "wrong_reference_kind" | "reference_not_earlier" | "reference_not_later";
  readonly namespace: "target" | "selection" | "result";
  readonly id: number | string;
  readonly path: EffectIrReferencePath;
  readonly producerPath?: EffectIrReferencePath;
  readonly segmentIndex?: number;
  readonly actionIndex?: number;
}

type Namespace = EffectIrReferenceIssue["namespace"];
type ProducerKind = "target" | "card_selection" | "player_selection" | "number_selection" | "result" | "die_result" | "negated_activation" | "discarded_card" | "discard_counts" | "destruction";
interface Producer {
  readonly namespace: Namespace;
  readonly id: number | string;
  readonly kind: ProducerKind;
  readonly path: EffectIrReferencePath;
  readonly segmentIndex?: number;
  readonly actionIndex?: number;
}
const producerKey = (namespace: Namespace, id: number | string): string => `${namespace}:${id}`;

/** Accepts schema-validated input; reports relations without reading game state or actual outcomes. */
export function validateEffectIrReferences(input: EffectIrReferences): readonly EffectIrReferenceIssue[] {
  const producers = new Map<string, Producer>();
  const issues: EffectIrReferenceIssue[] = [];
  const targetDeclarations = input.activationTargets.map(({ targetID }, index): Producer => ({
    namespace: "target", id: targetID, kind: "target", path: ["activationTargets", index, "targetID"],
  }));
  const actionDeclarations = input.resolutionSegments.map(({ actions }, segmentIndex) =>
    actions.map((action, actionIndex) => {
      const path = ["resolutionSegments", segmentIndex, "actions", actionIndex];
      const declarations: Producer[] = [];
      if (action.selectionDeclaration !== undefined) declarations.push({
        namespace: "selection", id: action.selectionDeclaration.selectionID,
        kind: action.selectionDeclaration.kind,
        path: [...path, "selectionDeclaration", "selectionID"], segmentIndex, actionIndex,
      });
      if (action.resultID !== undefined) declarations.push({
        namespace: "result", id: action.resultID, kind: action.resultKind ?? "result",
        path: [...path, "resultID"], segmentIndex, actionIndex,
      });
      return declarations;
    }),
  );
  // Collect all producers first to distinguish dangling references from forward references.
  for (const declaration of [...targetDeclarations, ...actionDeclarations.flat(2)]) {
    const key = producerKey(declaration.namespace, declaration.id);
    if (!producers.has(key)) producers.set(key, declaration);
  }
  function checkDuplicate(declaration: Producer): void {
    const first = producers.get(producerKey(declaration.namespace, declaration.id))!;
    if (first === declaration) return;
    issues.push({
      code: "duplicate_id", namespace: declaration.namespace, id: declaration.id,
      path: declaration.path, producerPath: first.path,
      ...(declaration.segmentIndex === undefined ? {} : {
        segmentIndex: declaration.segmentIndex, actionIndex: declaration.actionIndex,
      }),
    });
  }
  targetDeclarations.forEach(checkDuplicate);
  input.resolutionSegments.forEach(({ actions }, segmentIndex) => {
    actions.forEach((action, actionIndex) => {
      actionDeclarations[segmentIndex]![actionIndex]!.forEach(checkDuplicate);
      for (const use of action.uses) {
        let namespace: Namespace;
        let id: number | string;
        let kind: ProducerKind;
        switch (use.kind) {
          case "card":
            if ((use.reference.type === "effect_source" || use.reference.type === "triggering_attacker" || use.reference.type === "triggering_battle_opponent")) continue;
            if (use.reference.type === "target") {
              namespace = "target"; id = use.reference.targetID; kind = "target";
            } else {
              namespace = "selection"; id = use.reference.selectionID; kind = "card_selection";
            }
            break;
          case "player":
            if (use.reference.type === "relative_player") continue;
            namespace = "selection"; id = use.reference.selectionID; kind = "player_selection";
            break;
          case "number":
            namespace = "selection"; id = use.reference.selectionID; kind = "number_selection";
            break;
          case "follow_up":
            namespace = "selection"; id = use.reference.selectionID; kind = "card_selection";
            break;
          case "destruction":
          case "discard_counts":
          case "die_result":
          case "discarded_card":
          case "negated_activation":
            namespace = "result"; id = use.reference.resultID; kind = use.kind;
            break;
          case "card_property":
          case "success":
            namespace = "result"; id = use.reference.resultID; kind = "result";
            break;
        }
        const producer = producers.get(producerKey(namespace, id));
        let code: EffectIrReferenceIssue["code"] | undefined;
        if (producer === undefined) code = "missing_reference";
        else if (producer.kind !== kind && use.kind !== "success") code = "wrong_reference_kind";
        else if (use.kind === "follow_up") {
          if (producer.segmentIndex! < segmentIndex ||
              (producer.segmentIndex === segmentIndex && producer.actionIndex! <= actionIndex)) code = "reference_not_later";
        }
        else if (namespace !== "target" && (producer.segmentIndex! > segmentIndex ||
          (producer.segmentIndex === segmentIndex && producer.actionIndex! >= actionIndex))) {
          code = "reference_not_earlier";
        }
        if (code !== undefined) issues.push({
          code, namespace, id, segmentIndex, actionIndex,
          path: ["resolutionSegments", segmentIndex, "actions", actionIndex, ...use.path],
          ...(producer === undefined ? {} : { producerPath: producer.path }),
        });
      }
    });
  });
  return issues;
}
