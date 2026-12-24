// Display name of a department: "Other" shows the name typed for it.
export function departmentLabel(t: (key: string) => string, department: string, other?: string | null): string {
  if (department === "OTHER" && other) return `${t("departments.OTHER")}: ${other}`;
  return t(`departments.${department}`);
}
