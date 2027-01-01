/** Per-call execution metadata; never serialized into duel facts. */
export interface ExecutionOptions {
  readonly fullValidation?: boolean;
}

export function normalizeExecutionOptions(options?: ExecutionOptions): Required<ExecutionOptions> {
  return { fullValidation: options?.fullValidation === true };
}
