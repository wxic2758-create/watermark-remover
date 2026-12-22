"use client";

import "@/app/pro-checkout.css";
import { useContext, useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { firstMonth, passExpiry, proPlans, ProError, ProJob, proRequest, type ProStatus } from "./pro-access";

export default function ProCheckout({ fallback, close, embedded = false, initialOffer = false, onStatus }: {
  fallback: ReactNode;
  close?: () => void;
  embedded?: boolean;
  initialOffer?: boolean;
  onStatus?: (next: ProStatus) => void;
}) {
  const job = useContext(ProJob);
  const [state, setStatus] = useState<ProStatus>();
  const [statusFailed, setStatusFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [recovery, showRecovery] = useState(false);
  const [code, reveal] = useState("");
  const [comingBack, setComingBack] = useState(false);
  const [selected, selectPlan] = useState("month");
  const [offer, setOffer] = useState(initialOffer);
  const [verification, setVerification] = useState<"email" | "code">();
  const [email, setEmail] = useState("");
  const [verificationNotice, setVerificationNotice] = useState("");
  const choiceGroup = useId();
  const enabledPlans = state?.plans;
  const availablePlans = enabledPlans ? proPlans.filter((plan) => enabledPlans.includes(plan.id)) : proPlans.slice(0, 1);
  const plan = availablePlans.find((option) => option.id === selected) ?? availablePlans[0] ?? proPlans[0];
  const update = (next: ProStatus) => {
    setStatus(next);
    onStatus?.(next);
  };
  const refresh = () => proRequest("status").then((next) => { update(next); setStatusFailed(false); });
  const reconcile = () => proRequest("reconcile", { method: "POST" }).then(update);
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    setComingBack(query.get("pro") === "return");
    if (query.get("offer") === "first-month") setOffer(true);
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

  const discounted = offer && plan.id === "month" && ["verify", "eligible"].includes(state?.firstMonth ?? "");
  const price = discounted ? firstMonth.price : plan.price;

  function prepare() {
    if (discounted && state?.firstMonth === "verify") {
      setVerification("email");
      return;
    }
    void act(async () => {
      try { await job?.checkpoint(); }
      catch { setNotice("Your browser couldn’t save this job. Free editing is still open. Free up browser storage before starting checkout."); return; }
      const create = async () => {
        await proRequest("session", { method: "POST" });
        update(await proRequest("checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan: plan.id, firstMonth: discounted }) }));
      };
      if (!navigator.locks) { setNotice("Open checkout in an up-to-date browser."); return; }
      try { await navigator.locks.request("wmrn-pro-checkout", create); }
      catch (error) {
        if (error instanceof ProError && error.message === "offer_reserved") {
          setNotice("A first-purchase checkout is already reserved. Return to the original tab or try again after it expires.");
        } else if (error instanceof ProError && error.message === "offer_ineligible") {
          await refresh();
          setNotice("The first-purchase offer is unavailable for this email. You can still buy a pass at the regular price.");
        } else throw error;
      }
    }, "Checkout couldn’t be prepared. Check payment status before trying again.");
  }

  function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setVerificationNotice("");
    if (verification === "email") {
      void act(async () => {
        const send = async () => {
          await proRequest("session", { method: "POST" });
          await proRequest("offer-send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
        };
        try {
          if (navigator.locks) await navigator.locks.request("wmrn-pro-checkout", send);
          else await send();
        } catch (error) {
          if (error instanceof ProError && error.message === "verification_limit") {
            setVerificationNotice("Too many code requests. If you already received a code, enter it. Otherwise wait and try again.");
            setVerification("code");
            return;
          }
          throw error;
        }
        setVerification("code");
      }, "We couldn’t send your code. Check the address and try again.");
      return;
    }
    void act(async () => {
      const next = await proRequest("offer-verify", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: String(form.get("verification") || "").trim() }) });
      update(next);
      setVerification(undefined);
      if (next.firstMonth === "eligible") setVerificationNotice(`Email verified. Your 30-day first-purchase price is $${firstMonth.price} USD.`);
    }, "That code couldn’t be verified. Check the code or request a new one.");
  }

  function restore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const entry = String(new FormData(event.currentTarget).get("recovery") || "").trim();
    void act(async () => {
      update(await proRequest("recover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: entry }) }));
      showRecovery(false);
    }, "This code couldn’t restore an active pass. Check the code, or contact support with your order reference.");
  }

  if (!state) return statusFailed
    ? <div><p role="status">Pro status is temporarily unavailable. The free editor is available.</p><button type="button" className="button subtle" onClick={() => void refresh().catch(() => setStatusFailed(true))}>Retry</button></div>
    : <p role="status">Checking Pro availability…</p>;
  if (!state.mode) return fallback;
  const { state: phase } = state;
  const active = phase === "active";
  const pendingPlan = proPlans.find((option) => option.days === state.passDays) ?? proPlans[0];
  const pendingPrice = state.firstMonthOrderPrice ?? pendingPlan.price;
  return <div className="pro-checkout" data-clarity-mask="true">
    {!state.available && phase === "none" && fallback}
    {(!embedded || state.mode === "test") && <h2>{state.mode === "test" ? "Pro · Test checkout" : "Pro passes"}</h2>}
    {state.mode === "test" && <p>Use sandbox card details only. This test pass works on this preview.</p>}
    {active ? <p role="status">Pro is active until <strong>{passExpiry(state)}</strong> in your local time. Your pass is for {state.passDays ?? 7} days.</p> : !embedded && phase !== "pending" && <>
      {availablePlans.length === 1 && <p><strong>${plan.price} USD for {plan.days} days.</strong></p>}
      <p>Checkout shows your payment currency and applicable tax. Your pass starts when payment is confirmed and never renews automatically.</p>
      <p>Start as many queues as you need while your pass is active, with up to 100 photos per queue. Use folder import, templates, batch review, replacement logos and full-size ZIPs.</p>
    </>}
    {phase === "pending" && <p role="status">Checkout for {pendingPlan.days} days · ${pendingPrice} USD before tax. If you already paid, check payment status.</p>}
    {comingBack && phase === "none" && <p role="status">Return to the browser that opened checkout, or use your recovery code after the payment is confirmed.</p>}
    {phase === "closed" && <p role="status">The last checkout closed without a confirmed payment. You can start a new checkout.</p>}
    {phase === "expired" && <p role="status">This pass expired. Any saved job stays in this browser.</p>}
    {phase === "revoked" && <p role="status">This pass was revoked after a refund or payment dispute. Your local job stays in this browser.</p>}
    {offer && phase !== "pending" && !active && !state.firstMonth && <p role="status">The first-purchase offer is unavailable right now.</p>}
    {offer && phase !== "pending" && !active && state.firstMonth === "ineligible" && <p role="status">This checkout doesn’t qualify for the first-purchase price. If you already opened a discounted checkout, use that tab or try again after it expires.</p>}
    {state.checkoutUrl && <p>Checkout opens a new tab. Return to this tab to keep editing.</p>}
    {state.available && !active && phase !== "pending" && availablePlans.length > 1 && <fieldset className="pro-plan-picker" disabled={busy}>
      <legend>Choose a Pro pass</legend>
      <div className="pro-plan-options">
        {availablePlans.map((option) => <label className={`pro-plan-option ${option.id === "month" ? "pro-plan-month" : ""}`} key={option.id}>
          <input type="radio" name={choiceGroup} checked={plan.id === option.id} onChange={() => { selectPlan(option.id); setVerification(undefined); setNotice(""); }} />
          <span>{option.days} days</span>
          <strong>{option.id === "month" && offer && ["verify", "eligible"].includes(state.firstMonth ?? "")
            ? <><del>${option.price}</del> ${firstMonth.price} USD</> : `$${option.price} USD`}</strong>
          {option.id === "month" && <span className="pro-plan-recommended">Recommended</span>}
        </label>)}
      </div>
    </fieldset>}
    {discounted && verification && <form className="pro-verification" onSubmit={verify}>
      {verification === "email" ? <label>Email address
        <input type="email" autoComplete="email" maxLength={64} value={email} onChange={(event) => setEmail(event.target.value)} required />
      </label> : <label>Verification code
        <input key={email} name="verification" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}" maxLength={8} required />
      </label>}
      <p>{verification === "email" ? "Verify your email to check that this is your first purchase. Use this same email in Waffo checkout."
        : `Enter the 8-digit code sent to ${email}.`}</p>
      <div className="pro-recovery-actions">
        <button type="submit" className="button pro-buy" disabled={busy}>{verification === "email" ? "Send verification code" : "Verify email"}</button>
        {verification === "code" && <button type="button" className="button subtle" disabled={busy} onClick={() => setVerification("email")}>Change email or resend</button>}
      </div>
    </form>}
    {discounted && verificationNotice && <p role="status">{verificationNotice}</p>}
    <div className={close ? "dialog-actions" : "doc-actions"}>
      {active && (job ? <button className="button dark" type="button" onClick={() => { close?.(); job.openBatch(); }}>Open Pro batch workspace</button> :
        <a className="button dark" href="/#pro-access">Open Pro batch workspace</a>)}
      {state.available && !active && phase !== "pending" && !(discounted && verification) && <button className="button pro-buy" type="button" disabled={busy} onClick={prepare}>Get {plan.days} days for ${price} USD</button>}
      {state.checkoutUrl && <a className="button pro-buy" href={state.checkoutUrl} target="_blank" rel="noopener noreferrer">Continue to Waffo checkout</a>}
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
