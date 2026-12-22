"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { sizeBand, study, type Audience, type OfferSource } from "@/lib/conversion";
import { Modal } from "./Modal";
import PricingCards from "./PricingCards";
import { firstMonth as discount, type ProStatus } from "./pro-access";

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

const unavailable = <p role="status">Pro checkout is unavailable right now. You can continue editing and exporting for free.</p>;

type OfferProps = { source: OfferSource; audience: Audience; selected?: number; close?: () => void };
const offerDismissed = "wmrn.first-month.shown";
let shown = false;

function showOnce() {
  if (shown) return false;
  shown = true;
  try {
    if (localStorage.getItem(offerDismissed)) return false;
    localStorage.setItem(offerDismissed, "1");
  } catch { /* Track the display in this page if storage is disabled. */ }
  return true;
}

export default function ProOffer(props: OfferProps & { close: () => void; general?: boolean; restoreOnly?: boolean }) {
  const [firstMonth, setFirstMonth] = useState(false);
  const status = useRef<ProStatus | undefined>(undefined);
  function dismiss() {
    const current = status.current;
    if (current && current.state !== "pending" &&
        (current.firstMonth === "verify" || current.firstMonth === "eligible") && showOnce()) {
      setFirstMonth(true);
    } else props.close();
  }

  if (props.restoreOnly && Checkout) return <Modal label="Restore Pro" close={props.close} styleName="batch-offer">
    <Suspense fallback={<p role="status">Checking Pro availability…</p>}>
      <Checkout fallback={unavailable} embedded close={props.close} restoreOnly />
    </Suspense>
  </Modal>;

  if (firstMonth && Checkout) return <Modal key="first-month" label="First-purchase offer" close={props.close} styleName="batch-offer first-month-offer">
    <h2>{discount.percent}% off your first 30 days</h2>
    <p><del>$9.99</del> <strong>${discount.price} USD</strong> for 30 days on your first Pro purchase. Save ${discount.savings}. One payment, no automatic renewal.</p>
    <Suspense fallback={<p role="status">Checking Pro availability…</p>}>
      <Checkout fallback={unavailable} embedded close={props.close} initialOffer onStatus={(next) => { status.current = next; }} />
    </Suspense>
    <div className="dialog-actions offer-choices">
      <button type="button" className="button subtle" onClick={props.close}>Continue free</button>
      <a href="/pricing/?offer=first-month#pro" target="_blank" rel="noopener" className="text-link">View pricing <span className="visually-hidden">(opens in a new tab)</span></a>
    </div>
  </Modal>;

  return <Modal key="upgrade" label={props.selected ? "Your batch options" : props.general ? "Pro passes" : "Pro batch editing"} close={dismiss} styleName="batch-offer">
    <Offer {...props} onStatus={(next) => { status.current = next; }} />
  </Modal>;
}

export function PricingOffer() {
  return <div id="pro"><div id="restore-pro"><Offer source="pricing" audience="pricing" /></div></div>;
}

function Offer({ source, audience, selected, close, general, onStatus }: OfferProps & { general?: boolean; onStatus?: (next: ProStatus) => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const key = `${audience}.${source}`;
  const pricing = source === "pricing";
  const freeBatches = selected ? Math.ceil(selected / 12) : 0;
  const proBatches = selected ? Math.ceil(selected / 100) : 0;
  function record(event: "pro_offer_seen" | "pro_continue_free") {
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
  return <div className="pro-offer-content">
    {selected ? <>
      <h2>{selected} photos selected</h2>
      <dl className="batch-options">
        <div><dt>Free</dt><dd>{freeBatches} batches</dd><dd>Up to 12 photos each</dd></div>
        <div><dt>Pro</dt><dd>{proBatches === 1 ? "1 queue" : `${proBatches} queues`}</dd><dd>Up to 100 photos each</dd></div>
      </dl>
      <p>{proBatches === 1 ? `Queue all ${selected} photos together. Save templates, review flagged results and replace logos in groups.` : "Choose the editor’s next group after exporting and clearing the current queue. Templates, flagged-result review and batch logo replacement work in each queue."}</p>
    </> : !pricing && !general && <><h2>Replace logos in batches</h2><p>Review a replacement on one photo, then apply it to a group.</p></>}
    {general && <h2>Pro passes</h2>}
    {!pricing && <p>One payment covers repeated queues during your pass. No automatic renewal.</p>}
    <div ref={panel} className="pro-offer-cta">
      {Checkout ? <Suspense fallback={pricing ? <PricingCards /> : <p role="status">Checking Pro availability…</p>}>
        <Checkout fallback={unavailable} embedded close={close} pricing={pricing} onStatus={onStatus} />
      </Suspense> : pricing ? <><PricingCards />{unavailable}</> : unavailable}
    </div>
    {close && <div className="dialog-actions offer-choices">
      <button type="button" className="button subtle" onClick={() => { record("pro_offer_seen"); record("pro_continue_free"); close(); }}>Continue free{selected ? " in batches" : ""}</button>
      <a href="/pricing/" target="_blank" rel="noopener" className="text-link">Compare plans <span className="visually-hidden">(opens in a new tab)</span></a>
    </div>}
  </div>;
}
