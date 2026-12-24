"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { User } from "lucide-react";
import { track } from "./events";

export type AuthProSummary = {
  active: boolean;
  passDays?: number;
  remainingDays?: number;
  expiresAt?: string;
};

export type AuthUser = {
  email: string;
  name: string | null;
  picture: string | null;
};

export type AuthAccount =
  | { status: "loading" }
  | { status: "signed-out"; signInReady: boolean; mode: "google" | "local_sim" | "disabled" }
  | { status: "signed-in"; user: AuthUser; pro: AuthProSummary };

const HINT_COOKIE = "shipsite_session_hint";
const REFRESH_EVENT = "wmrn-account-refresh";
const SIGNIN_PENDING_KEY = "wmrn.google-signin.pending";

export function markGoogleSignInStart() {
  track("google_signin_start");
  try { sessionStorage.setItem(SIGNIN_PENDING_KEY, "1"); } catch { /* ignore */ }
}

function consumeGoogleSignInPending(signedIn: boolean) {
  try {
    const pending = sessionStorage.getItem(SIGNIN_PENDING_KEY) === "1";
    const autoCheckout = typeof location !== "undefined" && new URLSearchParams(location.search).has("auto_checkout");
    if (signedIn && (pending || autoCheckout)) {
      sessionStorage.removeItem(SIGNIN_PENDING_KEY);
      track("google_signin_success");
    } else if (!signedIn && pending && typeof location !== "undefined" && new URLSearchParams(location.search).has("auth_error")) {
      sessionStorage.removeItem(SIGNIN_PENDING_KEY);
    }
  } catch { /* ignore */ }
}
const headerAccountCss = `.header-acct{position:relative;display:inline-flex;align-items:center}
.acct-signin{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:0 14px;border:1px solid #d5cfc5;border-radius:999px;background:#fff;color:var(--ink);font-size:13.5px;font-weight:650;white-space:nowrap}
.acct-signin:hover{background:#f3efe8;border-color:#bfb7aa}
.acct-trigger{display:inline-flex;align-items:center;gap:7px;min-height:40px;padding:4px 10px 4px 5px;border:1px solid #dad4ca;border-radius:999px;background:#fff;color:var(--ink);font-size:13.5px;font-weight:650;max-width:210px}
.acct-trigger.is-pro{border-color:#d88c6c;background:#fff7f0}
.acct-avatar{flex:none;display:inline-grid;place-items:center;width:28px;height:28px;border-radius:999px;overflow:hidden;background:#191917;color:#fff;font-size:12.5px;font-weight:750}
.acct-trigger.is-pro .acct-avatar{background:#b8320a}
.acct-avatar img{width:100%;height:100%;object-fit:cover}
.acct-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.acct-pro-pill{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;background:#b8320a;color:#fff;font-size:11.5px;font-weight:750;letter-spacing:-.01em;white-space:nowrap}
.acct-menu{position:absolute;right:0;top:calc(100% + 8px);z-index:60;width:252px;padding:10px;border:1px solid #dbd4c9;border-radius:16px;background:#fffdf9;box-shadow:0 16px 36px rgba(25,25,23,.14);display:grid;gap:6px}
.acct-menu-head{padding:4px 6px;display:grid;gap:1px}
.acct-menu-head strong{font-size:14px;line-height:1.25}
.acct-menu-head span{font-size:12.5px;color:#57534c;overflow-wrap:anywhere}
.acct-menu-plan{padding:8px 10px;border-radius:11px;background:#f4f0e8;display:grid;gap:2px;font-size:12.5px;color:#4f4b44}
.acct-menu-plan.is-pro{background:#fff1e6;color:#7d260b;border:1px solid #ecc4b1}
.acct-menu-item{display:block;width:100%;padding:9px 10px;border-radius:10px;font-size:13.5px;font-weight:600;text-align:left;color:var(--ink)}
.acct-menu-item:hover{background:#f1ece4}
.acct-menu-item.primary-item{background:#191917;color:#fff;text-align:center}
.acct-menu-item.primary-item:hover{background:#34322e}
.acct-menu-item.muted-item{font-size:12.5px;color:#57534c}
.mobile-acct-block{display:none}
.nav-price-mobile{display:none}
@media (max-width:740px){
  .header-inner{gap:6px}
  .header-actions{gap:4px}
  .header-actions:has(.header-acct) .nav-price{display:none}
  .header-inner:has(.header-acct) .brand{font-size:clamp(13px,3.45vw,16px)}
  .header-inner:has(.header-acct) .brand svg{width:24px;height:24px}
  .header-inner .share-tool{min-width:34px;min-height:34px;padding:6px}
  .header-inner .mobile-menu{width:34px;height:34px}
  .acct-signin{min-height:34px;padding:0 11px;font-size:12.5px;gap:0}
  .acct-signin svg{display:none}
  .acct-trigger{min-height:34px;padding:2px 6px 2px 3px;gap:4px;max-width:112px}
  .acct-avatar{width:22px;height:22px;font-size:10.5px}
  .acct-pro-pill{padding:2px 6px;font-size:10.5px}
  .acct-name{display:none}
  .primary-nav.expanded .nav-price-mobile{display:block}
  .primary-nav.expanded .mobile-acct-block{display:grid;gap:8px;margin-top:10px;padding-top:12px;border-top:1px solid var(--line)}
  .mobile-acct-head{display:flex;align-items:center;gap:9px;font-size:13px}
  .mobile-acct-head>div{display:grid;min-width:0;flex:1}
  .mobile-acct-head span{font-size:12px;color:#57534c;overflow:hidden;text-overflow:ellipsis}
  .mobile-acct-links{display:grid;gap:4px}
  .mobile-acct-links :is(a,button){display:block;padding:8px 0;text-align:left;font-size:14px;font-weight:600;color:var(--ink)}
  .mobile-acct-btn{width:100%}
}
@media (max-width:390px){
  .acct-signin{min-width:34px;padding:0 7px}
  .acct-signin svg{display:block}
  .acct-signin-label{display:none}
}`;

