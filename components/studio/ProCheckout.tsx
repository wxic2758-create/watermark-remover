"use client";

import "@/app/pro-checkout.css";
import { useContext, useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { passExpiry, proPlans, ProJob, proRequest, type ProStatus } from "./pro-access";

export default function ProCheckout({ fallback, close, embedded = false }: {
  fallback: ReactNode;
  close?: () => void;
  embedded?: boolean;
}) {
  const job = useContext(ProJob);
  const [state, setStatus] = useState<ProStatus>();
  const [statusFailed, setStatusFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [recovery, showRecovery] = useState(false);
  const [code, reveal] = useState("");
  const [comingBack, setComingBack] = useState(false);
  const [selected, selectPlan] = useState("week");
  const choiceGroup = useId();
  const enabledPlans = state?.plans;
  const availablePlans = enabledPlans ? proPlans.filter((plan) => enabledPlans.includes(plan.id)) : proPlans.slice(0, 1);
  const plan = availablePlans.find((option) => option.id === selected) ?? availablePlans[0] ?? proPlans[0];
  const refresh = () => proRequest("status").then((next) => { setStatus(next); setStatusFailed(false); });
  const reconcile = () => proRequest("reconcile", { method: "POST" }).then(setStatus);
  useEffect(() => {
    setComingBack(new URLSearchParams(location.search).get("pro") === "return");
    const check = () => { if (document.visibilityState === "visible") void refresh().catch(() => setStatusFailed(true)); };
    check();
    const timer = window.setInterval(check, 8000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, []);

  async function act(work: () => Promise<void>, failure: string) {
    setBusy(true);
    setNotice("");
    try { await work(); }
    catch { setNotice(failure); }
    finally { setBusy(false); }
  }

  function prepare() {
    void act(async () => {
      try { await job?.checkpoint(); }
      catch { setNotice("Your browser couldn’t save this job. Free editing is still open. Free up browser storage before starting checkout."); return; }
      const create = async () => {
        await proRequest("session", { method: "POST" });
        setStatus(await proRequest("checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan: plan.id }) }));
      };
      if (!navigator.locks) { setNotice("Open checkout in an up-to-date browser."); return; }
      await navigator.locks.request("wmrn-pro-checkout", create);
    }, "Checkout couldn’t be prepared. Check payment status before trying again.");
  }

  function restore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const entry = String(new FormData(event.currentTarget).get("recovery") || "").trim();
    void act(async () => {
      setStatus(await proRequest("recover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: entry }) }));
      showRecovery(false);
    }, "This code couldn’t restore an active pass. Check the code, or contact support with your order reference.");
  }

  if (!state) return <p role="status">{statusFailed ? "Pro status is temporarily unavailable. The free editor is available." : "Checking Pro availability…"}</p>;
  if (!state.mode) return fallback;
  const { state: phase } = state;
  const active = phase === "active";
  return <div className="pro-checkout" data-clarity-mask="true">
    {!state.available && phase === "none" && fallback}
    {(!embedded || state.mode === "test") && <h2>{state.mode === "test" ? "Pro · Test checkout" : "Pro passes"}</h2>}
    {state.mode === "test" && <p>Use sandbox card details only. This test pass works on this preview.</p>}
    {active ? <p role="status">Pro is active until <strong>{passExpiry(state)}</strong> in your local time. Your pass is for {state.passDays ?? 7} days.</p> : !embedded && phase !== "pending" && <>
      {availablePlans.length === 1 && <p><strong>${plan.price} USD for {plan.days} days.</strong></p>}
      <p>Checkout shows your payment currency and applicable tax. Your pass starts when payment is confirmed and never renews automatically.</p>
      <p>Start as many queues as you need while your pass is active, with up to 100 photos per queue. Use folder import, templates, batch review, replacement logos and full-size ZIPs.</p>
    </>}
    {phase === "pending" && <p role="status">Waiting for payment confirmation for your {state.passDays ?? 7}-day pass. If you already paid, check again here.</p>}
    {comingBack && phase === "none" && <p role="status">Return to the browser that opened checkout, or use your recovery code after the payment is confirmed.</p>}
    {phase === "closed" && <p role="status">The last checkout closed without a confirmed payment. You can start a new checkout.</p>}
    {phase === "expired" && <p role="status">This pass expired. Any saved job stays in this browser.</p>}
    {phase === "revoked" && <p role="status">This pass was revoked after a refund or payment dispute. Your local job stays in this browser.</p>}
    {state.checkoutUrl && <p>Checkout opens a new tab. Return to this tab to keep editing.</p>}
    {state.available && !active && phase !== "pending" && availablePlans.length > 1 && <fieldset className="pro-plan-picker" disabled={busy}>
      <legend>Choose a Pro pass</legend>
      <div className="pro-plan-options">
        {availablePlans.map((option) => <label className="pro-plan-option" key={option.id}>
          <input type="radio" name={choiceGroup} checked={plan.id === option.id} onChange={() => selectPlan(option.id)} />
          <span>{option.days} days</span>
          <strong>${option.price} USD</strong>
        </label>)}
      </div>
    </fieldset>}
    <div className={close ? "dialog-actions" : "doc-actions"}>
      {active && (job ? <button className="button dark" type="button" onClick={() => { close?.(); job.openBatch(); }}>Open Pro batch workspace</button> :
        <a className="button dark" href="/#pro-access">Open Pro batch workspace</a>)}
      {state.available && !active && phase !== "pending" && <button className="button dark" type="button" disabled={busy} onClick={prepare}>Buy Pro for ${plan.price}</button>}
      {state.checkoutUrl && <a className="button dark" href={state.checkoutUrl} target="_blank" rel="noopener noreferrer">Continue to Waffo checkout</a>}
      {phase === "pending" && <button className="button subtle" type="button" disabled={busy}
        onClick={() => void act(reconcile, "Payment status is temporarily unavailable.")}>Check payment status</button>}
      {close && !embedded && <button className="button subtle" type="button" onClick={close}>Continue free</button>}
    </div>
    <div className="pro-recovery-actions">
    {(active || phase === "pending") && <p><button type="button" className="button subtle" disabled={busy}
      onClick={() => void act(async () => reveal((await proRequest<{ code: string }>("recovery-code", { method: "POST" })).code), "The recovery code is temporarily unavailable.")}>Show recovery code</button></p>}
    {!active && phase !== "pending" && <p><button className="button subtle" type="button" onClick={() => showRecovery(!recovery)} aria-expanded={recovery}>Restore a pass</button></p>}
    </div>
    {code && <label>Store this private code somewhere safe. It restores your pass in another browser. Photos and projects stay on this device.
      <input type="text" readOnly value={code} spellCheck={false} autoComplete="off" onFocus={(e) => e.currentTarget.select()} data-clarity-mask="true" />
    </label>}
    {recovery && <form onSubmit={restore} data-clarity-mask="true">
      <label>Recovery code <input required type="text" name="recovery" maxLength={43} autoComplete="off" spellCheck={false} autoCapitalize="none" data-clarity-mask="true" /></label>
      <button type="submit" className="button subtle" disabled={busy}>Restore access</button>
    </form>}
    {notice && <p role="alert">{notice}</p>}
    <p className="pro-payment-links"><a href="/terms/#pro-terms">Purchase and refund terms</a> · <a href="/privacy/#pro-privacy">Payment privacy</a> · <a href="/contact/#payment-support">Payment help</a></p>
  </div>;
}
