import { centeredWorldToVoxels, tractSliceSegments, type TractogramData, type TractSlicePlane } from "./nativeTractSlice";
import { tractDirectionColors } from "./tractDirectionColors";

const bundles = new Map<string, TractogramData>();
type Message = {
  type: "add"; id: string; positions: Float32Array; offsets: Uint32Array; affine: number[][]; shape: number[];
} | { type: "slice"; requestId: number; shape: number[]; plane: TractSlicePlane; index: number; thicknessVoxels: number };

self.onmessage = (event: MessageEvent<Message>) => {
  const message = event.data;
  try {
    if (message.type === "add") {
      const colors = tractDirectionColors(message.positions, message.offsets);
      bundles.set(message.id, {
        positions: centeredWorldToVoxels(message.positions, message.affine, message.shape), offsets: message.offsets, colors,
      });
      self.postMessage({ type: "ready" });
      return;
    }
    const results = [...bundles].map(([id, data]) => {
      const colors: number[] = [];
      const brightness: number[] = [];
      const segments = tractSliceSegments(data, message.shape, message.plane, message.index, colors, { thicknessVoxels: message.thicknessVoxels, brightness });
      return { id, segments, colors: new Uint8Array(colors), brightness: new Uint8Array(brightness) };
    });
    self.postMessage({ type: "slice", requestId: message.requestId, results }, { transfer: results.flatMap((entry) => [entry.segments.buffer, entry.colors.buffer, entry.brightness.buffer]) });
  } catch (error) {
    self.postMessage({ type: "error", requestId: message.type === "slice" ? message.requestId : undefined,
      message: error instanceof Error ? error.message : "Could not prepare tractogram intersections." });
  }
};
