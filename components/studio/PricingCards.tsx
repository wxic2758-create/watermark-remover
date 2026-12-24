import { ArrowRight, Check, CreditCard, Lock, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { firstMonth, proPlans } from "./pro-access";

export type Plan = (typeof proPlans)[number];

const cardMeta: Record<string, {
  badge?: string;
  badgeTone?: "popular" | "value";
  tagline: string;
  perDay: string;
  cta: (days: number, price: string, discounted: boolean, busy?: boolean) => string;
  bullets: string[];
}> = {
  week: {
    tagline: "Best for finishing one big project this week.",
    perDay: "One-time · ~$0.71 / day · Never auto-renews",
    cta: (days, _price, _d, busy) => (busy ? "Opening checkout…" : `Get ${days}-day Pro`),
    bullets: [
      "Up to 100 photos per queue (8× Free)",
      "Unlimited repeat queues for 7 days",
      "AI auto-detect, brush & batch logo replace",
      "Lossless original-size grouped ZIP export",
    ],
  },
  month: {
    badge: "Most Popular",
    badgeTone: "popular",
    tagline: "Ideal for creators, sellers & multi-batch workflows.",
    perDay: "One-time · ~$0.33 / day · Never auto-renews",
    cta: (days, price, discounted, busy) =>
      busy ? "Opening checkout…" : discounted ? `Claim ${days}-day Pro · $${price}` : `Get ${days}-day Pro`,
    bullets: [
      "Up to 100 photos per queue (8× Free)",
      "Unlimited repeat queues for 30 days",
      "AI auto-detect, manual brush & batch logo replace",
      "Named templates, folder import & pause/resume",
    ],
  },
  year: {
    badge: "Best Value · Save 50%",
    badgeTone: "value",
    tagline: "Year-round batch editing at half the monthly cost.",
    perDay: "Billed $59.99 USD once for 365 days",
    cta: (days, _price, _d, busy) => (busy ? "Opening checkout…" : `Get ${days}-day Pro`),
    bullets: [
      "All Pro batch tools unlocked for a full year",
      "Up to 100 photos/queue · Unlimited repeat queues",
      "Batch logo replace, templates & flagged-result review",
      "Google sign-in sync across devices · No auto-renew",
    ],
  },
};

export default function PricingCards({
  buy,
  available,
  discount = false,
  busyPlan = null,
}: {
  buy?: (plan: Plan) => void;
  available?: string[];
  discount?: boolean;
  busyPlan?: string | null;
}) {
  return (
    <div className="pricing-showcase">
      <div className="plan-grid">
        {proPlans.map((plan) => {
          const meta = cardMeta[plan.id];
          const recommended = plan.id === "month";
          const annual = plan.id === "year";
          const discounted = recommended && discount;
          const price = discounted ? firstMonth.price : plan.price;
          const monthlyEq = annual ? (Number(plan.price) / 12).toFixed(2) : null;
          const isBusy = busyPlan === plan.id;
          const canClick = Boolean(buy && available?.includes(plan.id) && !busyPlan);

          return (
            <section
              key={plan.id}
              id={`plan-${plan.id}`}
              className={`plan-card${recommended ? " featured-plan" : ""}${annual ? " annual-plan" : ""}`}
              aria-labelledby={`heading-${plan.id}`}
            >
              <div className="plan-card-top">
                <div className="plan-card-heading">
                  <h2 id={`heading-${plan.id}`}>Pro · {plan.days} days</h2>
                  {meta.badge && (
                    <span className={`plan-badge plan-badge-${meta.badgeTone}`}>
                      {recommended && <Sparkles size={12} aria-hidden="true" />}
                      {meta.badge}
                    </span>
                  )}
                </div>
                <p className="plan-tagline">{meta.tagline}</p>
              </div>

              <div className="plan-price-block" id={`price-${plan.id}`}>
                {annual ? (
                  <>
                    <p className="plan-price">
                      <strong>${monthlyEq}</strong>
                      <span className="plan-price-unit">/ mo</span>
                    </p>
                    <p className="plan-annual-bill">
                      <strong>${plan.price} USD</strong> paid once for 365 days
                    </p>
                    <p className="plan-savings-note">Save 50% vs 30-day pass · Never auto-renews</p>
                  </>
                ) : (
                  <>
                    <p className="plan-price">
                      {discounted && <del className="plan-price-old">${plan.price}</del>}
                      <strong>${price}</strong>
                      <span className="plan-price-unit">USD</span>
                    </p>
                    {discounted ? (
                      <p className="plan-special">
                        {firstMonth.percent}% off your first 30 days · Save ${firstMonth.savings}
                      </p>
                    ) : (
                      <p className="plan-term">{meta.perDay}</p>
                    )}
                  </>
                )}
              </div>

              <ul className="plan-benefits">
                {meta.bullets.map((bullet) => (
                  <li key={bullet}>
                    <Check size={16} strokeWidth={2.6} aria-hidden="true" />
                    <span>{bullet}</span>
                  </li>
                ))}
              </ul>

              <button
                type="button"
                className={`button plan-action ${recommended ? "plan-primary" : "plan-dark"}`}
                aria-describedby={`price-${plan.id}`}
                disabled={!canClick}
                onClick={() => buy?.(plan)}
              >
                <span>{meta.cta(plan.days, price, discounted, isBusy)}</span>
                {!isBusy && <ArrowRight size={17} aria-hidden="true" />}
              </button>
            </section>
          );
        })}
      </div>

      <ul className="pricing-trust-bar" aria-label="Checkout guarantees">
        <li>
          <ShieldCheck size={16} aria-hidden="true" />
          <span>One-time payment · Never auto-renews</span>
        </li>
        <li>
          <Zap size={16} aria-hidden="true" />
          <span>Instant Pro unlock after checkout</span>
        </li>
        <li>
          <CreditCard size={16} aria-hidden="true" />
          <span>Apple Pay, Google Pay, Card, Alipay &amp; WeChat</span>
        </li>
        <li>
          <Lock size={16} aria-hidden="true" />
          <span>100% local in-browser editing · No image uploads</span>
        </li>
      </ul>

      <section className="free-strip" id="free-plan" aria-labelledby="free-plan-heading">
        <div className="free-strip-info">
          <div className="free-strip-title">
            <h2 id="free-plan-heading">Free</h2>
            <span className="free-price-tag">$0 · Forever free</span>
            <span className="free-no-login">No sign-in required</span>
          </div>
          <ul className="free-strip-bullets">
            <li><Check size={15} strokeWidth={2.4} aria-hidden="true" />Up to 12 photos per batch</li>
            <li><Check size={15} strokeWidth={2.4} aria-hidden="true" />Original-size photo &amp; ZIP export</li>
            <li><Check size={15} strokeWidth={2.4} aria-hidden="true" />AI auto-detect &amp; manual brush</li>
            <li><Check size={15} strokeWidth={2.4} aria-hidden="true" />Single-photo logo preview</li>
          </ul>
        </div>
        <a className="button subtle free-strip-cta" href="/#editor">
          Open free editor
          <ArrowRight size={16} aria-hidden="true" />
        </a>
      </section>
    </div>
  );
}
