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
        <nav className="pricing-shortcuts" aria-label="Pass shortcuts">
          <a className="button subtle" href="#restore-pro">Restore Pro</a>
          <a className="text-link" href="#plan-month">See 30-day Pro</a>
        </nav>
      </header>
      <PricingOffer />
      <p className="plan-shared">Every Pro pass includes the same tools. Access starts when payment is confirmed and ends automatically. See checkout for payment currency, conversion charges and applicable tax.</p>
      <section className="plan-compare" aria-labelledby="compare-title">
        <h2 id="compare-title">Compare Free and Pro</h2>
        <table>
          <thead><tr><th scope="col">Feature</th><th scope="col">Free</th><th scope="col">Pro</th></tr></thead>
          <tbody>{features.map(([name, free, pro]) => <tr key={name}><th scope="row">{name}</th><td>{free}</td><td>{pro}</td></tr>)}</tbody>
        </table>
      </section>
      <section className="plan-details" aria-labelledby="pass-details">
        <h2 id="pass-details">How your pass works</h2>
        <p>On another device, choose <a href="#restore-pro">Restore Pro</a> and enter the email from your Waffo receipt. Your remaining days and original expiry carry over. Photos and projects stay in the browser where you worked on them.</p>
        <p>For a refund or help with a charge, <a href="/contact/#payment-support">contact support</a> with the Waffo order reference from your receipt. Waffo reviews requests under its policy and applicable law. <a href="/terms/#pro-terms">Purchase and refund terms</a></p>
      </section>
    </div>
    <Questions faq={props.content.faq} />
  </Frame>;
}
