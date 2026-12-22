"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ProError, proRequest, type ProStatus } from "./pro-access";

const post = { method: "POST", headers: { "Content-Type": "application/json" } };
const errors: Record<string, string> = {
  verification_limit: "Please wait before requesting another code. If one already arrived, you can still enter it.",
  invalid_email: "Enter the email address from your Waffo receipt.",
  invalid_code: "That code is incorrect, expired, or already used. Check it or request a new code.",
  no_active_pass: "There’s no active Pro pass for this email. Check the address on your Waffo receipt or contact support.",
  inactive_code: "That older recovery code couldn’t restore an active pass. Contact support with your Waffo order reference.",
  existing_pass: "This browser already has an active pass or a pending checkout. Check its payment status first.",
};

export default function ProRestore({ available, done, back }: {
  available: boolean;
  done: (status: ProStatus) => void;
  back: () => void;
}) {
  const [step, setStep] = useState<"email" | "code" | "legacy">("email");
  const [email, setEmail] = useState("");
  const [digits, setDigits] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => { if (step === "code") codeInput.current?.focus(); }, [step]);

  async function send() {
    const requestCode = async () => {
      await proRequest("session", { method: "POST" });
      await proRequest("restore-send", { ...post, body: JSON.stringify({ email }) });
    };
    await (navigator.locks ? navigator.locks.request("wmrn-pro-checkout", requestCode) : requestCode());
    setDigits("");
    setStep("code");
    setNotice("Code sent. Check your inbox and spam folder.");
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try { await action(); }
    catch (error) {
      const kind = error instanceof ProError ? error.message : "";
      setNotice(errors[kind] ?? "We couldn’t finish restoring Pro. Try again or contact support.");
      if (kind === "no_active_pass") { setStep("email"); setDigits(""); }
    } finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (step === "email") { void run(send); return; }
    void run(async () => {
      const next = step === "code"
        ? await proRequest("restore-verify", { ...post, body: JSON.stringify({ email, code: digits }) })
        : await proRequest("recover", { ...post, body: JSON.stringify({ code: String(form.get("legacy") ?? "").trim() }) });
      if (next.state === "active") done(next);
      else setNotice("This Pro pass is no longer active.");
    });
  }

  return <section className="pro-restore" data-clarity-mask="true" aria-labelledby={titleId}>
    <h2 id={titleId} ref={heading} tabIndex={-1}>Restore Pro</h2>
    <p>{step === "legacy" ? "If you saved a recovery code from an older purchase, you can use it here."
      : "Use the email from your Waffo receipt to restore your remaining Pro time on this device. No account or password needed."}</p>
    {step === "legacy" || available ? <form className="pro-verification" onSubmit={submit}>
      {step === "email" && <label>Payment email
        <input type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254}
          value={email} onChange={(event) => setEmail(event.target.value)} required disabled={busy} />
      </label>}
      {step === "code" && <label>8-digit email code
        <input ref={codeInput} type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}"
          value={digits} onChange={(event) => setDigits(event.target.value.replace(/[^0-9]/g, "").slice(0, 8))}
          required disabled={busy} />
      </label>}
      {step === "legacy" && <label>Older recovery code
        <input type="text" name="legacy" autoComplete="off" autoCapitalize="none" spellCheck={false}
          maxLength={43} required disabled={busy} />
      </label>}
      <div className="pro-recovery-actions">
        <button type="submit" className="button pro-buy" disabled={busy}>{step === "email" ? "Send email code" : "Restore Pro"}</button>
        {step === "code" && <button type="button" className="button subtle" disabled={busy} onClick={() => void run(send)}>Resend code</button>}
      </div>
    </form> : <p role="status">Email restore is temporarily unavailable.</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="pro-restore-navigation">
      {step === "code" && <button type="button" className="button subtle" disabled={busy}
        onClick={() => { setStep("email"); setNotice(""); }}>Change email</button>}
      <button type="button" className="button subtle" disabled={busy}
        onClick={() => {
          if (step === "legacy") { setStep("email"); setNotice(""); }
          else back();
        }}>Back</button>
    </div>
    <p>Photos, logos and edits stay on the device where you worked on them.</p>
    <p className="pro-payment-links"><a href="/contact/#payment-support">Get payment help</a>
      {step === "email" && <> · <button className="pro-legacy-link" type="button" disabled={busy}
        onClick={() => { setStep("legacy"); setNotice(""); }}>Use an older recovery code</button></>}</p>
  </section>;
}
