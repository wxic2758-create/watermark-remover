"use client";
import { useState } from "react";
import type { UiStrings } from "@/lib/ui-strings";

export default function ContactForm({ t }: { t: UiStrings }) {
  const [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="contact-form"
      data-shipsite-contact
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const form = e.currentTarget;
        const data = new FormData(form);
        const message = String(data.get("message") || "").trim();
        if (!message) {
          setStatus("Please enter a message.");
          return;
        }
        setBusy(true);
        setStatus("");
        try {
          const response = await fetch("/api/_site/contact", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: data.get("email"), message }),
          });
          if (response.status === 429) {
            setStatus("Too many messages. Please wait an hour and try again.");
            return;
          }
          if (!response.ok || !(await response.json()).ok) throw Error();
          form.reset();
          setStatus(t.sent);
        } catch {
          setStatus(t.sendFailed);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        {t.email}
        <input name="email" type="email" required autoComplete="email" maxLength={254} readOnly={busy} />
      </label>
      <label>
        {t.message}
        <textarea name="message" required maxLength={4000} rows={5} readOnly={busy} />
      </label>
      <div>
        <button type="submit" className="button primary" disabled={busy} aria-busy={busy}>
          {busy ? t.sending : t.send}
        </button>
      </div>
      <p data-shipsite-status role="status">
        {status}
      </p>
    </form>
  );
}
