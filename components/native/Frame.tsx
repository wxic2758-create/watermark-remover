import type { NativeRouteProps } from "./registry";
import type { ReactNode } from "react";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { isPreviewDeployment } from "@/lib/site-config";
import { ArrowLeft, ArrowUpRight, Plus, ImagePlus } from "lucide-react";
import { renderCopy } from "./renderCopy";

export function Questions({ faq }: { faq: NativeRouteProps["content"]["faq"] }) {
  if (!faq?.length) return null;
  return (
    <section className="faq wrap" id="faq">
      <div>
        <h2>
          Frequently asked
          <br /> questions
        </h2>
        <p>
          Still curious?{" "}
          <a href="/contact/">
            Get in touch <ArrowUpRight size={16} />
          </a>
        </p>
      </div>
      <div>
        {faq.map((item) => (
          <details key={item.question}>
            <summary>
              {item.question}
              <Plus size={21} />
            </summary>
            <p>{item.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Frame({ route, config, content, children }: NativeRouteProps & { children?: ReactNode }) {
  const raw = config.analyticsTags?.ga4?.trim();
  const ga4 = !isPreviewDeployment() && raw && /^G-[A-Z0-9]+$/.test(raw) ? raw : null;
  const fullScreen = route.path === "/" || route.path === "/spot-the-stamp/" || route.path === "/pricing/";
  const guide = /^\/(batch-watermark-remover|remove-date-stamp|repair-lab)\/$/.test(route.path);
  const isLab = route.path === "/repair-lab/";
  const isCompare = route.path === "/compare/";
  const isGuidesDoc = route.path === "/guides/" || route.path.startsWith("/guides/");
  const isRichDoc = isGuidesDoc || isCompare;
  const isGuideArticle = route.path.startsWith("/guides/") && route.path !== "/guides/";
  const interactive = guide && !isLab;
  return (
    <>
      <SiteHeader path={route.path} />
      <main id="main-content" data-route={route.path}>
        {fullScreen ? (
          children
        ) : (
          <>
            {interactive && children}
            <article
              className={
                "wrap document" +
                (guide ? " guide" : "") +
                (isLab ? " is-lab" : "") +
                (isRichDoc ? " is-guide-doc" : "") +
                (interactive ? " instructions" : "")
              }
            >
              {!interactive && (
                <>
                  {isRichDoc ? (
                    <nav className="doc-breadcrumb" aria-label="Breadcrumb">
                      <ol>
                        <li>
                          <a href="/">Photo editor</a>
                        </li>
                        {isGuideArticle ? (
                          <>
                            <li>
                              <a href="/guides/">Guides</a>
                            </li>
                            <li aria-current="page">{route.navLabel}</li>
                          </>
                        ) : (
                          <li aria-current="page">{route.navLabel || "Guides"}</li>
                        )}
                      </ol>
                    </nav>
                  ) : (
                    <a href="/" className="back-link">
                      <ArrowLeft size={16} /> Photo editor
                    </a>
                  )}
                  <h1>{content.h1}</h1>
                  <p className="doc-lead">{content.heroText}</p>
                  {children}
                </>
              )}
              {content.sections.map((s) => (
                <section id={s.id} key={s.id}>
                  <h2>{s.title}</h2>
                  {s.body && <p>{renderCopy(s.body)}</p>}
                  {s.steps?.length ? (
                    <ol className="doc-steps">
                      {s.steps.map((step) => (
                        <li key={step.title}>
                          <strong>{step.title}</strong>
                          <p>{renderCopy(step.body)}</p>
                        </li>
                      ))}
                    </ol>
                  ) : null}
                  {s.items?.length ? (
                    <ul className="doc-list">
                      {s.items.map((item) => (
                        <li key={item.title}>
                          <strong>{item.title}</strong> — {renderCopy(item.body)}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {s.table?.columns?.length ? (
                    <div
                      className="doc-table-wrap"
                      tabIndex={0}
                      role="region"
                      aria-label={s.table.caption || s.title}
                    >
                      <table className="doc-table">
                        {s.table.caption ? <caption>{s.table.caption}</caption> : null}
                        <thead>
                          <tr>
                            {s.table.columns.map((col) => (
                              <th scope="col" key={col}>
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {s.table.rows.map((row, rowIndex) => (
                            <tr key={rowIndex}>
                              {row.cells.map((cell, cellIndex) =>
                                cellIndex === 0 ? (
                                  <th scope="row" key={cellIndex}>
                                    {renderCopy(cell)}
                                  </th>
                                ) : (
                                  <td key={cellIndex}>{renderCopy(cell)}</td>
                                ),
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                  {route.path === "/privacy/" && s.id === "session-replay" && (
                    <div className="doc-actions" role="group" aria-label="Microsoft Clarity preferences">
                      <button className="button" type="button" data-replay-choice="grant" aria-pressed="false">Allow session replay</button>
                      <button className="button" type="button" data-replay-choice="deny" aria-pressed="false">Turn off session replay</button>
                    </div>
                  )}
                </section>
              ))}
              {route.path !== "/contact/" && (
                <div className="doc-actions">
                  {content.ctas?.length ? (
                    content.ctas.map((cta) =>
                      cta.primary ? (
                        <a key={cta.href + cta.label} className="button primary" href={cta.href}>
                          <ImagePlus size={20} />
                          {cta.label}
                        </a>
                      ) : (
                        <a key={cta.href + cta.label} href={cta.href} className="text-link">
                          {cta.label}
                          <ArrowUpRight size={16} />
                        </a>
                      ),
                    )
                  ) : (
                    <>
                      <a className="button primary" href={interactive ? "#editor" : "/#editor"}>
                        <ImagePlus size={20} />
                        Open editor
                      </a>
                      <a href={guide && !isLab ? "/repair-lab/" : "/contact/"} className="text-link">
                        {guide && !isLab ? "See repair tests" : "Contact us"}
                        <ArrowUpRight size={16} />
                      </a>
                    </>
                  )}
                </div>
              )}
            </article>
            <Questions faq={content.faq} />
          </>
        )}
      </main>
      <SiteFooter />
      {!isPreviewDeployment() && <script src="/clarity-activity.js" defer />}
      {/* Queue events immediately with sanitized URLs. A slow analytics host
          must never hold the browser's page load open. */}
      {ga4 && (
        <script
          dangerouslySetInnerHTML={{
            __html: `if(location.hostname==='watermarkremovernow.com' && !navigator.globalPrivacyControl &&
     document.documentElement?.dataset?.privacySignal!=='1' &&
     ![navigator.doNotTrack,navigator.msDoNotTrack,window.doNotTrack].some(value=>/^(?:1|yes)$/i.test(String(value||'')))){
     window.dataLayer=window.dataLayer||[];
     window.gtag=function(){window.dataLayer.push(arguments)};
     const fields={page_location:location.origin+location.pathname,page_referrer:document.referrer.split(/[?#]/)[0],allow_google_signals:false,allow_ad_personalization_signals:false};
     gtag('set',fields);
     gtag('js',new Date());
     gtag('config','${ga4}',fields);
     const loadAnalytics=()=>{
       const analytics=document.createElement('script');
       analytics.async=true;
       analytics.src='https://www.googletagmanager.com/gtag/js?id=${ga4}';
       document.head.appendChild(analytics);
     };
     if(document.readyState==='complete') loadAnalytics();
     else window.addEventListener('load',loadAnalytics,{once:true});
   }`,
          }}
        />
      )}
    </>
  );
}
