import { readFileSync } from "node:fs";
import { join } from "node:path";
import { transform } from "lightningcss";
import { Frame, Questions } from "./Frame";
import type { NativeRouteProps } from "./registry";
import Editor from "./Editor";
import { ArrowRight, ArrowUpRight, Check, MousePointer2, Scan } from "lucide-react";
import { SectionPhoto, StackPreview } from "../studio/Hero";
import { ChallengeLink } from "../studio/Share";
import { samples } from "../studio/events";

// Until the editor takes over, remember the first tap and start only the
// selected public files. Hand off the fetches themselves so a browser that
// cannot reuse fetch preloads won't download the same files twice.
const earlySample = `(()=>{
  const boot=document.currentScript;
  // The export lists the editor's modules. Once a visitor chooses to edit,
  // overlap their download with the file picker or sample and early UI boot.
  if(boot.dataset.editor){
    const warm=e=>{
      if(e && !e.target.closest?.('#photo,button[data-sample],a[href="#demo=batch"]'))return;
      document.removeEventListener('click',warm,true);
      document.removeEventListener('change',warm,true);
      for(const path of boot.dataset.editor.split(' ')){
        const link=document.createElement('link');
        link.rel='modulepreload';
        link.href=path;
        document.head.appendChild(link);
      }
    };
    if(document.getElementById('photo')?.files.length)warm();
    else {
      document.addEventListener('click',warm,true);
      document.addEventListener('change',warm,true);
    }
  }
  let pending;
  const pick=e=>{
    const id=e.target.closest?.('button[data-sample]')?.dataset.sample;
    if(pending || e.defaultPrevented || !${JSON.stringify(samples)}.includes(id) ||
       document.querySelector('#photo')?.files.length) return;
    const requests=new Map();
    const load=path=>requests.set(path,fetch(path).catch(()=>null));
    load('/samples/'+id+'.webp');
    if(id==='van')load('/demo/marks.webp');
    pending={id,requests};
    boot.dataset.pending='';
  };
  document.addEventListener('click',pick);
  boot.takeSample=()=>{
    document.removeEventListener('click',pick);
    delete boot.dataset.pending;
    delete boot.takeSample;
    return pending;
  };
})()`;

// Static export only. Send the header and native picker before the rest of
// the CSS, without another request or a dependency on client-side scripts.
const sectionStyles = transform({
  filename: "sections.css",
  code: readFileSync(join(process.cwd(), "app/sections.css")),
  minify: true,
}).code.toString();

export default function Home(p: NativeRouteProps) {
  const [how, batch, evidence, challenge] = p.content.sections;
  return (
    <Frame {...p}>
      <div id="home-editor" style={{ display: "contents" }}>
        <Editor
          sampleBoot={<script id="sample-boot" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: earlySample }} />}
        />
      </div>
      <div className="below-editor">
        <style>{sectionStyles}</style>
        <section className="wrap steps" id="how-it-works">
          <h2>{how.title}</h2>
          <div className="steps-row">
            {how.steps?.map((s, i) => (
              <article key={s.title}>
                <div className={"step-photo step-" + i} aria-hidden="true">
                  <SectionPhoto sample="studio" />
                  {i < 2 && <span className="step-stamp">SAMPLE</span>}
                  {i === 0 && (
                    <MousePointer2 size={38} fill="white" className="step-mouse" strokeWidth={1.5} />
                  )}
                  {i === 1 && <span className="brush-tip" />}
                  {i === 2 && (
                    <span className="step-check">
                      <Check size={20} strokeWidth={3} />
                    </span>
                  )}
                </div>
                <h3>
                  <small>0{i + 1}</small>
                  {s.title}
                </h3>
                <p>{s.body}</p>
              </article>
            ))}
          </div>
          <a className="text-link" href="/remove-date-stamp/">
            How to remove a camera date <ArrowUpRight size={18} />
          </a>
        </section>
        <section className="feature wrap" id="batch">
          <StackPreview />
          <div>
            <h2>{batch.title}</h2>
            <p>{batch.body}</p>
            <div className="doc-actions">
              <a className="button dark" href="#demo=batch">
                Try a sample batch <ArrowRight size={18} />
              </a>
              <a className="text-link" href="/batch-watermark-remover/">
                Batch guide <ArrowUpRight size={16} />
              </a>
            </div>
          </div>
        </section>
        <section className="evidence wrap">
          <div className="evidence-copy">
            <Scan size={32} color="var(--accent)" strokeWidth={1.8} />
            <h2>{evidence.title}</h2>
            <p>{evidence.body}</p>
            <a className="text-link" href="/repair-lab/#watermark-tests">
              See watermark test results <ArrowRight size={17} />
            </a>
          </div>
          <div className="challenge-intro">
            <SectionPhoto sample="summit" wide />
            <div>
              <h2>{challenge.title}</h2>
              <p>{challenge.body}</p>
              <div id="home-challenge" style={{ display: "contents" }}>
                <ChallengeLink />
              </div>
            </div>
          </div>
        </section>
        <Questions faq={p.content.faq} />
      </div>
    </Frame>
  );
}
