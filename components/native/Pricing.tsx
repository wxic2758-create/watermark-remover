import { Check, ShieldCheck } from "lucide-react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Frame, Questions } from "./Frame";
import type { NativeRouteProps } from "./registry";
import { PricingOffer } from "../studio/ProOffer";

const styles = readFileSync(join(process.cwd(), "app/pricing.css"), "utf8");

const features = [
  ["Photo limit per batch or queue", "12 per batch", "100 per queue. Start another queue any time your pass is active."],
  ["Original-size downloads", "Photos and batch ZIP", "Photos and grouped ZIPs"],
  ["Selections", "One saved selection", "Multiple named templates"],
  ["Replacement logos", "Preview on one photo", "Preview, then apply to groups"],
  ["Workflow", "Review each batch", "Folder import, flagged-result review, pause, resume and retry"],
  ["Image privacy", "Photos stay on your device", "Photos and logos stay on your device"],
];

export default function Pricing(props: NativeRouteProps) {
  return <Frame {...props}>
    <style>{styles}</style>
    <div className="wrap pricing-page">
      <header className="pricing-heading">
        <h1>{props.content.h1}</h1>
        <p>{props.content.heroText}</p>
      </header>
      <div className="plan-grid">
        <section className="plan-card" aria-labelledby="free-plan">
          <h2 id="free-plan">Free</h2>
          <p className="plan-price">$0 <span>Always available</span></p>
          <ul className="plan-benefits">
            <li><Check />Edit up to 12 photos at a time</li>
            <li><Check />Queue more and continue in free batches</li>
            <li><Check />Save original-size photos and ZIPs</li>
            <li><Check />Preview a replacement logo on one photo</li>
          </ul>
          <div className="plan-action"><a className="button subtle" href="/#editor">Open free editor</a></div>
        </section>
        <section className="plan-card featured-plan" aria-labelledby="pro-plan">
          <h2 id="pro-plan">Pro</h2>
          <p className="plan-price">$9.99 <span>USD regular price for 30 days</span></p>
          <p className="plan-note">7-, 30- and 365-day passes. One payment. No automatic renewal.</p>
          <ul className="plan-benefits">
            <li><Check />Up to 100 photos per queue, with as many queues as you need while your pass is active</li>
            <li><Check />Keep multiple templates and focus review on flagged results</li>
            <li><Check />Preview a logo, then apply it to groups</li>
            <li><Check />Pause, resume or retry without starting over</li>
          </ul>
          <PricingOffer />
        </section>
      </div>
      <aside className="plan-example"><ShieldCheck aria-hidden="true" /><div>
        <h2>80 photos can go into one Pro queue</h2>
        <p>Free handles the same selection in seven batches. With Pro you queue once and work through smaller groups on your device. Both plans keep every export at its original pixel dimensions.</p>
        <p>For 250 photos, open three Pro queues of 100, 100 and 50 with the same pass. Export each queue, clear the local job, then choose the next group from the editor.</p>
      </div></aside>
      <section className="plan-compare" aria-labelledby="compare-title">
        <h2 id="compare-title">Compare Free and Pro</h2>
        <table>
          <thead><tr><th scope="col">Feature</th><th scope="col">Free</th><th scope="col">Pro</th></tr></thead>
          <tbody>{features.map(([name, free, pro]) => <tr key={name}><th scope="row">{name}</th><td>{free}</td><td>{pro}</td></tr>)}</tbody>
        </table>
      </section>
      <section className="plan-details" aria-labelledby="pass-details">
        <h2 id="pass-details">How your pass works</h2>
        <p>Choose 7 days for USD 4.99, 30 days for USD 9.99 or 365 days for USD 59.99. The time starts when payment is confirmed. All passes end after the selected period without renewing. Checkout shows your payment currency, conversion charges and applicable taxes.</p>
        <p>On another device, choose <a href="#restore-pro">Restore Pro</a> and enter the email from your Waffo receipt. Your remaining days and original expiry carry over. Photos and projects stay in the browser where you worked on them.</p>
        <p>For a refund or help with a charge, <a href="/contact/#payment-support">contact support</a> with the Waffo order reference from your receipt. Waffo reviews requests under its policy and applicable law. <a href="/terms/#pro-terms">Purchase and refund terms</a></p>
      </section>
    </div>
    <Questions faq={props.content.faq} />
  </Frame>;
}