let state: AuthAccount = { status: "loading" };
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(next: AuthAccount) {
  state = next;
  listeners.forEach((listener) => listener());
}

function hasSessionHint(): boolean {
  return typeof document !== "undefined" && document.cookie.split(";").some((part) => part.trim().startsWith(`${HINT_COOKIE}=`));
}

function clearSessionHint() {
  try { document.cookie = `${HINT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`; } catch { /* ignore */ }
}

async function loadAccount(): Promise<void> {
  const cfg = await fetch("/api/auth/config", { credentials: "same-origin", headers: { accept: "application/json" }, cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  const signInReady = Boolean(cfg?.sign_in_ready);
  const mode = cfg?.mode === "google" || cfg?.mode === "local_sim" ? cfg.mode : "disabled";
  if (hasSessionHint()) {
    try {
      const res = await fetch("/api/auth/me", { credentials: "same-origin", headers: { accept: "application/json" }, cache: "no-store" });
      if (res.ok) {
        const body = await res.json().catch(() => null);
        const email = String(body?.user?.email || "").trim();
        if (body?.signedIn && email) {
          consumeGoogleSignInPending(true);
          emit({
            status: "signed-in",
            user: {
              email,
              name: body.user?.name ? String(body.user.name) : null,
              picture: typeof body.user?.picture === "string" && /^https:\/\//.test(body.user.picture) ? body.user.picture : null,
            },
            pro: {
              active: Boolean(body?.pro?.active),
              passDays: typeof body?.pro?.passDays === "number" ? body.pro.passDays : undefined,
              remainingDays: typeof body?.pro?.remainingDays === "number" ? body.pro.remainingDays : undefined,
              expiresAt: typeof body?.pro?.expiresAt === "string" ? body.pro.expiresAt : undefined,
            },
          });
          return;
        }
      } else if (res.status === 401) {
        clearSessionHint();
      }
    } catch { /* fall through to signed-out */ }
  }
  consumeGoogleSignInPending(false);
  emit({ status: "signed-out", signInReady, mode });
}

export function refreshAuthAccount(): Promise<void> {
  inflight ??= loadAccount().finally(() => { inflight = null; });
  return inflight;
}

export function notifyAccountChanged() {
  void refreshAuthAccount();
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REFRESH_EVENT));
}

export function googleStartUrl(returnTo: string, plan?: string, offer?: boolean): string {
  const params = new URLSearchParams({ returnTo });
  if (plan) params.set("plan", plan);
  if (offer) params.set("offer", "first-month");
  return `/api/auth/google/start?${params.toString()}`;
}

export async function signOutAccount(): Promise<void> {
  await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
    headers: { "x-requested-with": "fetch" },
  }).then((res) => res.body?.cancel()).catch(() => undefined);
  clearSessionHint();
  const prev = state.status === "signed-out" ? state : { signInReady: true, mode: "google" as const };
  emit({ status: "signed-out", signInReady: prev.signInReady, mode: prev.mode });
  void refreshAuthAccount();
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REFRESH_EVENT));
}

export function useAuthAccount(): AuthAccount {
  const snapshot = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    () => state,
    () => ({ status: "loading" }) as AuthAccount,
  );
  useEffect(() => {
    if (state.status === "loading") void refreshAuthAccount();
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) void refreshAuthAccount(); };
    const onRefresh = () => { void refreshAuthAccount(); };
    window.addEventListener("pageshow", onShow);
    window.addEventListener(REFRESH_EVENT, onRefresh);
    return () => {
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener(REFRESH_EVENT, onRefresh);
    };
  }, []);
  return snapshot;
}

function shortName(user: AuthUser) {
  const raw = user.name?.trim() || user.email.split("@")[0] || user.email;
  return raw.split(/\s+/)[0].slice(0, 18);
}

