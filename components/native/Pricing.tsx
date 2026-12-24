import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Frame, Questions } from "./Frame";
import type { NativeRouteProps } from "./registry";
import { PricingOffer } from "../studio/ProOffer";

const styles = readFileSync(join(process.cwd(), "app/pricing.css"), "utf8");

const features = [
  ["Photos per batch or queue", "Up to 12 per batch", "Up to 100 per queue · Unlimited repeat queues while active"],
  ["Original-size lossless export", "Single photos & batch ZIP", "Single photos & grouped full-size ZIPs"],
  ["Watermark removal tools", "AI auto-detect + manual brush", "AI auto-detect + manual brush + batch QA review"],
  ["Replacement logos", "Preview on 1 photo", "Preview, then batch-apply across groups"],
  ["Selection templates", "1 saved selection", "Multiple named templates"],
  ["Large-batch workflow", "Manual batch by batch", "Folder import, flagged-result review, pause, resume & retry"],
  ["Multi-device Pro sync", "No sign-in needed", "Sign in with Google to sync remaining Pro days anywhere"],
  ["Image privacy", "100% on-device (no uploads)", "100% on-device (photos & logos never uploaded)"],
];

export default function Pricing(props: NativeRouteProps) {
  return (
    <Frame {...props}>
      <style>{styles}</style>
      <div className="wrap pricing-page">
        <header className="pricing-heading">
          <p className="pricing-eyebrow">One-time Pro passes · Never auto-renews</p>
          <h1>{props.content.h1}</h1>
          <p className="pricing-subtitle">{props.content.heroText}</p>
        </header>
        <PricingOffer />
        <section className="plan-compare" aria-labelledby="compare-title">
          <div className="plan-compare-head">
            <h2 id="compare-title">Free vs Pro at a glance</h2>
            <p>Every Pro pass unlocks the full toolset. Choose the duration that fits your workload.</p>
          </div>
          <div className="plan-compare-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Feature</th>
                  <th scope="col">Free ($0)</th>
                  <th scope="col" className="col-pro">Pro Pass</th>
                </tr>
              </thead>
              <tbody>
                {features.map(([name, free, pro]) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    <td>{free}</td>
                    <td className="col-pro">{pro}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="plan-details" aria-labelledby="pass-details">
          <h2 id="pass-details">How your pass works</h2>
          <p>
            Access starts as soon as payment is confirmed and ends automatically after 7, 30 or 365 days — no subscription to cancel.
            Sign in with Google on any device to sync your remaining Pro days automatically. Your photos, logos and drafts always stay locally in your browser.
          </p>
          <p>
            Bought an earlier pass without Google? <a href="#restore-pro">Restore with your receipt email</a>.
            For a refund or billing question, <a href="/contact/#payment-support">contact support</a> with your Waffo order reference.{" "}
            <a href="/terms/#pro-terms">Purchase and refund terms</a>
          </p>
        </section>
      </div>
      <Questions faq={props.content.faq} />
    </Frame>
  );
}
