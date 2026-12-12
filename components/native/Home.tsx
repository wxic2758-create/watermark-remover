import { readFileSync } from "node:fs";
import { join } from "node:path";
import { transform } from "lightningcss";
import { Frame, Questions } from "./Frame";
import type { NativeRouteProps } from "./registry";
import Editor from "./Editor";
import { ArrowRight, ArrowUpRight, Check, MousePointer2, Scan } from "lucide-react";
import { SectionPhoto, StackPreview } from "../studio/Hero";
import { ChallengeLink } from "../studio/Share";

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
      <Editor />
      <div className="below-editor">
        <style>{sectionStyles}</style>
        <section className="wrap steps" id="how-it-works">
          <h2>{how.title}</h2>
          <div className="steps-row">
            {how.steps?.map((s, i) => (
              <article key={s.title}>
                <div className={"step-photo step-" + i}>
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
            <a className="text-link" href="/repair-lab/">
              Explore the repair lab <ArrowRight size={17} />
            </a>
          </div>
          <div className="challenge-intro">
            <SectionPhoto sample="summit" wide />
            <div>
              <h2>{challenge.title}</h2>
              <p>{challenge.body}</p>
              <ChallengeLink />
            </div>
          </div>
        </section>
        <Questions faq={p.content.faq} />
      </div>
    </Frame>
  );
}
