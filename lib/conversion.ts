let viewed = false;
type Step = 'file_selected'|'page_view'|'task_start'|'task_complete'|'task_error'|'share'|'download'|'export';
type Props = Record<string,string | boolean | number>;
export function conversion(name:Step, fields:Props = {}) {
  if (typeof window === 'undefined' || location.origin !== 'https://watermarkremovernow.com' ||
      ['yes','1'].includes(navigator.doNotTrack || '') || (navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl) return;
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
