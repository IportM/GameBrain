export const BRADIPHO_SPECIMENS = [
  { id: "bradipho-01", folder: "spc-01", hemisphere: "right", source: "spc-01_hem-R", name: "BraDiPho 01 (right hemisphere)" },
  { id: "bradipho-02", folder: "spc-02", hemisphere: "left", source: "spc-02_hem-L", name: "BraDiPho 02 (left hemisphere)" },
] as const;
export type BradiphoSpecimenId = typeof BRADIPHO_SPECIMENS[number]["id"];
export const bradiphoSpecimen = (id: string) => BRADIPHO_SPECIMENS.find((specimen) => specimen.id === id);
export function bradiphoEndpoint(id: string, asset: "annotations" | "tractography") {
  if (!bradiphoSpecimen(id)) throw new Error("Unknown BraDiPho specimen");
  return `/api/dissection/reference/${id}/${asset}`;
}