function Avatar({ user }: { user: AuthUser }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="acct-avatar" aria-hidden="true">
      {user.picture && !broken
        ? <img data-clarity-mask="true" src={user.picture} alt="" width={28} height={28} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        : shortName(user).charAt(0).toUpperCase()}
    </span>
  );
}

export function HeaderAccount({ layout = "header", onAction }: { layout?: "header" | "menu"; onAction?: () => void }) {
  const account = useAuthAccount();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const startSignIn = useCallback(() => {
    onAction?.();
    markGoogleSignInStart();
    const here = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.location.assign(googleStartUrl(here || "/"));
  }, [onAction]);

  const handleSignOut = useCallback(() => {
    setOpen(false);
    onAction?.();
    void signOutAccount();
  }, [onAction]);

  if (account.status === "loading") return null;

  if (account.status === "signed-out") {
    if (!account.signInReady) return null;
    if (layout === "menu") {
      return (
        <div className="mobile-acct-block" data-shipsite-account="signed-out">
          <a className="nav-price-mobile" href="/pricing/" onClick={onAction}>Pricing</a>
          <button type="button" className="button subtle small mobile-acct-btn" data-shipsite-google-login="true" onClick={startSignIn}>
            <User size={15} strokeWidth={2.2} aria-hidden="true" />
            <span>Sign in with Google</span>
          </button>
        </div>
      );
    }
    return (
      <div className="header-acct" data-shipsite-account="signed-out">
        <style>{headerAccountCss}</style>
        <button type="button" className="acct-signin" data-shipsite-google-login="true" aria-label="Sign in" onClick={startSignIn}>
          <User size={15} strokeWidth={2.2} aria-hidden="true" />
          <span className="acct-signin-label">Sign in</span>
        </button>
      </div>
    );
  }

  const { user, pro } = account;
  const expiryLabel = pro.active && pro.expiresAt
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(pro.expiresAt))
    : null;

  if (layout === "menu") {
    return (
      <div className="mobile-acct-block" data-shipsite-account="signed-in" data-clarity-mask="true">
        <div className="mobile-acct-head">
          <Avatar user={user} />
          <div>
            <strong>{shortName(user)}</strong>
            <span>{user.email}</span>
          </div>
          {pro.active && <span className="acct-pro-pill">Pro · {pro.remainingDays}d</span>}
        </div>
        <div className="mobile-acct-links">
          <a href="/pricing/" onClick={onAction}>Pricing</a>
          {pro.active
            ? <a href="/#pro-access" onClick={onAction}>Open Pro workspace</a>
            : <a href="/pricing/" onClick={onAction}>Upgrade to Pro</a>}
          {!pro.active && <a href="/pricing/#restore-pro" onClick={onAction}>Restore older email order</a>}
          <button type="button" data-shipsite-sign-out="true" onClick={handleSignOut}>Sign out</button>
        </div>
      </div>
    );
  }

  return (
    <div ref={root} className="header-acct" data-shipsite-account="signed-in">
      <style>{headerAccountCss}</style>
      <button
        type="button"
        className={"acct-trigger" + (pro.active ? " is-pro" : "")}
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={pro.active ? `Account, Pro active, ${pro.remainingDays} days remaining` : "Account"}
        onClick={() => setOpen((was) => !was)}
      >
        <Avatar user={user} />
        {pro.active
          ? <span className="acct-pro-pill">Pro · {pro.remainingDays}d</span>
          : <span className="acct-name" data-clarity-mask="true">{shortName(user)}</span>}
      </button>
      {open && (
        <div id={menuId} className="acct-menu" data-clarity-mask="true">
          <div className="acct-menu-head">
            <strong>{user.name || shortName(user)}</strong>
            <span>{user.email}</span>
          </div>
          <div className={"acct-menu-plan" + (pro.active ? " is-pro" : "")}>
            {pro.active ? (
              <>
                <strong>Pro Pass · {pro.remainingDays} {pro.remainingDays === 1 ? "day" : "days"} left</strong>
                {expiryLabel && <span>Ends {expiryLabel} · No auto-renew</span>}
              </>
            ) : (
              <>
                <strong>Free plan</strong>
                <span>Up to 12 photos per batch</span>
              </>
            )}
          </div>
          {pro.active ? (
            <a className="acct-menu-item primary-item" href="/#pro-access" onClick={() => setOpen(false)}>Open Pro batch workspace</a>
          ) : (
            <a className="acct-menu-item primary-item" href="/pricing/" onClick={() => setOpen(false)}>Upgrade to Pro</a>
          )}
          {!pro.active && (
            <a className="acct-menu-item muted-item" href="/pricing/#restore-pro" onClick={() => setOpen(false)}>Restore older email order</a>
          )}
          <button type="button" className="acct-menu-item" data-shipsite-sign-out="true" onClick={handleSignOut}>Sign out</button>
        </div>
      )}
    </div>
  );
}
