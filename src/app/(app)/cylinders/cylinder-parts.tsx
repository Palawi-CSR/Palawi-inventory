import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AlertTriangle, Flame } from "lucide-react";
import { formatDate, formatINR, formatNumber, type NumeralStyle } from "@/lib/format";
import { daysLasted, gasKg, leftoverKg, nextStep, shortBy, type CylinderState, type FillLike } from "@/lib/gas-rules";
import { Badge, Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { ActionForm } from "@/components/action-form";
import { fillAction, stepAction, undoAction } from "./actions";
import { StepForm } from "./step-form";

export const STATE_TONE: Record<CylinderState, "ok" | "pending" | "neutral" | "alert"> = { FULL: "ok", IN_USE: "pending", LOW_FLAME: "neutral", EMPTY: "neutral" };

type Cyl = { id: string; tag: string; capacityKg: number | null; emptyWeight: number | null; serialNo: string | null };
type PlainFill = FillLike & { id: string; cylinderId?: string; supplier: string | null; amount: number | null };

const dayCount = (from: string, to: string) => Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000));

/** One cylinder: its number, state, the current fill in words, and (for the store user) the form for the next step. */
export async function CylinderCard({
  cylinder,
  latest,
  state,
  canAct,
  today,
  numerals,
  back,
  link = true,
}: {
  cylinder: Cyl;
  latest: PlainFill | null;
  state: CylinderState;
  canAct: boolean;
  today: string;
  numerals: NumeralStyle;
  back: string;
  link?: boolean;
}) {
  const t = await getTranslations();
  const n = (v: number) => formatNumber(v, { numerals });
  const kg = (v: number) => t("gas.kg", { kg: n(v) });
  const d = (day: string) => formatDate(day, { numerals });
  const step = nextStep(state);
  const short = latest && state !== "EMPTY" ? shortBy(latest, cylinder.capacityKg) : null;
  const p = `c-${cylinder.id}`;

  let status: string;
  if (!latest) status = t("gas.neverFilled");
  else if (state === "FULL") status = t("gas.statusFull", { date: d(latest.filledOn), gas: kg(gasKg(latest)) });
  else if (state === "IN_USE") status = t("gas.statusInUse", { date: d(latest.startedOn!), days: n(dayCount(latest.startedOn!, today)) });
  else if (state === "LOW_FLAME") status = t("gas.statusLowFlame", { date: d(latest.mainEndOn!), left: kg(leftoverKg(latest) ?? 0) });
  else status = t("gas.statusEmpty", { date: d(latest.endedOn ?? latest.filledOn) });

  return (
    <Card className={`space-y-3 ${state === "EMPTY" ? "border-dashed" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-primary-800">
          <span className="flex size-10 items-center justify-center rounded-full bg-primary-700 text-white" aria-hidden>
            {cylinder.tag}
          </span>
          {link ? (
            <Link href={`/cylinders/${cylinder.id}`} className="hover:underline">
              {t("gas.cylinderNo", { tag: cylinder.tag })}
            </Link>
          ) : (
            t("gas.cylinderNo", { tag: cylinder.tag })
          )}
        </h3>
        <Badge tone={STATE_TONE[state]} icon={state === "LOW_FLAME" ? <Flame size={14} aria-hidden /> : undefined}>
          {t(`gas.states.${state}`)}
        </Badge>
      </div>
      <p>{status}</p>
      {short !== null && (
        <p className="flex items-center gap-1 text-sm font-medium text-alert-700">
          <AlertTriangle size={14} aria-hidden />
          {t("gas.shortFill", { kg: kg(short), capacity: kg(cylinder.capacityKg!) })}
        </p>
      )}
      {latest && state !== "EMPTY" && (
        <p className="text-sm text-ink-muted">{t("gas.weights", { empty: kg(latest.emptyWeight), full: kg(latest.fullWeight) })}</p>
      )}

      {canAct && step === "fill" && (
        <StepForm
          idPrefix={`${p}-fill`}
          action={fillAction}
          hidden={{ cylinderId: cylinder.id, back }}
          label={t("gas.steps.fill")}
          fields={[
            { name: "date", label: t("gas.fillDate"), type: "date", defaultValue: today, max: today, required: true },
            { name: "emptyWeight", label: t("gas.emptyWeightBefore"), type: "weight", defaultValue: cylinder.emptyWeight != null ? String(cylinder.emptyWeight) : "", required: true },
            { name: "fullWeight", label: t("gas.fullWeightAfter"), type: "weight", required: true },
            { name: "amount", label: `${t("gas.amount")} (${t("common.optional")})`, type: "money" },
            { name: "supplier", label: `${t("gas.supplier")} (${t("common.optional")})`, type: "text" },
          ]}
        />
      )}
      {canAct && latest && step === "start" && (
        <StepForm
          idPrefix={`${p}-start`}
          action={stepAction}
          hidden={{ id: latest.id, step: "start", back }}
          label={t("gas.steps.start")}
          fields={[{ name: "date", label: t("gas.startDate"), type: "date", defaultValue: today, max: today, required: true }]}
        />
      )}
      {canAct && latest && step === "mainEnd" && (
        <StepForm
          idPrefix={`${p}-main`}
          action={stepAction}
          hidden={{ id: latest.id, step: "mainEnd", back }}
          label={t("gas.steps.mainEnd")}
          fields={[
            { name: "date", label: t("gas.mainEndDate"), type: "date", defaultValue: today, max: today, required: true },
            { name: "weight", label: t("gas.weightNow"), type: "weight", required: true, hint: t("gas.weightNowHint", { empty: kg(latest.emptyWeight) }) },
          ]}
        />
      )}
      {canAct && latest && step === "finish" && (
        <StepForm
          idPrefix={`${p}-finish`}
          action={stepAction}
          hidden={{ id: latest.id, step: "finish", back }}
          label={t("gas.steps.finish")}
          fields={[
            { name: "date", label: t("gas.endDate"), type: "date", defaultValue: today, max: today, required: true },
            { name: "weight", label: `${t("gas.weightEnd")} (${t("common.optional")})`, type: "weight" },
          ]}
        />
      )}
      {canAct && latest && (
        <details className="text-sm">
          <summary className="cursor-pointer text-ink-muted">{t("gas.undoTitle")}</summary>
          <div className="mt-2">
            <ActionForm action={undoAction} hidden={{ id: latest.id, back }} label={t("gas.undo")} variant="ghost" />
          </div>
        </details>
      )}
    </Card>
  );
}

/** Table of fills: weights, gas, days on the main stove and on low flame. */
export async function FillsTable({ fills, tags, numerals, showTag = true }: { fills: PlainFill[]; tags: Map<string, string>; numerals: NumeralStyle; showTag?: boolean }) {
  const t = await getTranslations();
  const n = (v: number) => formatNumber(v, { numerals });
  const d = (day: string | null) => (day ? formatDate(day, { numerals }) : "—");
  return (
    <DataTable
      empty={t("gas.noFills")}
      columns={[
        ...(showTag ? [t("gas.tag")] : []),
        t("gas.fillDate"),
        t("gas.emptyWeight"),
        t("gas.fullWeight"),
        t("gas.gas"),
        t("gas.startDate"),
        t("gas.mainEndDate"),
        t("gas.leftover"),
        t("gas.endDate"),
        t("gas.days"),
        t("gas.amount"),
        t("gas.status"),
      ]}
      rows={fills.map((f) => {
        const left = leftoverKg(f);
        const days = daysLasted(f);
        return {
          key: f.id,
          cells: [
            ...(showTag ? [<strong key="tag">{tags.get(f.cylinderId ?? "") ?? "?"}</strong>] : []),
            d(f.filledOn),
            n(f.emptyWeight),
            n(f.fullWeight),
            <strong key="g">{n(gasKg(f))}</strong>,
            d(f.startedOn),
            f.mainEndOn ? `${d(f.mainEndOn)} (${n(f.mainEndWeight ?? 0)})` : "—",
            left != null ? n(left) : "—",
            d(f.endedOn),
            days != null ? n(days) : "—",
            f.amount != null ? formatINR(f.amount, { numerals }) : "—",
            <Badge key="s" tone={STATE_TONE[f.status as CylinderState] ?? "neutral"}>
              {t(`gas.states.${f.status}`)}
            </Badge>,
          ],
        };
      })}
    />
  );
}
