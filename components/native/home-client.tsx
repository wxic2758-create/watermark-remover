// The exported home uses ordinary links. Only the controls need React state,
// so leave the document, SEO, static copy and illustrations in place.
import { hydrateRoot } from "react-dom/client";
import { HeaderContents } from "../site/SiteChrome";
import { ChallengeLink } from "../studio/Share";
import Editor from "./Editor";

const boot = document.getElementById("sample-boot")!;
hydrateRoot(
  document.getElementById("home-editor")!,
  <Editor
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
