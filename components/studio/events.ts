// Only predefined action names and allowlisted enum parameters pass through.
// No photo, filename, text field, clipboard content, mask, timing result,
// email or user-supplied URL is recorded.
export type Action =
  | "demo_compare"
  | "try_sample"
  | "lab_open"
  | "choose_local"
  | "open_paste"
  | "open_drop"
  | "repair_done"
  | "batch_done"
  | "batch_find"
  | "batch_review"
  | "zip_download"
  | "photo_download"
  | "corner_suggested"
  | "auto_preview"
  | "auto_undo"
  | "auto_detect_found"
  | "text_scan"
  | "corner_manual"
  | "mask_saved"
  | "mask_loaded"
  | "mask_returned"
  | "change_map"
  | "card_saved"
  | "card_shared"
  | "invite_card_shared"
  | "invite_card_saved"
  | "tool_link_copied"
  | "tool_link_shared"
  | "sample_link_copied"
  | "sample_link_shared"
  | "challenge_open"
  | "challenge_won"
  | "challenge_to_editor"
  | "invite_visit"
  | "trace_text"
  | "repair_cancel"
  | "pricing_view"
  | "upgrade_modal_open"
  | "first_offer_open"
  | "google_signin_start"
  | "google_signin_success"
  | "checkout_start";

export type TrackParams = Record<string, string | number | boolean>;

function privacyBlocked() {
  if (typeof navigator === "undefined" || typeof window === "undefined") return true;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  const win = window as Window & { doNotTrack?: string };
  return (
    nav.globalPrivacyControl === true ||
    document.documentElement?.dataset?.privacySignal === "1" ||
    [navigator.doNotTrack, nav.msDoNotTrack, win.doNotTrack].some((v) => /^(?:1|yes)$/i.test(String(v || "")))
  );
}

export function track(action: Action, params?: TrackParams) {
  if (privacyBlocked()) return;
  const w = window as Window & { gtag?: (...args: unknown[]) => void };
  if (params) w.gtag?.("event", action, params);
  else w.gtag?.("event", action);
}
export const samples = ["van", "pet", "summit", "studio"] as const;
export const selectionKey = "wmrn.selection.v1";
export type Sample = (typeof samples)[number];
export function sampleUrl(sample: Sample, small = false) {
  return "/samples/" + sample + (small ? "-sm" : "") + ".webp";
}
export const isSample = (s: unknown): s is Sample => samples.some((name) => s === name);
