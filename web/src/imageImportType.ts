import type { ImportedManifest } from "./data";

export type ImageImportType = "" | "allen" | "image" | "native" | "rgb";

export function importTypeForManifest(manifest: ImportedManifest | null): ImageImportType {
  return manifest?.native?.image_kind === "rgb" ? "rgb" : manifest?.import_mode === "native" ? "native"
    : manifest?.reference_kind === "image" || manifest?.mask_available === false ? "image" : "allen";
}

export function suggestedImageType(fileName: string): ImageImportType {
  const anatomical = /(?:^|[_.-])rare(?=[_.-]|$)/i.test(fileName);
  const scalar = /(?:^|[_.-])fa(?=[_.-]|$)/i.test(fileName);
  const rgb = /(?:^|[_.-])rgb(?=[_.-]|$)/i.test(fileName);
  if (rgb) return anatomical || scalar ? "" : "rgb";
  return anatomical === scalar ? "" : anatomical ? "allen" : "native";
}
