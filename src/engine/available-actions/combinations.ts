export function chooseCombinations<T>(
  values: readonly T[],
  count: number,
): readonly (readonly T[])[] {
  if (count === 0) return [[]];
  if (values.length < count) return [];
  const [first, ...rest] = values;
  if (first === undefined) return [];
  return [
    ...chooseCombinations(rest, count - 1).map((combination) => [first, ...combination]),
    ...chooseCombinations(rest, count),
  ];
}

export function chooseCountRangeCombinations<T>(
  values: readonly T[],
  minimum: number,
  maximum: number,
): readonly (readonly T[])[] {
  return Array.from(
    { length: Math.min(maximum, values.length) - minimum + 1 },
    (_, index) => minimum + index,
  ).flatMap((count) => chooseCombinations(values, count));
}

export function cartesianProduct<T>(
  groups: readonly (readonly T[])[],
): readonly (readonly T[])[] {
  return groups.reduce<readonly (readonly T[])[]>(
    (products, group) => products.flatMap((product) =>
      group.map((item) => [...product, item])
    ),
    [[]],
  );
}
