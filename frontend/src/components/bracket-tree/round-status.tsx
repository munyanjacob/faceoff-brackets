import { StatusPill } from "@/components/status-pill";
import type { TreeRoundStatus } from "@/services";

/** A round that has not started reads the same as one waiting to open. */
export function RoundStatus({ status }: { status: TreeRoundStatus }) {
  return <StatusPill status={status === "NOT_STARTED" ? "PENDING" : status} />;
}
