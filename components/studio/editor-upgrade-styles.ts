// Keep these styles in the lazy offer chunk so the streamed picker stays in the first flush.
export const editorUpgradeStyles = `
.modal.editor-upgrade {
  --upgrade-muted: #57534c;
  --upgrade-border: #ded6ca;
  --upgrade-accent: #b8320a;
  inset-block: 0 auto;
  inset-block-start: calc(var(--dialog-viewport-top, 0px) + var(--dialog-viewport-height, 100dvh) / 2);
  margin-block: 0;
  translate: 0 -50%;
  width: min(calc(100% - 24px), 540px);
  max-width: none;
  max-height: calc(var(--dialog-viewport-height, 100dvh) - 24px);
  overscroll-behavior: contain;
  scroll-padding-block: 14px;
  border: 1px solid var(--upgrade-border);
  border-radius: 24px;
  background: #fffdf9;
  box-shadow: 0 24px 56px -18px rgba(25, 25, 23, .28);
  line-height: 1.4;
}

.editor-upgrade .dialog-body {
  padding: clamp(18px, 4.5vw, 28px);
}

.editor-upgrade .modal-x {
  display: grid;
  place-items: center;
  min-width: 44px;
  min-height: 44px;
}

.editor-upgrade .dialog-body h2 {
  padding-right: 0;
  margin-right: 44px;
  font-size: clamp(1.38rem, 4vw, 1.85rem);
  letter-spacing: -.04em;
  text-wrap: initial;
}

.editor-upgrade .pro-offer-content > p {
  margin: 5px 0 0;
  color: var(--upgrade-muted);
  font-size: .92rem;
}

.editor-upgrade .pro-offer-cta {
  margin-top: 14px;
}

.upgrade-perks {
  list-style: none;
  margin: 0 0 12px;
  padding: 10px 12px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 10px;
  border-radius: 14px;
  background: #f6f2ea;
  border: 1px solid #e7dfd3;
  font-size: .8rem;
  font-weight: 600;
  color: #2b2925;
}

.upgrade-perks li {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.upgrade-perks svg {
  flex: none;
  color: var(--upgrade-accent);
}

.upgrade-plans {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.upgrade-plans:disabled {
  opacity: .65;
}

.editor-upgrade .upgrade-option {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
  min-width: 0;
  margin: 0;
  padding: clamp(11px, 2.8vw, 15px);
  border: 1.5px solid var(--upgrade-border);
  border-radius: 16px;
  background: #fffcf7;
  cursor: pointer;
  transition: border-color .15s ease, background-color .15s ease, box-shadow .15s ease;
}

.upgrade-option:has(input:checked) {
  border-color: var(--upgrade-accent);
  box-shadow: 0 0 0 1px var(--upgrade-accent), 0 10px 22px -16px rgba(184, 50, 10, .45);
  background: #fff3e8;
}

.upgrade-option:has(input:focus-visible) {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.upgrade-option-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.upgrade-option-title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-weight: 750;
  font-size: .9rem;
}

.upgrade-pill-popular {
  padding: 2px 7px;
  border-radius: 999px;
  background: #b8320a;
  color: #fff;
  font-size: .68rem;
  font-weight: 750;
  white-space: nowrap;
}

.upgrade-pill-value {
  padding: 2px 7px;
  border-radius: 999px;
  background: #e4f4eb;
  color: #155135;
  font-size: .68rem;
  font-weight: 750;
  white-space: nowrap;
}

.editor-upgrade .upgrade-option input {
  inline-size: 1rem;
  block-size: 1rem;
  flex: none;
  min-height: 0;
  margin: 0;
  accent-color: var(--upgrade-accent);
}

.upgrade-option-price {
  font-family: var(--display);
  font-size: clamp(1.45rem, 5vw, 1.9rem);
  font-weight: 850;
  line-height: 1.08;
  letter-spacing: -.05em;
  font-variant-numeric: tabular-nums;
}

.upgrade-option-price del {
  font-size: .95rem;
  font-weight: 650;
  color: #776d64;
}

.upgrade-option-price small {
  font-family: var(--sans);
  font-size: .74rem;
  font-weight: 650;
  letter-spacing: 0;
  color: var(--upgrade-muted);
}

.upgrade-option-detail {
  font-size: .78rem;
  line-height: 1.25;
  color: #3f3b35;
  font-weight: 600;
}

.editor-upgrade .upgrade-week {
  grid-column: 1 / -1;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  min-height: 44px;
  padding-block: 9px;
  border-radius: 13px;
}

.upgrade-week .upgrade-option-price {
  font-family: var(--sans);
  font-size: .9rem;
  font-weight: 750;
  letter-spacing: 0;
}

.editor-upgrade .upgrade-terms {
  margin-top: 9px;
  color: var(--upgrade-muted);
  font-size: .77rem;
  text-align: center;
}

.editor-upgrade .dialog-actions.upgrade-actions {
  display: grid;
  gap: 8px;
  margin-top: 10px;
}

.editor-upgrade .upgrade-actions:empty {
  display: none;
}

.upgrade-actions .button,
.upgrade-free .button {
  justify-content: center;
  min-height: 46px;
  text-align: center;
}

.upgrade-actions .pro-buy.button {
  border-radius: 14px;
  font-size: .96rem;
  font-weight: 720;
  box-shadow: 0 8px 20px -10px rgba(184, 50, 10, .6);
}

.upgrade-free {
  display: grid;
  gap: 4px;
  margin-top: 8px;
  color: var(--upgrade-muted);
  font-size: .78rem;
  text-align: center;
}

.upgrade-free .button {
  min-height: 42px;
  padding-block: 8px;
  border: 1px solid var(--upgrade-border);
  background: transparent;
  color: var(--ink);
}

.upgrade-free .button:hover {
  background: #f4eee7;
}

.upgrade-links {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0 14px;
  font-size: .8rem;
}

.upgrade-links > * {
  display: inline-flex;
  align-items: center;
  min-height: 40px;
}

.editor-upgrade .pro-payment-links {
  margin-top: 0;
  color: var(--upgrade-muted);
  font-size: .72rem;
  text-align: center;
  line-height: 1.65;
}

.editor-upgrade .upgrade-test {
  margin-bottom: 6px;
  color: var(--upgrade-muted);
  font-size: .75rem;
}

@media (max-width: 460px) {
  .upgrade-perks {
    padding: 8px 10px;
    gap: 5px 8px;
    font-size: .74rem;
  }
}
@media (max-width: 350px) {
  .upgrade-perks {
    grid-template-columns: 1fr;
    gap: 4px;
  }
}
`;
