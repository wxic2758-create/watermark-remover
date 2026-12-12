"use client";
import { useState, useEffect } from "react";
import { Menu, Share2, X, ArrowUpRight, ShieldCheck } from "lucide-react";
import { copy as t } from "@/lib/ui-strings";
import { ShareDialog } from "../studio/Share";

export function Brand() {
  return (
    <a className="brand" aria-label="WatermarkRemoverNow home" href="/">
      <img src="/brand/logo.svg" width="40" height="40" alt="" />
      <span>
        WatermarkRemover<b>Now</b>
      </span>
    </a>
  );
}
export function SiteHeader({ path }: { path: string }) {
  const [menu, toggle] = useState(false),
    [share, dialog] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") toggle(false);
    };
    const onClick = (e: MouseEvent) => {
      if (!(e.target as Element).closest(".site-header")) toggle(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick);
    };
  }, [menu]);
  return (
    <header className="site-header">
      <a className="skip" href="#main-content">
        {t.skip}
      </a>
      <div className="wrap header-inner">
        <Brand />
        <nav
          id="navigation"
          className={"primary-nav" + (menu ? " expanded" : "")}
          aria-label="Main navigation"
          onClick={() => toggle(false)}
        >
          {path !== "/" && <a href="/#editor">{t.editor}</a>}
          <a href="/#how-it-works">{t.how}</a>
          <a
            href="/batch-watermark-remover/"
            aria-current={path === "/batch-watermark-remover/" ? "page" : undefined}
          >
            {t.batch}
          </a>
          <a href="/#faq">{t.faq}</a>
        </nav>
        <div className="header-actions">
          <button
            type="button"
            className="share-tool"
            aria-label="Share tool"
            onClick={() => {
              toggle(false);
              dialog(true);
            }}
          >
            <Share2 size={17} strokeWidth={2.1} />
            <span>Share</span>
          </button>
          <button
            className="mobile-menu icon-button"
            aria-expanded={menu}
            aria-label={t.menu}
            aria-controls="navigation"
            onClick={() => toggle(!menu)}
          >
            {menu ? <X /> : <Menu />}
          </button>
        </div>
      </div>
      {share && <ShareDialog close={() => dialog(false)} />}
    </header>
  );
}
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="footer-top">
          <div>
            <Brand />
            <p>Photo repair that stays on your device.</p>
          </div>
          <nav aria-label="Editor and guides">
            <strong>Tools &amp; guides</strong>
            <a href="/#editor">{t.editor}</a>
            <a href="/batch-watermark-remover/">{t.batch}</a>
            <a href="/remove-date-stamp/">Remove a date stamp</a>
            <a href="/repair-lab/">
              Repair lab <ArrowUpRight size={14} />
            </a>
          </nav>
          <nav aria-label="About and support">
            <strong>Support</strong>
            <a href="/about/">{t.about}</a>
            <a href="/pricing/">{t.pricing}</a>
            <a href="/#faq">{t.faq}</a>
            <a href="/contact/">{t.contact}</a>
          </nav>
          <nav aria-label="Legal">
            <strong>Legal</strong>
            <a href="/privacy/">{t.privacy}</a>
            <a href="/terms/">{t.terms}</a>
          </nav>
        </div>
        <div className="footer-meta">
          <span>© 2026 WatermarkRemoverNow</span>
          <span>
            <ShieldCheck size={16} /> Only edit images and marks you have permission to change.
          </span>
        </div>
      </div>
    </footer>
  );
}
