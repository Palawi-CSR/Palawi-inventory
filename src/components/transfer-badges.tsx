import { AlertOctagon, CheckCircle2, CircleDashed, Clock, PieChart, Send, XCircle } from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { AllocationState } from "@/lib/transfer-rules";
import { Badge } from "./ui/card";

/** Transfer status with icon + text. Red only for the alerts: rejected, failed, short. */
export async function TransferStatusBadge({ status }: { status: string }) {
  const t = await getTranslations("transfers.status");
  const label = t.has(status) ? t(status) : status;
  switch (status) {
    case "RECEIVED":
      return <Badge tone="ok" icon={<CheckCircle2 size={14} aria-hidden />}>{label}</Badge>;
    case "PARTIALLY_RECEIVED":
      return <Badge tone="alert" icon={<PieChart size={14} aria-hidden />}>{label}</Badge>;
    case "REJECTED":
      return <Badge tone="alert" icon={<XCircle size={14} aria-hidden />}>{label}</Badge>;
    case "FAILED":
      return <Badge tone="alert" icon={<AlertOctagon size={14} aria-hidden />}>{label}</Badge>;
    case "TRANSFERRED":
      return <Badge tone="pending" icon={<Send size={14} aria-hidden />}>{label}</Badge>;
    default:
      return <Badge tone="pending" icon={<Clock size={14} aria-hidden />}>{label}</Badge>;
  }
}

export async function AllocationBadge({ state }: { state: AllocationState }) {
  const t = await getTranslations("incoming.allocation");
  if (state === "FULL") return <Badge tone="ok" icon={<CheckCircle2 size={14} aria-hidden />}>{t("FULL")}</Badge>;
  if (state === "PARTIAL") return <Badge tone="pending" icon={<PieChart size={14} aria-hidden />}>{t("PARTIAL")}</Badge>;
  return <Badge tone="neutral" icon={<CircleDashed size={14} aria-hidden />}>{t("NONE")}</Badge>;
}
