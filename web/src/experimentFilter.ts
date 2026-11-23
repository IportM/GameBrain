import type { ConnectivitySearchResult } from "./data";

// Match Allen's Primary Structure Only search, including the selected region's descendants.
export function hasPrimaryInjectionInRegion(
  experiment: Pick<ConnectivitySearchResult, "primaryStructure">,
  regionId: number,
  structures: ReadonlyMap<number, { path: readonly number[] }>,
): boolean {
  const primaryId = experiment.primaryStructure.id;
  return primaryId !== null && (primaryId === regionId || structures.get(primaryId)?.path.includes(regionId) === true);
}
