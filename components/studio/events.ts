// Only predefined action names pass through. No photo, filename, text field,
// clipboard content, mask, timing result or user-supplied URL is recorded.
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
  | "repair_cancel";
export function track(action: Action) {
  const w = window as Window & { gtag?: (type: "event", name: Action) => void };
  w.gtag?.("event", action);
}
export const samples = ["van", "pet", "summit", "studio"] as const;
export const selectionKey = "wmrn.selection.v1";
export type Sample = (typeof samples)[number];
export function sampleUrl(sample: Sample, small = false) {
  return "/samples/" + sample + (small ? "-sm" : "") + ".webp";
}
export const isSample = (s: unknown): s is Sample => samples.some((name) => s === name);
