// Unit names in the reader's language. Units typed through "Other" (e.g. "जुडी") have no translation and are shown as typed.
type Translate = ((key: string) => string) & { has: (key: string) => boolean };

export function unitLabel(t: Translate, unit: string | null | undefined): string {
  if (!unit) return "";
  return t.has(`units.${unit}`) ? t(`units.${unit}`) : unit;
}
