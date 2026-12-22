import { createContext } from "react";
import plans from "@/lib/pro-plans.json";
import type { Logo, Placement } from "./logo";

export type ProStatus = {
  available: boolean;
  mode?: "test" | "prod";
  state: "none" | "pending" | "active" | "closed" | "expired" | "revoked";
  expiresAt?: string;
  checkoutUrl?: string;
  plans?: string[];
  passDays?: number;
};

export const proPlans = plans;

export type LogoDraft = { shotId: number; logo?: Logo; placement: Placement; authorized: boolean };

export const ProJob = createContext<{
  checkpoint: () => Promise<void>;
  openBatch: () => void;
  logoDraft?: LogoDraft;
  rememberLogo: (draft: LogoDraft) => void;
} | null>(null);

export async function proRequest<T = ProStatus>(action: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/_site/pro/${action}`, { cache: "no-store", redirect: "error", ...init });
  if (!response.ok) throw new Error("Pro request failed");
  return response.json();
}

export function passExpiry(status: ProStatus) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(status.expiresAt!));
}
