"use client";
import { useState, useEffect } from "react";
import { Menu, Share2, X, ArrowUpRight, ShieldCheck } from "lucide-react";
import { copy as t } from "@/lib/ui-strings";
import { ShareDialog } from "../studio/Share";
import { HeaderAccount } from "../studio/HeaderAccount";

export function Brand() {
  return (
    <a className="brand" aria-label="WatermarkRemoverNow home" href="/">
      <svg aria-hidden="true" width="40" height="40" viewBox="0 0 44 44" fill="none">
        <g transform="rotate(40 20 23)">
          <rect x="10" y="6" width="21" height="34" rx="5.2" fill="#ff5726" />
          <path fill="#ff926a" d="M10 26h21v8.8a5.2 5.2 0 0 1-5.2 5.2H15.2a5.2 5.2 0 0 1-5.2-5.2Z" />
          <path stroke="white" strokeWidth="2.6" d="M10 26h21" />
        </g>
        <path
          fill="#ff5726"
          d="M10.3 1.2q1.1 6.3 6.5 7-5.5.8-6.5 7.1Q9 8.8 3.6 8.2q5.6-.7 6.7-7ZM36 22q1.1 5.3 5.7 6-4.6.6-5.7 6-1-5.4-5.7-6 4.7-.7 5.7-6Z"
        />
        <path d="M24 39h16" stroke="#ff5726" strokeWidth="3.5" strokeLinecap="round" />
      </svg>
      <span>
        WatermarkRemover<b>Now</b>
      </span>
    </a>
  );
}
export function SiteHeader({ path }: { path: string }) {
  return (
    <header className="site-header">
      <HeaderContents path={path} />
    </header>
  );
}

export function HeaderContents({ path }: { path: string }) {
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
    <>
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
          <a
            href="/guides/"
            aria-current={path === "/guides/" || path.startsWith("/guides/") ? "page" : undefined}
          >
            Guides
          </a>
          <a href="/#faq">{t.faq}</a>
          <HeaderAccount layout="menu" onAction={() => toggle(false)} />
        </nav>
        <div className="header-actions">
          <a className="nav-price" href="/pricing/" aria-current={path === "/pricing/" ? "page" : undefined}>Pricing</a>
          <HeaderAccount layout="header" />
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
    </>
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
            <a href="/guides/">Guides</a>
            <a href="/remove-date-stamp/">Remove a date stamp</a>
            <a href="/repair-lab/">
              Repair lab <ArrowUpRight size={14} />
            </a>
          </nav>
          <nav aria-label="About and support">
            <strong>Support</strong>
            <a href="/about/">{t.about}</a>
            <a href="/pricing/">{t.pricing}</a>
            <a href="/pricing/#restore-pro">Restore older order</a>
            <a href="/#faq">{t.faq}</a>
            <a href="/contact/">{t.contact}</a>
          </nav>
          <nav aria-label="Legal">
            <strong>Legal</strong>
            <a href="/privacy/">{t.privacy}</a>
            <a href="/terms/">{t.terms}</a>
          </nav>
        </div>
        <nav className="footer-companions" aria-label="Companion image tools">
          <strong>Companion Image Tools</strong>
          <div className="companion-links">
            <a href="https://dewatermarknow.com/" target="_blank" rel="noopener">
              <span className="companion-title">
                DeWatermarkNow <ArrowUpRight size={14} aria-hidden="true" />
              </span>
              <span className="companion-desc">Cloud AI watermark removal &amp; Pro HD photo upscaler</span>
            </a>
            <a href="https://compressbox.app/" target="_blank" rel="noopener">
              <span className="companion-title">
                CompressBox <ArrowUpRight size={14} aria-hidden="true" />
              </span>
              <span className="companion-desc">Private in-browser PNG/JPG compressor &amp; exact-KB image resizer</span>
            </a>
          </div>
        </nav>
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
