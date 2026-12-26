import { ArrowUpRight } from "lucide-react";
import { Frame } from "./Frame";
import type { NativeRouteProps } from "./registry";

const featuredGuides = [
  {
    href: "/guides/remove-text-and-logo-watermarks-without-blurring-texture/",
    tag: "Texture & fidelity",
    title: "Remove text and logo watermarks without blurring texture",
    summary:
      "Quantitative mask-margin benchmarks across 5 background types, showing how tight stroke masks cut RGB error by 12%–36% with 0 outside-mask pixel drift.",
    meta: "Repair Lab data · 5-step workflow",
  },
  {
    href: "/guides/batch-watermark-cleanup-and-logo-replacement-workflow/",
    tag: "Batch & branding",
    title: "Batch watermark cleanup and own-brand logo replacement workflow",
    summary:
      "Group crops cleanly, reuse saved masks across 12-photo free batches or 100-photo Pro queues, audit flagged repairs, and apply a transparent PNG logo locally.",
    meta: "Free & Pro specs · ZIP + logo guide",
  },
  {
    href: "/guides/ecommerce-product-photo-batch-watermark-cleanup-checklist/",
    tag: "E-commerce SKUs",
    title: "E-commerce product photo batch watermark cleanup checklist",
    summary:
      "Lossless batch parameter checklist for removing outdated store stamps, supplier sample text, and date labels from owned catalog photos without softening edges.",
    meta: "SKU checklist · Lossless PNG ZIP",
  },
  {
    href: "/guides/clean-proof-watermarks-before-client-photo-delivery/",
    tag: "Studio delivery",
    title: "Cleaning draft proof watermarks before client photo delivery",
    summary:
      "NDA-safe local browser workflow for photographers and designers to clean own proof exports, audit 100% texture edges, and export full-resolution deliverables.",
    meta: "Zero-upload NDA · Up to 16 MP",
  },
  {
    href: "/batch-watermark-remover/",
    tag: "Interactive tool guide",
    title: "Batch watermark remover (up to 12 photos free)",
    summary:
      "Hands-on local batch workspace with Copy selection, Find per photo, filmstrip QA review, and original-size ZIP export without signing up.",
    meta: "Interactive editor · Free ZIP",
  },
  {
    href: "/remove-date-stamp/",
    tag: "Camera timestamps",
    title: "How to remove a date stamp from a photo for free",
    summary:
      "Auto-detect high-contrast corner dates with Find corner text, tighten digit masks with Trace text in box, and keep lossless original resolution.",
    meta: "Interactive editor · Auto corner text",
  },
] as const;

export default function GuidesHub(props: NativeRouteProps) {
  return (
    <Frame {...props}>
      <section className="guides-hub" aria-label="Featured guides">
        <div className="guides-grid">
          {featuredGuides.map((guide) => (
            <a key={guide.href} href={guide.href} className="guide-card">
              <span className="guide-card-tag">{guide.tag}</span>
              <h2>{guide.title}</h2>
              <p>{guide.summary}</p>
              <span className="guide-card-meta">
                <span>{guide.meta}</span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </span>
            </a>
          ))}
        </div>
      </section>
    </Frame>
  );
}
