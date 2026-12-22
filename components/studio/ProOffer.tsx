"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { sizeBand, study, type Audience, type OfferSource } from "@/lib/conversion";
import { Modal } from "./Modal";

const Checkout = process.env.NEXT_PUBLIC_PRO_CHECKOUT === "1" ? lazy(() => import("./ProCheckout")) : null;
const seen = new Set<string>();

function once(key: string) {
  if (seen.has(key)) return false;
  seen.add(key);
  try {
    const storageKey = `wmrn.offer.${key}`;
    if (sessionStorage.getItem(storageKey)) return false;
    sessionStorage.setItem(storageKey, "1");
  } catch { /* The current tab can still record one action. */ }
  return true;
}

type OfferProps = { source: OfferSource; audience: Audience; selected?: number; close?: () => void };

export default function ProOffer(props: OfferProps & { close: () => void }) {
  return <Modal label={props.selected ? "Your batch options" : "Pro batch editing"} close={props.close} styleName="batch-offer">
    <Offer {...props} />
  </Modal>;
}

export function PricingOffer() {
  return <div id="pro"><Offer source="pricing" audience="pricing" /></div>;
}

function Offer({ source, audience, selected, close }: OfferProps) {
  const panel = useRef<HTMLDivElement>(null);
  const [interested, setInterested] = useState(false);
  const key = `${audience}.${source}`;
  const pricing = source === "pricing";
  const freeBatches = selected ? Math.ceil(selected / 12) : 0;
  const proBatches = selected ? Math.ceil(selected / 100) : 0;
  function record(event: "pro_offer_seen" | "pro_interest" | "pro_continue_free") {
    if (once(`${key}.${event}`)) study(event, audience, selected ? { source, band: sizeBand(selected) } : { source });
  }
  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        record("pro_offer_seen");
        observer.disconnect();
      }
    }, { threshold: 0.25 });
    observer.observe(element);
    return () => observer.disconnect();
  }, [key, selected]);
  const intent = <>
    <p className="pro-coming-soon">Coming soon</p>
    {interested ? <p role="status">Interest recorded. You can keep editing for free.</p> : <button type="button" className="button dark" onClick={() => {
      record("pro_offer_seen");
      record("pro_interest");
      setInterested(true);
    }}>I’m interested in Pro</button>}
    <p className="plan-note">Sharing interest is free. No account or payment is required.</p>
  </>;
  return <div className="pro-offer-content">
    {selected ? <>
      <h2>{selected} photos selected</h2>
      <dl className="batch-options">
        <div><dt>Free</dt><dd>{freeBatches} batches</dd><dd>Up to 12 photos each</dd></div>
        <div><dt>Pro</dt><dd>{proBatches === 1 ? "1 queue" : `${proBatches} queues`}</dd><dd>Up to 100 photos each</dd></div>
      </dl>
      <p>{proBatches === 1 ? `Queue all ${selected} photos together. Save templates, review flagged results and replace logos in groups.` : "Choose the editor’s next group after exporting and clearing the current queue. Templates, flagged-result review and batch logo replacement work in each queue."}</p>
    </> : !pricing && <><h2>Replace logos in batches</h2><p>Review a replacement on one photo, then apply it to a group.</p></>}
    {!pricing && <p><strong>One-time Pro passes from $4.99 USD</strong><br />One payment covers repeated queues during your pass. No automatic renewal.</p>}
    <div ref={panel} className="pro-offer-cta">
      {Checkout ? <Suspense fallback={<p role="status">Checking Pro availability…</p>}><Checkout fallback={intent} embedded close={close} /></Suspense> : intent}
    </div>
    {close && <div className="dialog-actions offer-choices">
      <button type="button" className="button subtle" onClick={() => { record("pro_offer_seen"); record("pro_continue_free"); close(); }}>Continue free{selected ? " in batches" : ""}</button>
      <a href="/pricing/" target="_blank" rel="noopener" className="text-link">Compare plans <span className="visually-hidden">(opens in a new tab)</span></a>
    </div>}
  </div>;
}
