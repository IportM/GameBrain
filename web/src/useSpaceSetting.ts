import { useEffect, useState } from "react";
import { readSpaceSetting, saveSpaceSetting } from "./nativeSpaceContext";

export function useSpaceSetting<T>(name: string, initial: T | (() => T)) {
  const [value, setValue] = useState<T>(() => readSpaceSetting(name, typeof initial === "function" ? (initial as () => T)() : initial));
  useEffect(() => { saveSpaceSetting(name, value); }, [name, value]);
  return [value, setValue] as const;
}
