import { firstMonth, proPlans } from "./pro-access";

type Plan = (typeof proPlans)[number];
const scenarios: Record<string, string> = {
  week: "Finish a batch this week.",
  month: "Work through several batches this month.",
  year: "Edit photos regularly throughout the year.",
};

export default function PricingCards({ buy, available, discount = false }: {
  buy?: (plan: Plan) => void;
  available?: string[];
  discount?: boolean;
}) {
  return <div className="plan-grid">
    <section className="plan-card" aria-labelledby="free-plan">
      <h2 id="free-plan">Free</h2>
      <p className="plan-price">$0</p>
      <p className="plan-term">Always available</p>
      <p className="plan-scenario">Make quick edits in batches of up to 12 photos.</p>
      <a className="button subtle plan-action" href="/#editor">Open free editor</a>
    </section>
    {proPlans.map((plan) => {
      const recommended = plan.id === "month";
      const discounted = recommended && discount;
      const price = discounted ? firstMonth.price : plan.price;
      return <section key={plan.id} id={`plan-${plan.id}`}
        className={`plan-card${recommended ? " featured-plan" : ""}`} aria-labelledby={`heading-${plan.id}`}>
        <div className="plan-card-heading">
          <h2 id={`heading-${plan.id}`}>Pro · {plan.days} days</h2>
          {recommended && <span className="plan-recommended">Recommended</span>}
        </div>
        <p className="plan-price" id={`price-${plan.id}`}>${price} <span>USD</span></p>
        <p className="plan-term">One-time payment</p>
        <p className="plan-scenario">{scenarios[plan.id]}</p>
        {discounted && <p className="plan-special"><del>${plan.price} USD</del> · {firstMonth.percent}% off your first purchase</p>}
        <button type="button" className={`button plan-action ${recommended ? "plan-primary" : "subtle"}`}
          aria-describedby={`price-${plan.id}`}
          disabled={!buy || !available?.includes(plan.id)} onClick={() => buy?.(plan)}>
          Get {plan.days}-day Pro
        </button>
      </section>;
    })}
  </div>;
}
