// Gas cylinder rules. Pure functions (unit tested in gas-rules.test.ts).
//
// How Palawi uses a cylinder: weigh it empty before filling and full after filling (gas = full − empty). When the
// main stove stops, weigh it again: if it is still heavier than the empty weight, the rest of the gas is burnt on a
// low-flame stove until the cylinder is really empty. Each cylinder carries a number (its tag) so its fills can be
// followed.

export const CYLINDER_STATES = ["FULL", "IN_USE", "LOW_FLAME", "EMPTY"] as const;
export type CylinderState = (typeof CYLINDER_STATES)[number];

/** Gas left above the empty weight that is worth moving to the low-flame stove, kg (smaller is scale error). */
export const LOW_FLAME_MIN_KG = 0.2;
/** A fill this much below the cylinder's capacity is reported as short. */
export const SHORT_FILL_KG = 0.3;
/** Scale tolerance when the cylinder weighs a little less than its recorded empty weight, kg. */
export const SCALE_TOLERANCE_KG = 0.5;
/** Common cylinder sizes (kg of gas), offered when a cylinder is added. */
export const CAPACITIES = [14.2, 19, 5, 47.5] as const;

const DAY = 86400000;
const round = (n: number) => Math.round(n * 1000) / 1000;
const ms = (day: string) => new Date(`${day}T00:00:00Z`).getTime();

export type FillLike = {
  filledOn: string;
  emptyWeight: number;
  fullWeight: number;
  startedOn: string | null;
  mainEndOn: string | null;
  mainEndWeight: number | null;
  endedOn: string | null;
  status: string;
  amount?: number | null;
};

/** Gas put in at the refill, kg. */
export const gasKg = (f: Pick<FillLike, "emptyWeight" | "fullWeight">) => round(f.fullWeight - f.emptyWeight);

/** Gas still in the cylinder when the main stove stopped (burnt on low flame), kg. */
export function leftoverKg(f: Pick<FillLike, "emptyWeight" | "mainEndWeight">): number | null {
  return f.mainEndWeight == null ? null : round(Math.max(0, f.mainEndWeight - f.emptyWeight));
}

/** After weighing at the end of main-stove use: low flame if gas is left, otherwise empty. */
export function afterMainEnd(weight: number, emptyWeight: number): "LOW_FLAME" | "EMPTY" {
  return weight - emptyWeight > LOW_FLAME_MIN_KG ? "LOW_FLAME" : "EMPTY";
}

/** How short a fill is against the cylinder's capacity, kg (null when not short or capacity unknown). */
export function shortBy(f: Pick<FillLike, "emptyWeight" | "fullWeight">, capacityKg: number | null | undefined): number | null {
  if (!capacityKg) return null;
  const short = round(capacityKg - gasKg(f));
  return short > SHORT_FILL_KG ? short : null;
}

/** Days a fill lasted from going on the stove to empty (at least 1). */
export function daysLasted(f: Pick<FillLike, "startedOn" | "endedOn">): number | null {
  if (!f.startedOn || !f.endedOn) return null;
  return Math.max(1, Math.round((ms(f.endedOn) - ms(f.startedOn)) / DAY));
}

/** Days on the main stove and on low flame. */
export function stageDays(f: Pick<FillLike, "startedOn" | "mainEndOn" | "endedOn">) {
  const d = (a: string | null, b: string | null) => (a && b ? Math.max(0, Math.round((ms(b) - ms(a)) / DAY)) : null);
  return { main: d(f.startedOn, f.mainEndOn), lowFlame: d(f.mainEndOn, f.endedOn) };
}

export type WeightErrors = Partial<Record<"emptyWeight" | "fullWeight", string>>;

/** Checks a refill's weights (kg). */
export function checkFillWeights(emptyWeight: number, fullWeight: number): WeightErrors {
  const e: WeightErrors = {};
  if (!(emptyWeight > 0 && emptyWeight <= 100)) e.emptyWeight = "invalid";
  if (!(fullWeight > 0 && fullWeight <= 150)) e.fullWeight = "invalid";
  else if (!e.emptyWeight && fullWeight <= emptyWeight) e.fullWeight = "gas.fullNotHeavier";
  else if (!e.emptyWeight && fullWeight - emptyWeight > 60) e.fullWeight = "invalid";
  return e;
}

/** Checks the weight taken when the main stove stops. */
export function checkMainEndWeight(weight: number, f: Pick<FillLike, "emptyWeight" | "fullWeight">): string | null {
  if (!(weight > 0)) return "invalid";
  if (weight > f.fullWeight + SCALE_TOLERANCE_KG) return "gas.heavierThanFull";
  if (weight < f.emptyWeight - SCALE_TOLERANCE_KG) return "gas.lighterThanEmpty";
  return null;
}

/** A cylinder's state from its latest fill (no fill yet = empty, waiting for its first refill). */
export function cylinderState(latest: Pick<FillLike, "status"> | null | undefined): CylinderState {
  const s = latest?.status;
  return s === "FULL" || s === "IN_USE" || s === "LOW_FLAME" ? s : "EMPTY";
}

/** Which step can be recorded next for a cylinder in a state. */
export function nextStep(state: CylinderState): "fill" | "start" | "mainEnd" | "finish" {
  return state === "EMPTY" ? "fill" : state === "FULL" ? "start" : state === "IN_USE" ? "mainEnd" : "finish";
}

/** Counts per state, and whether a full cylinder is waiting in store (red alert when none is). */
export function storeStatus(states: CylinderState[]) {
  const count = Object.fromEntries(CYLINDER_STATES.map((s) => [s, states.filter((x) => x === s).length])) as Record<CylinderState, number>;
  return { count, noSpare: states.length > 0 && count.FULL === 0 };
}

/** A month's figures: refills done and gas put in, cylinders emptied, gas used and days per cylinder. */
export function monthSummary(fills: FillLike[], month: string) {
  const inMonth = (d: string | null) => !!d && d.slice(0, 7) === month;
  const filled = fills.filter((f) => inMonth(f.filledOn));
  const emptied = fills.filter((f) => f.status === "EMPTY" && inMonth(f.endedOn));
  const days = emptied.map(daysLasted).filter((d): d is number => d !== null);
  return {
    refills: filled.length,
    gasFilled: round(filled.reduce((a, f) => a + gasKg(f), 0)),
    amount: round(filled.reduce((a, f) => a + (f.amount ?? 0), 0)),
    emptied: emptied.length,
    gasUsed: round(emptied.reduce((a, f) => a + gasKg(f), 0)),
    lowFlameKg: round(emptied.reduce((a, f) => a + (leftoverKg(f) ?? 0), 0)),
    avgDays: days.length ? round(days.reduce((a, b) => a + b, 0) / days.length) : null,
  };
}
