"use client";

import { useEffect, useState } from "react";
import { studyAllowed } from "@/lib/conversion";
import AdvancedBatch from "./AdvancedBatch";
import { Modal } from "./Modal";
import { passExpiry, proRequest, type ProStatus } from "./pro-access";

export default function ProWorkspace({ close, queued }: { close: () => void; queued: () => File[] }) {
  const [access, setAccess] = useState<ProStatus>();
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let live = true;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      void proRequest("status").then((status) => {
        if (live) { setAccess(status); setUnavailable(false); }
      }).catch(() => { if (live) setUnavailable(true); });
    };
    check();
    const timer = window.setInterval(check, 8000);
    document.addEventListener("visibilitychange", check);
    return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", check); };
  }, []);
  if (access?.state === "active" && !unavailable) return <AdvancedBatch close={close} queued={queued} expiry={passExpiry(access)} authorizeAction={async () => {
    const status = await proRequest("status");
    setAccess(status);
    return status.state === "active";
  }} onFirstUse={() => {
    if (studyAllowed()) void proRequest("use", { method: "POST", headers: { "X-WMRN-Study": "allow" } }).catch(() => {});
  }} />;
  return <Modal label="Pro access" close={close}><h2>Pro access</h2><p role="status">{unavailable ?
    "Pro access is temporarily unavailable. Completed work stays in this browser." : access ?
    "An active pass is required. Your work stays in this browser." : "Checking your pass…"}</p>
    <button className="button subtle" type="button" onClick={close}>Back to editor</button>
  </Modal>;
}
