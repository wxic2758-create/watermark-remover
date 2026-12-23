// Keep these styles in the lazy offer chunk so the streamed picker stays in the first flush.
export const editorUpgradeStyles = `
.modal.editor-upgrade {
  --upgrade-muted: #615850;
  --upgrade-border: #ded6ca;
  --upgrade-accent: #9b3519;
  inset-block: 0 auto;
  inset-block-start: calc(var(--dialog-viewport-top, 0px) + var(--dialog-viewport-height, 100dvh) / 2);
  margin-block: 0;
  translate: 0 -50%;
  width: min(calc(100% - 24px), 520px);
  max-width: none;
  max-height: calc(var(--dialog-viewport-height, 100dvh) - 24px);
  overscroll-behavior: contain;
  scroll-padding-block: 14px;
  border: 1px solid var(--upgrade-border);
  border-radius: 24px;
  background: #fffdf9;
  line-height: 1.4;
}

.editor-upgrade .dialog-body {
  padding: clamp(18px, 5vw, 30px);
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
  font-size: clamp(1.5rem, 4vw, 2rem);
  text-wrap: initial;
}

.editor-upgrade .pro-offer-content > p {
  margin: 5px 0 0;
  color: var(--upgrade-muted);
  font-size: .9rem;
}

.editor-upgrade .pro-offer-cta {
  margin-top: 16px;
}

.upgrade-plans {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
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
  align-items: flex-start;
  gap: 5px;
  min-width: 0;
  margin: 0;
  padding: clamp(10px, 3vw, 16px);
  border: 1px solid var(--upgrade-border);
  border-radius: 15px;
  background: #fffaf4;
  cursor: pointer;
}

.upgrade-option:has(input:checked) {
  border-color: var(--upgrade-accent);
  box-shadow: inset 0 0 0 1px var(--upgrade-accent);
  background: #fff0e4;
}

.upgrade-option:has(input:focus-visible) {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.upgrade-option-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 750;
  font-size: .9rem;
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
  font-size: clamp(1.48rem, 5.5vw, 1.95rem);
  font-weight: 800;
  line-height: 1.1;
  letter-spacing: -.055em;
  font-variant-numeric: tabular-nums;
}

.upgrade-option-price small {
  font-size: .7rem;
  font-weight: 650;
  letter-spacing: 0;
}

.upgrade-option-detail {
  font-size: .8rem;
  line-height: 1.25;
}

.upgrade-recommended {
  color: #873216;
  font-size: .75rem;
  font-weight: 750;
}

.editor-upgrade .upgrade-week {
  grid-column: 1 / -1;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  min-height: 44px;
  padding-block: 8px;
  border-radius: 12px;
}

.upgrade-week .upgrade-option-price {
  font-size: .9rem;
  letter-spacing: 0;
}

.editor-upgrade .upgrade-terms {
  margin-top: 9px;
  color: var(--upgrade-muted);
  font-size: .78rem;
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
  min-height: 44px;
  text-align: center;
}

.upgrade-free {
  display: grid;
  gap: 5px;
  margin-top: 8px;
  color: var(--upgrade-muted);
  font-size: .78rem;
  text-align: center;
}

.upgrade-free .button {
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
  gap: 0 16px;
  font-size: .82rem;
}

.upgrade-links > * {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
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
`;
