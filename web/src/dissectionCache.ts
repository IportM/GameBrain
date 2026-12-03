import { estimatedDissectionBytes, type DissectionStage } from "./dissectionData";

export function createDissectionCache<T>(load: (stage: DissectionStage, signal: AbortSignal, progress: (bytes: number) => void) => Promise<T>,
  dispose: (value: T) => void, budget = 1.5 * 1024 ** 3, maxEntries = 3,
  estimate = estimatedDissectionBytes) {
  type Entry = { controller: AbortController; users: number; bytes: number; loaded: number; retired: boolean;
    listeners: Set<(bytes: number) => void>; value?: T; promise: Promise<T> };
  const entries = new Map<string, Entry>();
  let queue = Promise.resolve();
  const retire = (key: string, entry: Entry) => {
    entries.delete(key); entry.retired = true; entry.controller.abort();
    if (entry.value !== undefined) { dispose(entry.value); entry.value = undefined; }
  };
  const trim = () => {
    let bytes = [...entries.values()].reduce((sum, entry) => sum + entry.bytes, 0);
    for (const [key, entry] of entries) {
      if (entries.size <= maxEntries && bytes <= budget) break;
      if (entry.users) continue;
      bytes -= entry.bytes; retire(key, entry);
    }
  };
  return {
    has(stage: DissectionStage) { return entries.has(stage.stage); },
    peek(stage: DissectionStage) { return entries.get(stage.stage)?.value; },
    canPrefetchSeries(stages: DissectionStage[]) {
      return stages.length <= maxEntries && stages.reduce((sum, stage) => sum + estimate(stage), 0) <= budget;
    },
    canPrefetch(active: DissectionStage, next: DissectionStage) {
      return maxEntries > 1 && estimate(active) + estimate(next) <= budget;
    },
    retain(stage: DissectionStage, progress: (bytes: number) => void = () => {}) {
      let entry = entries.get(stage.stage);
      if (!entry) {
        const created: Entry = { controller: new AbortController(), users: 0, bytes: estimate(stage), loaded: 0,
          retired: false, listeners: new Set(), promise: Promise.resolve(undefined as T) };
        created.promise = queue.then(async () => {
          if (created.controller.signal.aborted) throw new DOMException("Cancelled", "AbortError");
          const value = await load(stage, created.controller.signal, (bytes) => {
            created.loaded = bytes;
            if (!created.retired) for (const listener of created.listeners) listener(bytes);
          });
          if (created.controller.signal.aborted) { dispose(value); throw new DOMException("Cancelled", "AbortError"); }
          created.value = value;
          trim();
          return value;
        }).catch((error) => {
          if (entries.get(stage.stage) === created) retire(stage.stage, created);
          throw error;
        });
        // Only one download/decode at once, including when an obsolete decode cannot be interrupted.
        queue = created.promise.then(() => undefined, () => undefined);
        entries.set(stage.stage, created); entry = created;
      }
      entries.delete(stage.stage); entries.set(stage.stage, entry);
      const retained = entry;
      retained.users++; retained.listeners.add(progress); progress(retained.loaded);
      trim();
      let released = false;
      return { promise: retained.promise, release() {
        if (released) return;
        released = true; retained.listeners.delete(progress); retained.users = Math.max(0, retained.users - 1);
        if (!retained.users && retained.value === undefined && !retained.retired) retire(stage.stage, retained);
        trim();
      } };
    },
    clear() {
      for (const [key, entry] of entries) retire(key, entry);
    },
  };
}
