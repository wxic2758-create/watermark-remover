"use client";

import { lazy, Suspense, useEffect, useRef, useState, type ComponentProps } from "react";
import { sizeBand, study, type Audience, type OfferSource } from "@/lib/conversion";
import { track } from "./events";
import { Modal } from "./Modal";
import PricingCards from "./PricingCards";
import { editorUpgradeStyles } from "./editor-upgrade-styles";
import { firstMonth as discount, proPlans, type ProStatus } from "./pro-access";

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

function UpgradeModal({ children, styleName = "", ...props }: ComponentProps<typeof Modal>) {
  return <Modal {...props} styleName={`batch-offer editor-upgrade ${styleName}`} fitVisualViewport>
    <style>{editorUpgradeStyles}</style>
    {children}
  </Modal>;
}

export default function ProOffer(props: OfferProps & { close: () => void; general?: boolean; restoreOnly?: boolean }) {
  const [firstMonth, setFirstMonth] = useState(false);
  const status = useRef<ProStatus | undefined>(undefined);
  const trackedUpgrade = useRef(false);
  const trackedFirstOffer = useRef(false);
  useEffect(() => {
    if (props.restoreOnly || trackedUpgrade.current) return;
    trackedUpgrade.current = true;
    track("upgrade_modal_open");
  }, [props.restoreOnly]);
  useEffect(() => {
    if (!firstMonth || trackedFirstOffer.current) return;
    trackedFirstOffer.current = true;
    track("first_offer_open");
  }, [firstMonth]);
  function dismiss() {
    const current = status.current;
    if (current && current.state !== "pending" &&
        (current.firstMonth === "verify" || current.firstMonth === "eligible") && showOnce()) {
      setFirstMonth(true);
    } else props.close();
  }

  if (props.restoreOnly && Checkout) return <UpgradeModal label="Restore Pro" close={props.close}>
    <Suspense fallback={<p role="status">Checking Pro availability…</p>}>
      <Checkout fallback={unavailable} embedded close={props.close} restoreOnly />
    </Suspense>
  </UpgradeModal>;

  if (firstMonth && Checkout) {
    const editorOffer = {
      free: <div className="upgrade-free"><button type="button" className="button subtle" onClick={props.close}>Continue free</button></div>,
      compare: <a href="/pricing/?offer=first-month#pro" target="_blank" rel="noopener" className="text-link">View pricing <span className="visually-hidden">(opens in a new tab)</span></a>,
    };
    return <UpgradeModal key="first-month" label="First-purchase offer" close={props.close} styleName="first-month-offer">
      <div className="pro-offer-content">
        <h2>{discount.percent}% off your first 30 days</h2>
        <p><del>${proPlans.find((plan) => plan.id === "month")?.price}</del> <strong>${discount.price} USD</strong> paid once · Never auto-renews.</p>
        <div className="pro-offer-cta">
          <Suspense fallback={<><p role="status">Checking Pro availability…</p>{editorOffer.free}</>}>
            <Checkout fallback={unavailable} embedded close={props.close} initialOffer editorOffer={editorOffer} />
          </Suspense>
        </div>
      </div>
    </UpgradeModal>;
  }

  return <UpgradeModal key="upgrade" label={props.selected ? "Your batch options" : props.general ? "Pro passes" : "Pro batch editing"} close={dismiss}>
    <Offer {...props} onStatus={(next) => { status.current = next; }} />
  </UpgradeModal>;
}

let pricingViewTracked = false;
export function PricingOffer() {
  useEffect(() => {
    if (pricingViewTracked) return;
    pricingViewTracked = true;
    track("pricing_view");
  }, []);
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
  const editorOffer = close && {
    free: <div className="upgrade-free">
      <button type="button" className="button subtle" onClick={() => { record("pro_offer_seen"); record("pro_continue_free"); close(); }}>
        Continue free{selected ? " in batches" : ""}
      </button>
      {selected && <span>{freeBatches} batches · up to 12 photos each</span>}
    </div>,
    compare: <a href="/pricing/" target="_blank" rel="noopener" className="text-link">Compare plans <span className="visually-hidden">(opens in a new tab)</span></a>,
  };
  const unavailableEditor = <>{unavailable}{editorOffer?.free}<div className="upgrade-links">{editorOffer?.compare}</div></>;
  return <div className="pro-offer-content">
    {selected ? <>
      <h2>{selected} photos selected</h2>
      <p>{proBatches === 1 ? `Edit all ${selected} photos in 1 queue with Pro.` : `Edit in ${proBatches} queues with Pro, up to 100 photos each.`}</p>
    </> : !pricing && <>
      <h2>{general ? "Pro passes" : "Replace logos in batches"}</h2>
      <p>{general ? "Edit up to 100 photos per queue with Pro." : "Preview a logo replacement, then apply it to a group."}</p>
    </>}
    <div ref={panel} className="pro-offer-cta">
      {Checkout ? <Suspense fallback={pricing ? <PricingCards /> : <><p role="status">Checking Pro availability…</p>{editorOffer?.free}</>}>
        <Checkout fallback={unavailable} embedded close={close} pricing={pricing} onStatus={onStatus} editorOffer={editorOffer} />
      </Suspense> : pricing ? <><PricingCards />{unavailable}</> : unavailableEditor}
    </div>
  </div>;
}
