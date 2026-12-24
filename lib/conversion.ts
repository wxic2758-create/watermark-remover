let viewed = false;
type Step = 'file_selected'|'page_view'|'task_start'|'task_complete'|'task_error'|'share'|'download'|'export'|StudyStep;
type Props = Record<string,string | boolean | number>;
type StudyStep = 'selection_size'|'free_second_batch'|'repeat_editor'|'logo_preview'|'pro_offer_seen'|'pro_continue_free'|'study_export';
export type Audience = 'file' | 'sample' | 'pricing';
export type OfferSource = 'second_batch' | 'over_limit' | 'batch_logo' | 'pricing' | 'editor';

function privacyBlocked() {
  if (typeof navigator === 'undefined') return true;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  const win = window as Window & { doNotTrack?: string };
  return nav.globalPrivacyControl === true ||
    document.documentElement?.dataset?.privacySignal === '1' ||
    [navigator.doNotTrack, nav.msDoNotTrack, win.doNotTrack].some(v => /^(?:1|yes)$/i.test(String(v || '')));
}

export function studyAllowed() {
  try {
    return location.origin === 'https://watermarkremovernow.com' &&
      !privacyBlocked() &&
      localStorage.getItem('wmrn.replay.v2') !== 'deny';
  } catch {
    return false;
  }
}

export function study(name: StudyStep, audience: Audience, fields: Props = {}) {
  if (!studyAllowed()) return;
  try {
    conversion(name, { ...fields, audience, event_key: crypto.randomUUID() });
  } catch { /* Metrics cannot interrupt the tool. */ }
}

export function sizeBand(n: number) {
  return n === 1 ? '1' : n <= 12 ? '2-12' : n <= 24 ? '13-24' : n <= 79 ? '25-79' :
    n === 80 ? '80' : n <= 99 ? '81-99' : n === 100 ? '100' : '101+';
}

let markedVisit = false;
export function rememberEditorUse() {
  if (markedVisit || !studyAllowed()) return;
  markedVisit = true;
  try {
    const key = 'wmrn.editor-used';
    const previous = Number(localStorage.getItem(key));
    if (previous && Date.now() - previous < 90 * 86400000) study('repeat_editor', 'file');
    localStorage.setItem(key, String(Math.floor(Date.now() / 86400000) * 86400000));
  } catch { /* No visit marker if browser storage is unavailable. */ }
}
export function conversion(name:Step, fields:Props = {}) {
  if (typeof window === 'undefined' || location.origin !== 'https://watermarkremovernow.com' ||
      privacyBlocked()) return;
  try {
    const props:Props={...fields};
    if (navigator.webdriver || new URLSearchParams(location.search).get('qa_probe') === '1') props.probe=1;
    const path = location.pathname.replace(/\/?$/, '/');
    if (name === 'page_view') {
      const first = !viewed; viewed = true;
      const ref = document.referrer && new URL(document.referrer).origin;
      const type = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type;
      if (first && ref !== location.origin && type !== 'reload') {
        props.entrance = true;
        const src = new URLSearchParams(location.search).get('utm_source');
        if (src && /^(google|bing|yahoo|duckduckgo|chatgpt|perplexity|reddit|facebook|youtube|instagram|x|newsletter|producthunt)$/i.test(src))
          props.utm_source = src.toLowerCase();
      }
    }
    void fetch('/api/_site/events', {
      method:'POST', keepalive:true, credentials:'omit', referrerPolicy:'origin', redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({ name,path,props })
    }).catch(()=>{});
  } catch { /* Metrics cannot interrupt the tool. */ }
}
