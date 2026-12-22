"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { study, type Audience, type OfferSource } from "@/lib/conversion";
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
  } catch { /* A blocked storage API still allows the current tab to work. */ }
  return true;
}

export default function ProOffer({ source, audience, close }: {
  source: OfferSource;
  audience: Audience;
  close: () => void;
}) {
  return (
    <Modal label={Checkout ? "Pro" : "Pro · Coming soon"} close={close}>
      <OfferEntry source={source} audience={audience} close={close} />
    </Modal>
  );
}

export function PricingOffer() {
  return <section id="pro"><OfferEntry source="pricing" audience="pricing" /></section>;
}

function OfferEntry(props: { source: OfferSource; audience: Audience; close?: () => void }) {
  const fallback = <Offer {...props} />;
  return Checkout ? <Suspense fallback={null}><Checkout fallback={fallback} close={props.close} /></Suspense> : fallback;
}

function Offer({ source, audience, close }: {
  source: OfferSource;
  audience: Audience;
  close?: () => void;
}) {
  const price = useRef<HTMLParagraphElement>(null);
  const [answer, respond] = useState<"interest" | "free">();
  const key = `${audience}.${source}`;
  function impression() {
    if (once(`${key}.seen`)) study("pro_offer_seen", audience, { source });
  }
  useEffect(() => {
    const line = price.current;
    if (!line) return;
    const watcher = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.75)) {
        impression();
        watcher.disconnect();
      }
    }, { threshold: 0.75 });
    watcher.observe(line);
    return () => watcher.disconnect();
  });
  function choose(value: "interest" | "free") {
    impression();
    if (once(`${key}.answer`)) study(value === "interest" ? "pro_interest" : "pro_continue_free", audience, { source });
    if (value === "free" && close) close();
    else respond(value);
  }
  return (
    <>
      <h2>Pro · Coming soon</h2>
      <p>Would you use one larger workspace for your batches and logo replacements?</p>
      <p ref={price}><strong>$4.99 for 7 days</strong> · One-time payment with no automatic renewal.</p>
      <p>This is a proposed price. You can share your interest now. No payment or sign-up is required, and you won’t be charged.</p>
      {answer ? (
        <p role="status">You can keep using the free editor.</p>
      ) : (
        <div className={close ? "dialog-actions" : "doc-actions"}>
          <button className="button subtle" type="button" onClick={() => choose("free")}>Continue free</button>
          <button className="button dark" type="button" onClick={() => choose("interest")}>I’m interested at $4.99</button>
        </div>
      )}
    </>
  );
}
