"use client";

import "@/app/pro-checkout.css";
import { useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Check } from "lucide-react";
import { firstMonth, passExpiry, proPlans, ProError, ProJob, proRequest, type ProStatus } from "./pro-access";
import { googleStartUrl, markGoogleSignInStart, notifyAccountChanged, useAuthAccount } from "./HeaderAccount";
import { track } from "./events";
import ProRestore from "./ProRestore";
import PricingCards, { type Plan } from "./PricingCards";

const VALID_PLANS = new Set(proPlans.map((plan) => plan.id));

function annualMonthly(price: string) {
  return (Number(price) / 12).toFixed(2);
}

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
  const account = useAuthAccount();
  const [state, setStatus] = useState<ProStatus>();
  const [statusFailed, setStatusFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [recovery, showRecovery] = useState(false);
  const [restored, setRestored] = useState(false);
  const [comingBack, setComingBack] = useState(false);
  const [selected, selectPlan] = useState("month");
  const [offer, setOffer] = useState(initialOffer);
  const [guestMode, setGuestMode] = useState(false);
  const [verification, setVerification] = useState<"email" | "code">();
  const [email, setEmail] = useState("");
  const [verificationNotice, setVerificationNotice] = useState("");
  const autoCheckoutRef = useRef<string | null>(null);
  const trackedPricingOffer = useRef(false);
  const choiceGroup = useId();
  const pricingAction = useRef<HTMLElement>(null);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const phase = state?.state;
  const enabledPlans = state?.plans;
  const availablePlans = enabledPlans ? proPlans.filter((plan) => enabledPlans.includes(plan.id)) : proPlans.slice(0, 1);
  const plan = availablePlans.find((option) => option.id === selected) ?? availablePlans[0] ?? proPlans[0];
  const isSignedIn = account.status === "signed-in" || state?.signedIn === true;
  const signInReady = account.status === "signed-out" && account.signInReady;
  const signedInEmail = account.status === "signed-in" ? account.user.email : state?.accountEmail;

  const update = (next: ProStatus) => {
    setStatus(next);
    onStatus?.(next);
  };
  const refresh = () => proRequest("status").then((next) => { update(next); setStatusFailed(false); return next; });
  const reconcile = () => proRequest("reconcile", { method: "POST" }).then((next) => {
    update(next);
    if (next.state === "active") notifyAccountChanged();
    return next;
  });

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    setComingBack(query.get("pro") === "return");
    if (query.get("offer") === "first-month") setOffer(true);
    const autoPlan = query.get("auto_checkout");
    if (autoPlan && VALID_PLANS.has(autoPlan)) {
      autoCheckoutRef.current = autoPlan;
      selectPlan(autoPlan);
    }
    const authError = query.get("auth_error");
    if (authError) {
      setNotice("Google sign-in didn’t complete. Try again or continue checkout without Google.");
    }
    const hashChanged = () => showRecovery(location.hash === "#restore-pro");
    if (!close) {
      hashChanged();
      window.addEventListener("hashchange", hashChanged);
    }
    const check = () => {
      if (document.visibilityState === "visible") {
        void refresh().then((next) => {
          if (next.state === "active") notifyAccountChanged();
        }).catch(() => setStatusFailed(true));
      }
    };
    check();
    const timer = window.setInterval(check, 8000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("wmrn-account-refresh", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("wmrn-account-refresh", check);
      window.removeEventListener("hashchange", hashChanged);
    };
  }, []);

  useEffect(() => {
    if (pricing && !recovery && (verification || phase === "pending" || restored || notice)) {
      pricingAction.current?.focus();
    }
  }, [pricing, verification, phase, restored, recovery, notice]);

  async function act(work: () => Promise<void>, failure: string, activePlanId?: string) {
    setBusy(true);
    if (activePlanId) setBusyPlan(activePlanId);
    setNotice("");
    try { await work(); }
    catch { setNotice(failure); }
    finally {
      setBusy(false);
      setBusyPlan(null);
    }
  }

  const discountAvailable = offer && ["verify", "eligible"].includes(state?.firstMonth ?? "");
  const discounted = discountAvailable && plan.id === "month";
  const price = discounted ? firstMonth.price : plan.price;

  useEffect(() => {
    if (!pricing || !discountAvailable || trackedPricingOffer.current) return;
    trackedPricingOffer.current = true;
    track("first_offer_open");
  }, [pricing, discountAvailable]);

  function openCheckoutUrl(checkoutUrl: string, popup: Window | null) {
    if (popup && !popup.closed) {
      try {
        popup.opener = null;
        popup.location.href = checkoutUrl;
        return;
      } catch { /* fall back to direct navigation */ }
    }
    window.location.assign(checkoutUrl);
  }

  async function executeCheckout(choice: Plan, firstPurchase: boolean, popup: Window | null) {
    try { await job?.checkpoint(); }
    catch {
      popup?.close();
      setNotice("Your browser couldn’t save this job. Free editing is still open. Free up browser storage before starting checkout.");
      return;
    }
    let next: ProStatus | undefined;
    const create = async () => {
      await proRequest("session", { method: "POST" });
      const created = await proRequest("checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: choice.id, firstMonth: firstPurchase }),
      });
      next = created;
      update(created);
    };
    if (!navigator.locks) {
      popup?.close();
      setNotice("Open checkout in an up-to-date browser.");
      return;
    }
    track("checkout_start", firstPurchase ? { plan: choice.id, offer: "first_month" } : { plan: choice.id });
    try { await navigator.locks.request("wmrn-pro-checkout", create); }
    catch (error) {
      popup?.close();
      if (error instanceof ProError && error.message === "offer_reserved") {
        setNotice("A first-purchase checkout is already reserved. Return to the original tab or try again after it expires.");
        return;
      } else if (error instanceof ProError && error.message === "offer_ineligible") {
        await refresh();
        setNotice("The first-purchase offer is unavailable for this email. You can still buy a pass at the regular price.");
        return;
      }
      throw error;
    }
    if (next?.state === "active") {
      popup?.close();
      notifyAccountChanged();
      return;
    }
    if (next?.checkoutUrl) {
      openCheckoutUrl(next.checkoutUrl, popup);
    } else {
      popup?.close();
    }
  }

  function prepare(choice: Plan = plan, forceGuest = false) {
    if (busy) return;
    if (choice.id !== plan.id) setVerificationNotice("");
    selectPlan(choice.id);
    setNotice("");

    // Resume an already-open checkout immediately without making the user hunt for a second button.
    if (state?.state === "pending" && state.checkoutUrl) {
      track("checkout_start", { plan: choice.id });
      if (pricing) window.location.assign(state.checkoutUrl);
      else openCheckoutUrl(state.checkoutUrl, window.open("", "_blank"));
      return;
    }

    const firstPurchase = discountAvailable && choice.id === "month";
    const useGoogleFirst = !isSignedIn && signInReady && !guestMode && !forceGuest;
    if (useGoogleFirst) {
      setBusy(true);
      setBusyPlan(choice.id);
      void (async () => {
        try { await job?.checkpoint(); }
        catch {
          setBusy(false);
          setBusyPlan(null);
          setNotice("Your browser couldn’t save this job. Free editing is still open. Free up browser storage before starting checkout.");
          return;
        }
        markGoogleSignInStart();
        const returnTo = `/pricing/?auto_checkout=${choice.id}${firstPurchase ? "&offer=first-month" : ""}#pro`;
        window.location.assign(googleStartUrl(returnTo));
      })();
      return;
    }

    if (firstPurchase && state?.firstMonth === "verify") {
      setVerification("email");
      return;
    }
    setVerification(undefined);
    // Open a tab synchronously inside the click gesture for editor modal checkouts so mobile Safari/Chrome won't block it.
    const popup = pricing ? null : window.open("", "_blank");
    void act(
      () => executeCheckout(choice, firstPurchase, popup),
      "Checkout couldn’t be prepared. Check payment status before trying again.",
      choice.id,
    ).catch(() => { popup?.close(); });
  }

  // Seamless post-Google-login continuation: user picked a plan, signed in with Google, now jump straight to Waffo!
  useEffect(() => {
    const pendingAuto = autoCheckoutRef.current;
    if (!pendingAuto || !state || busy) return;
    if (!isSignedIn) return;
    autoCheckoutRef.current = null;
    try {
      const cleaned = new URL(window.location.href);
      cleaned.searchParams.delete("auto_checkout");
      history.replaceState(history.state, "", cleaned.pathname + cleaned.search + cleaned.hash);
    } catch { /* ignore */ }
    if (state.state === "active") {
      notifyAccountChanged();
      return;
    }
    if (state.state === "pending" && state.checkoutUrl) {
      window.location.assign(state.checkoutUrl);
      return;
    }
    if (!state.available) return;
    const chosen = availablePlans.find((entry) => entry.id === pendingAuto) ?? availablePlans[0];
    if (!chosen) return;
    const firstPurchase = offer && state.firstMonth === "eligible" && chosen.id === "month";
    void act(
      () => executeCheckout(chosen, firstPurchase, null),
      "Checkout couldn’t be opened automatically. Click your chosen pass below to retry.",
      chosen.id,
    );
  }, [state, isSignedIn, busy, offer]);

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
    const popup = pricing ? null : window.open("", "_blank");
    void act(async () => {
      const next = await proRequest("offer-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: String(form.get("verification") || "").trim() }),
      });
      update(next);
      setVerification(undefined);
      if (next.firstMonth === "eligible") {
        setVerificationNotice(`Email verified. Opening your $${firstMonth.price} USD checkout…`);
        await executeCheckout(plan, true, popup);
      } else {
        popup?.close();
      }
    }, "That code couldn’t be verified. Check the code or request a new one.").catch(() => { popup?.close(); });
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
    done={(next) => { setRestored(true); update(next); showRecovery(false); notifyAccountChanged(); }}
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
    </>}
    {phase === "pending" && <p role="status">Checkout ready for {pendingPlan.days} days · ${pendingPrice} USD before tax. If you already paid, check payment status.</p>}
    {comingBack && active && <p>{isSignedIn ? `Linked to ${signedInEmail} — sign in with Google on any device to keep using your remaining days.` : "Sign in with Google or use Restore with receipt email on another device. Photos, logos and edits stay here."}</p>}
    {comingBack && phase === "none" && <p role="status">Already paid? Sign in with your Google account or <button type="button" className="pro-legacy-link" onClick={() => showRecovery(true)}>restore with your receipt email</button>.</p>}
    {phase === "closed" && <p role="status">The last checkout closed without a confirmed payment. You can start a new checkout.</p>}
    {phase === "expired" && <p role="status">This pass expired. Any saved job stays in this browser.</p>}
    {phase === "revoked" && <p role="status">This pass was revoked after a refund or payment dispute. Your local job stays in this browser.</p>}
    {offer && phase !== "pending" && !active && !state.firstMonth && <p role="status">The first-purchase offer is unavailable right now.</p>}
    {offer && phase !== "pending" && !active && state.firstMonth === "ineligible" && <p role="status">This account doesn’t qualify for the first-purchase price. You can still purchase any regular pass.</p>}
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
      <button type="submit" className="button pro-buy" disabled={busy}>{verification === "email" ? "Send verification code" : "Verify & open checkout"}</button>
      {verification === "code" && <button type="button" className="button subtle" disabled={busy} onClick={() => setVerification("email")}>Change email or resend</button>}
    </div>
  </form>;

  const ctaLabel = busy
    ? "Opening secure checkout…"
    : !isSignedIn && signInReady && !guestMode
      ? `Continue with Google · $${price} USD`
      : `Pay $${price} USD · ${plan.days}-day Pro`;

  const actions = <>
    {active && (job ? <button className="button dark" type="button" onClick={() => { close?.(); job.openBatch(); }}>Open Pro batch workspace</button> :
      <a className="button dark" href="/#pro-access">Open Pro batch workspace</a>)}
    {!pricing && state.available && !active && phase !== "pending" && !(discounted && verification) && (
      <button className="button pro-buy" type="button" disabled={busy} onClick={() => prepare()}>
        <span>{ctaLabel}</span>
        {!busy && <ArrowRight size={17} aria-hidden="true" />}
      </button>
    )}
    {state.checkoutUrl && (
      <a className="button pro-buy" href={state.checkoutUrl} target={pricing ? undefined : "_blank"} rel={pricing ? undefined : "noopener noreferrer"}>
        Open Waffo checkout
        <ArrowRight size={17} aria-hidden="true" />
      </a>
    )}
    {phase === "pending" && <button className="button subtle" type="button" disabled={busy}
      onClick={() => void act(async () => { await reconcile(); }, "Payment status is temporarily unavailable.")}>Check payment status</button>}
    {close && !embedded && <button className="button subtle" type="button" onClick={close}>Continue free</button>}
  </>;

  if (pricing) {
    const canBuy = state.available && !active && !busy;
    const showPanel = state.mode === "test" || !state.available || phase !== "none" || comingBack ||
      Boolean(verificationForm || verificationNotice || notice || (offer && !discountAvailable));
    return <div className="pro-checkout" data-clarity-mask="true">
      {isSignedIn && signedInEmail && (
        <div className={`pricing-account-bar${active ? " is-active" : ""}`}>
          <p>
            {active
              ? <><strong>Pro active · {state.remainingDays} {state.remainingDays === 1 ? "day" : "days"} left</strong> ({signedInEmail})</>
              : <>Signed in as <strong>{signedInEmail}</strong> · 1-click checkout with automatic cross-device Pro sync</>}
          </p>
          {active && <a className="button dark small" href="/#pro-access">Open Pro workspace</a>}
        </div>
      )}
      {restorePanel && <div className="pricing-action-panel pricing-restore-panel">{restorePanel}</div>}
      <PricingCards
        buy={(choice) => prepare(choice)}
        available={canBuy ? availablePlans
          .filter((option) => !(verificationForm && option.id === plan.id)).map((option) => option.id) : []}
        discount={(!active && discountAvailable) || (phase === "pending" && state.firstMonthOrderPrice === firstMonth.price)}
        busyPlan={busyPlan}
      />
      {!active && (
        <div className="pricing-helper-links">
          {!isSignedIn && signInReady ? (
            <>
              <span>{guestMode ? "Guest checkout active (no Google sign-in)." : "Pass links to your Google account for instant multi-device access."}</span>
              <button type="button" className="text-link" onClick={() => setGuestMode((prev) => !prev)}>
                {guestMode ? "Use Google sign-in instead" : "Buy without Google"}
              </button>
            </>
          ) : (
            <span>Checkout displays local payment currency and applicable tax before you pay.</span>
          )}
          <button type="button" className="text-link" onClick={() => showRecovery(true)}>
            Restore older email order
          </button>
        </div>
      )}
      {showPanel && <section className="pricing-action-panel" ref={pricingAction} tabIndex={-1} aria-label="Pass status and checkout">
        {state.mode === "test" && <p>Sandbox test mode active. No real charge occurs on this preview.</p>}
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
    {state.mode === "test" && <p className="upgrade-test">Sandbox test checkout</p>}
    {statusMessages}
    {canChoosePlan && <>
      <ul className="upgrade-perks" aria-label="Included with Pro">
        <li><Check size={14} strokeWidth={2.7} aria-hidden="true" />100 photos / queue</li>
        <li><Check size={14} strokeWidth={2.7} aria-hidden="true" />Unlimited queues</li>
        <li><Check size={14} strokeWidth={2.7} aria-hidden="true" />Batch logo &amp; lossless ZIP</li>
        <li><Check size={14} strokeWidth={2.7} aria-hidden="true" />One-time · No auto-renew</li>
      </ul>
      <fieldset className="upgrade-plans" disabled={busy}>
        <legend className="visually-hidden">Choose a Pro pass</legend>
        {[...availablePlans.filter((option) => option.id !== "week"), ...availablePlans.filter((option) => option.id === "week")].map((option) => {
          const week = option.id === "week";
          const annual = option.id === "year";
          const isMonth = option.id === "month";
          return <label className={`upgrade-option${week ? " upgrade-week" : ""}${isMonth ? " upgrade-popular" : ""}`} key={option.id}>
            <span className="upgrade-option-head">
              <span className="upgrade-option-title">
                <input type="radio" name={choiceGroup} checked={plan.id === option.id} onChange={() => choosePlan(option.id)} />
                <span>{option.days} days</span>
              </span>
              {isMonth && <span className="upgrade-pill-popular">{discountAvailable ? "20% off" : "Most popular"}</span>}
              {annual && <span className="upgrade-pill-value">Save 50%</span>}
            </span>
            {annual ? <>
              <span className="upgrade-option-price">${annualMonthly(option.price)}<small>/mo</small></span>
              <strong className="upgrade-option-detail">${option.price} USD paid once</strong>
            </> : week ? (
              <span className="upgrade-option-price">${option.price}<small> USD · Quick 1-week</small></span>
            ) : <>
              <span className="upgrade-option-price">
                {discountAvailable && <del>${option.price}</del>}
                {" "}${discountAvailable ? firstMonth.price : option.price}<small> USD</small>
              </span>
              <span className="upgrade-option-detail">One-time · ~${discountAvailable ? "0.27" : "0.33"}/day</span>
            </>}
          </label>;
        })}
      </fieldset>
      <p className="upgrade-terms">
        {isSignedIn
          ? `Signed in as ${signedInEmail} · Apple Pay, Google Pay, Card, Alipay & WeChat`
          : "One-time payment · Never auto-renews · Apple Pay, Google Pay & Card"}
      </p>
    </>}
    {verificationForm}
    {verificationForm && <button type="button" className="button subtle" disabled={busy}
      onClick={() => setVerification(undefined)}>Back to passes</button>}
    {discounted && verificationNotice && <p role="status">{verificationNotice}</p>}
    <div className="dialog-actions upgrade-actions">{actions}</div>
    {notice && <p role="alert">{notice}</p>}
    {editorOffer.free}
    <div className="upgrade-links">
      {!active && !isSignedIn && signInReady && (
        <button className="text-link" type="button" onClick={() => setGuestMode((prev) => !prev)}>
          {guestMode ? "Use Google sign-in" : "Buy without Google"}
        </button>
      )}
      {!active && <button className="text-link" type="button" ref={restoreButton} onClick={() => showRecovery(true)}>Restore older order</button>}
      {editorOffer.compare}
    </div>
    <p className="pro-payment-links"><a href="/terms/#pro-terms">Purchase terms</a> · <a href="/privacy/#pro-privacy">Payment privacy</a> · <a href="/contact/#payment-support">Payment help</a></p>
  </div>;

  return <div className="pro-checkout" data-clarity-mask="true">
    {!state.available && phase === "none" && fallback}
    {(!embedded || state.mode === "test" || restoreOnly) && <h2>{restoreOnly ? "Restore Pro" : state.mode === "test" ? "Pro · Test checkout" : "Pro passes"}</h2>}
    {state.mode === "test" && <p>Sandbox test mode active. No real charge occurs on this preview.</p>}
    {statusMessages}
    {state.available && !active && phase !== "pending" && availablePlans.length > 1 && <fieldset className="pro-plan-picker" disabled={busy}>
      <legend>Choose a Pro pass</legend>
      <div className="pro-plan-options">
        {availablePlans.map((option) => <label className={`pro-plan-option ${option.id === "month" ? "pro-plan-month" : ""}`} key={option.id}>
          <input type="radio" name={choiceGroup} checked={plan.id === option.id} onChange={() => choosePlan(option.id)} />
          <span>{option.days} days</span>
          <strong>{option.id === "year"
            ? `$${annualMonthly(option.price)}/mo ($${option.price})`
            : option.id === "month" && discountAvailable
              ? <><del>${option.price}</del> ${firstMonth.price} USD</> : `$${option.price} USD`}</strong>
          {option.id === "month" && <span className="pro-plan-recommended">Most popular</span>}
          {option.id === "year" && <span className="pro-plan-recommended">Save 50%</span>}
        </label>)}
      </div>
    </fieldset>}
    {verificationForm}
    {discounted && verificationNotice && <p role="status">{verificationNotice}</p>}
    <div className={close ? "dialog-actions" : "doc-actions"}>{actions}</div>
    {notice && <p role="alert">{notice}</p>}
    {!active && <p className="pro-payment-links">
      <button className="pro-legacy-link" type="button" onClick={() => showRecovery(true)}>Restore older email order</button>
      {" · "}<a href="/terms/#pro-terms">Purchase terms</a> · <a href="/privacy/#pro-privacy">Payment privacy</a> · <a href="/contact/#payment-support">Payment help</a>
    </p>}
  </div>;
}
