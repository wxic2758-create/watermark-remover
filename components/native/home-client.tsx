// The exported home uses ordinary links. Only the controls need React state,
// so leave the document, SEO, static copy and illustrations in place.
import { hydrateRoot } from "react-dom/client";
import { lazy, Suspense, useEffect, useState } from "react";
import { HeaderContents } from "../site/SiteChrome";
import { ChallengeLink } from "../studio/Share";
import Editor from "./Editor";

const AdvancedBatch = process.env.NEXT_PUBLIC_BATCH_TEST === "1"
  ? lazy(() => import("../studio/AdvancedBatch"))
  : null;

function LocalBatchControl() {
  const [enabled, enable] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    enable(["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) &&
      new URLSearchParams(location.search).get("advanced_batch") === "1");
  }, []);
  if (!enabled || !AdvancedBatch) return null;
  return (
    <div className="wrap">
      <button type="button" className="button subtle" onClick={() => setOpen(true)}>Open local batch test</button>
      {open && <Suspense fallback={null}><AdvancedBatch close={() => setOpen(false)} /></Suspense>}
    </div>
  );
}

const boot = document.getElementById("sample-boot")!;
hydrateRoot(
  document.getElementById("home-editor")!,
  <Editor
    testControl={AdvancedBatch ? <LocalBatchControl /> : undefined}
    sampleBoot={
      <script
        id="sample-boot"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: boot.textContent }}
      />
    }
  />,
);
hydrateRoot(document.querySelector(".site-header")!, <HeaderContents path="/" />);
hydrateRoot(document.getElementById("home-challenge")!, <ChallengeLink />);

import { conversion } from '../../lib/conversion';
conversion('page_view');
