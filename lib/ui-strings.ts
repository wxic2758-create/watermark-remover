// The public website currently ships in English.
import en from "@/content/locales/en.json";
export type UiStrings = typeof en;
export const copy = en;
export function uiStringsFor(_language: string) {
  return en;
}
