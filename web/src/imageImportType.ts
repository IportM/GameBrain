export type ImageImportType = "" | "allen" | "native" | "rgb";

export function suggestedImageType(fileName: string): ImageImportType {
  const anatomical = /(?:^|[_.-])rare(?=[_.-]|$)/i.test(fileName);
  const scalar = /(?:^|[_.-])fa(?=[_.-]|$)/i.test(fileName);
  const rgb = /(?:^|[_.-])rgb(?=[_.-]|$)/i.test(fileName);
  if (rgb) return anatomical || scalar ? "" : "rgb";
  return anatomical === scalar ? "" : anatomical ? "allen" : "native";
}
