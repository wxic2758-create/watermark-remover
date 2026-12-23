"use client";

import "@/app/pro-checkout.css";
import { useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { firstMonth, passExpiry, proPlans, ProError, ProJob, proRequest, type ProStatus } from "./pro-access";
import ProRestore from "./ProRestore";
import PricingCards from "./PricingCards";

export default function ProCheckout({ fallback, close, embedded = false, initialOffer = false, restoreOnly = false, pricing = false, onStatus, editorOffer }: {
  fallback: ReactNode;
  close?: () => void;
  embedded?: boolean;
  initialOffer?: boolean;
  restoreOnly?: boolean;
  pricing?: boolean;
  onStatus?: (next: ProStatus) => void;
  editorOffer?: { free: ReactNode; compare: ReactNode };
}) {
  const job = useContext(ProJob);
  const [state, setStatus] = useState<ProStatus>();
  const [statusFailed, setStatusFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [recovery, showRecovery] = useState(false);
  const [restored, setRestored] = useState(false);
  const [comingBack, setComingBack] = useState(false);
  const [selected, selectPlan] = useState("month");
  const [offer, setOffer] = useState(initialOffer);
  const [verification, setVerification] = useState<"email" | "code">();
  const [email, setEmail] = useState("");
  const [verificationNotice, setVerificationNotice] = useState("");
  const choiceGroup = useId();
  const pricingAction = useRef<HTMLElement>(null);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const phase = state?.state;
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
    const hashChanged = () => showRecovery(location.hash === "#restore-pro");
    if (!close) {
      hashChanged();
      window.addEventListener("hashchange", hashChanged);
    }
    const check = () => { if (document.visibilityState === "visible") void refresh().catch(() => setStatusFailed(true)); };
    check();
    const timer = window.setInterval(check, 8000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("hashchange", hashChanged);
    };
  }, []);
  useEffect(() => {
    if (pricing && !recovery && (verification || phase === "pending" || restored || notice)) {
      pricingAction.current?.focus();
    }
  }, [pricing, verification, phase, restored, recovery, notice]);

  async function act(work: () => Promise<void>, failure: string) {
    setBusy(true);
    setNotice("");
    try { await work(); }
    catch { setNotice(failure); }
    finally { setBusy(false); }
  }

  const discountAvailable = offer && ["verify", "eligible"].includes(state?.firstMonth ?? "");
  const discounted = discountAvailable && plan.id === "month";
  const price = discounted ? firstMonth.price : plan.price;

  function prepare(choice = plan) {
    const firstPurchase = discountAvailable && choice.id === "month";
    if (choice.id !== plan.id) setVerificationNotice("");
    selectPlan(choice.id);
    setNotice("");
    if (firstPurchase && state?.firstMonth === "verify") {
      setVerification("email");
      return;
    }
    setVerification(undefined);
    void act(async () => {
      try { await job?.checkpoint(); }
      catch { setNotice("Your browser couldn’t save this job. Free editing is still open. Free up browser storage before starting checkout."); return; }
      const create = async () => {
        await proRequest("session", { method: "POST" });
        update(await proRequest("checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan: choice.id, firstMonth: firstPurchase }) }));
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

  if (pricing && !state) return <>
    <PricingCards />
    {statusFailed && <p role="status">Pro status is temporarily unavailable. <button type="button" className="button subtle"
      onClick={() => void refresh().catch(() => setStatusFailed(true))}>Retry</button></p>}
  </>;
  const editorFooter = editorOffer && <>{editorOffer.free}<div className="upgrade-links">{editorOffer.compare}</div></>;
  if (!state) return <>{statusFailed
    ? <div><p role="status">Pro status is temporarily unavailable. The free editor is available.</p><button type="button" className="button subtle" onClick={() => void refresh().catch(() => setStatusFailed(true))}>Retry</button></div>
    : <p role="status">Checking Pro availability…</p>}{editorFooter}</>;
  if (!state.mode) return pricing ? <><PricingCards />{fallback}</> : <>{fallback}{editorFooter}</>;
  const active = phase === "active";
  const restorePanel = (recovery || restoreOnly) && !active && <ProRestore available={state.restoreAvailable === true}
      done={(next) => { setRestored(true); update(next); showRecovery(false); }}
      back={() => {
        if (restoreOnly) close?.();
        else {
          if (!close && location.hash === "#restore-pro") history.replaceState(history.state, "", "#pro");
          showRecovery(false);
          if (editorOffer) requestAnimationFrame(() => restoreButton.current?.focus());
        }
      }} />;
  if (!pricing && restorePanel) return <div className="pro-checkout">{restorePanel}{editorFooter}</div>;
  const pendingPlan = proPlans.find((option) => option.days === state.passDays) ?? proPlans[0];
  const pendingPrice = state.firstMonthOrderPrice ?? pendingPlan.price;
  const statusMessages = <>
    {active ? <p role="status">{restored ? "Pro restored." : comingBack ? "Payment confirmed." : "Pro is active."}{" "}
      {state.remainingDays != null && <strong>{state.remainingDays} {state.remainingDays === 1 ? "day" : "days"} remaining.</strong>}{" "}
      Your {state.passDays ?? 7}-day pass expires on <strong>{passExpiry(state)}</strong> in your local time.</p> : !embedded && phase !== "pending" && <>
      {availablePlans.length === 1 && <p><strong>${plan.price} USD for {plan.days} days.</strong></p>}
      <p>Checkout shows your payment currency and applicable tax. Your pass starts when payment is confirmed and never renews automatically.</p>
      <p>Start as many queues as you need while your pass is active, with up to 100 photos per queue. Use folder import, templates, batch review, replacement logos and full-size ZIPs.</p>
    </>}
    {phase === "pending" && <p role="status">Checkout for {pendingPlan.days} days · ${pendingPrice} USD before tax. If you already paid, check payment status.</p>}
    {comingBack && active && <p>On another device, choose Restore Pro and use the email from your Waffo receipt. Photos, logos and edits stay here.</p>}
    {comingBack && phase === "none" && <p role="status">Already paid? Choose Restore Pro and use the email from your Waffo receipt.</p>}
    {phase === "closed" && <p role="status">The last checkout closed without a confirmed payment. You can start a new checkout.</p>}
    {phase === "expired" && <p role="status">This pass expired. Any saved job stays in this browser.</p>}
    {phase === "revoked" && <p role="status">This pass was revoked after a refund or payment dispute. Your local job stays in this browser.</p>}
    {offer && phase !== "pending" && !active && !state.firstMonth && <p role="status">The first-purchase offer is unavailable right now.</p>}
    {offer && phase !== "pending" && !active && state.firstMonth === "ineligible" && <p role="status">This checkout doesn’t qualify for the first-purchase price. If you already opened a discounted checkout, use that tab or try again after it expires.</p>}
    {state.checkoutUrl && <p>Checkout opens a new tab. Return to this tab to keep editing.</p>}
  </>;
  const verificationForm = discounted && verification && <form className="pro-verification" onSubmit={verify}>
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
    </form>;
  const actions = <>
      {active && (job ? <button className="button dark" type="button" onClick={() => { close?.(); job.openBatch(); }}>Open Pro batch workspace</button> :
        <a className="button dark" href="/#pro-access">Open Pro batch workspace</a>)}
      {!pricing && state.available && !active && phase !== "pending" && !(discounted && verification) && <button className="button pro-buy" type="button" disabled={busy} onClick={() => prepare()}>Get {plan.days} days for ${price} USD</button>}
      {state.checkoutUrl && <a className="button pro-buy" href={state.checkoutUrl} target="_blank" rel="noopener noreferrer">Continue to Waffo checkout</a>}
      {phase === "pending" && <button className="button subtle" type="button" disabled={busy}
        onClick={() => void act(reconcile, "Payment status is temporarily unavailable.")}>Check payment status</button>}
      {close && !embedded && <button className="button subtle" type="button" onClick={close}>Continue free</button>}
  </>;
  if (pricing) {
    const canBuy = state.available && !active && phase !== "pending" && !busy;
    const showPanel = state.mode === "test" || !state.available || phase !== "none" || comingBack ||
      Boolean(verificationForm || verificationNotice || notice || (offer && !discountAvailable));
    return <div className="pro-checkout" data-clarity-mask="true">
      {restorePanel && <div className="pricing-action-panel pricing-restore-panel">{restorePanel}</div>}
      <PricingCards buy={prepare} available={canBuy ? availablePlans
        .filter((option) => !(verificationForm && option.id === plan.id)).map((option) => option.id) : []}
        discount={(!active && discountAvailable) || (phase === "pending" && state.firstMonthOrderPrice === firstMonth.price)} />
      {showPanel && <section className="pricing-action-panel" ref={pricingAction} tabIndex={-1} aria-label="Pass status and checkout">
        {state.mode === "test" && <p>Use sandbox card details only. This test pass works on this preview.</p>}
        {!state.available && phase === "none" && fallback}
        {statusMessages}
        {verificationForm}
        {discounted && verificationNotice && <p role="status">{verificationNotice}</p>}
        {(active || phase === "pending") && <div className="doc-actions">{actions}</div>}
        {notice && <p role="alert">{notice}</p>}
      </section>}
    </div>;
  }
  const choosePlan = (id: string) => {
    selectPlan(id);
    setVerification(undefined);
    setNotice("");
  };
  const canChoosePlan = state.available && !active && phase !== "pending" && !verificationForm;
  if (editorOffer) return <div className="pro-checkout" data-clarity-mask="true">
    {!state.available && phase === "none" && fallback}
    {state.mode === "test" && <p className="upgrade-test">Test checkout</p>}
    {statusMessages}
    {canChoosePlan && <>
      <fieldset className="upgrade-plans" disabled={busy}>
        <legend className="visually-hidden">Choose a Pro pass</legend>
        {[...availablePlans.filter((option) => option.id !== "week"), ...availablePlans.filter((option) => option.id === "week")].map((option) => {
          const week = option.id === "week";
          return <label className={week ? "upgrade-option upgrade-week" : "upgrade-option"} key={option.id}>
            <span className="upgrade-option-title">
              <input type="radio" name={choiceGroup} checked={plan.id === option.id} onChange={() => choosePlan(option.id)} />
              <span>{option.days} days</span>
            </span>
            {option.id === "year" ? <>
              <span className="upgrade-option-price">≈ ${Math.round(Number(option.price) / 12)}<small>/month</small></span>
              <strong className="upgrade-option-detail">${option.price} USD paid once</strong>
            </> : <>
              <span className="upgrade-option-price">${option.id === "month" && discountAvailable ? firstMonth.price : option.price}<small> USD</small></span>
              {option.id === "month" && <span className="upgrade-recommended">Recommended</span>}
            </>}
          </label>;
        })}
      </fieldset>
      <p className="upgrade-terms">One-time payment · No automatic renewal</p>
    </>}
    {verificationForm}
    {verificationForm && <button type="button" className="button subtle" disabled={busy}
      onClick={() => setVerification(undefined)}>Back to passes</button>}
    {discounted && verificationNotice && <p role="status">{verificationNotice}</p>}
    <div className="dialog-actions upgrade-actions">{actions}</div>
    {notice && <p role="alert">{notice}</p>}
    {editorOffer.free}
    <div className="upgrade-links">
      {!active && <button className="text-link" type="button" ref={restoreButton} onClick={() => showRecovery(true)}>Restore Pro</button>}
      {editorOffer.compare}
    </div>
    <p className="pro-payment-links"><a href="/terms/#pro-terms">Purchase terms</a> · <a href="/privacy/#pro-privacy">Payment privacy</a> · <a href="/contact/#payment-support">Payment help</a></p>
  </div>;
  return <div className="pro-checkout" data-clarity-mask="true">
    {!state.available && phase === "none" && fallback}
    {(!embedded || state.mode === "test" || restoreOnly) && <h2>{restoreOnly ? "Restore Pro" : state.mode === "test" ? "Pro · Test checkout" : "Pro passes"}</h2>}
    {state.mode === "test" && <p>Use sandbox card details only. This test pass works on this preview.</p>}
    {statusMessages}
    {!active && <p className="pro-recovery-actions"><button className="button subtle" type="button"
      onClick={() => showRecovery(true)}>Restore Pro</button></p>}
    {state.available && !active && phase !== "pending" && availablePlans.length > 1 && <fieldset className="pro-plan-picker" disabled={busy}>
      <legend>Choose a Pro pass</legend>
      <div className="pro-plan-options">
        {availablePlans.map((option) => <label className={`pro-plan-option ${option.id === "month" ? "pro-plan-month" : ""}`} key={option.id}>
          <input type="radio" name={choiceGroup} checked={plan.id === option.id} onChange={() => choosePlan(option.id)} />
          <span>{option.days} days</span>
          <strong>{option.id === "month" && discountAvailable
            ? <><del>${option.price}</del> ${firstMonth.price} USD</> : `$${option.price} USD`}</strong>
          {option.id === "month" && <span className="pro-plan-recommended">Recommended</span>}
        </label>)}
      </div>
    </fieldset>}
    {verificationForm}
    {discounted && verificationNotice && <p role="status">{verificationNotice}</p>}
    <div className={close ? "dialog-actions" : "doc-actions"}>{actions}</div>
    {notice && <p role="alert">{notice}</p>}
    <p className="pro-payment-links"><a href="/terms/#pro-terms">Purchase and refund terms</a> · <a href="/privacy/#pro-privacy">Payment privacy</a> · <a href="/contact/#payment-support">Payment help</a></p>
  </div>;
}
