import { createContext } from "react";
import plans from "@/lib/pro-plans.json";
import firstMonth from "@/lib/first-month.json";
import type { Logo, Placement } from "./logo";

export type ProStatus = {
  available: boolean;
  mode?: "test" | "prod";
  state: "none" | "pending" | "active" | "closed" | "expired" | "revoked";
  signedIn?: boolean;
  accountEmail?: string;
  expiresAt?: string;
  remainingDays?: number;
  restoreAvailable?: boolean;
  checkoutUrl?: string;
  plans?: string[];
  passDays?: number;
  firstMonth?: "verify" | "eligible" | "ineligible";
  firstMonthOrderPrice?: string;
};

export const proPlans = plans;
export { firstMonth };

export class ProError extends Error {}

export type LogoDraft = { shotId: number; logo?: Logo; placement: Placement; authorized: boolean };

export const ProJob = createContext<{
  checkpoint: () => Promise<void>;
  openBatch: () => void;
  logoDraft?: LogoDraft;
  rememberLogo: (draft: LogoDraft) => void;
} | null>(null);

export async function proRequest<T = ProStatus>(action: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/_site/pro/${action}`, { cache: "no-store", redirect: "error", ...init });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new ProError(typeof problem?.error === "string" ? problem.error : "unavailable");
  }
  return response.json();
}

export function passExpiry(status: ProStatus) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(status.expiresAt!));
}
