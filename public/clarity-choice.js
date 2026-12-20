(() => {
  const origin = 'https://watermarkremovernow.com';
  const guide = origin + '/replay-guide/';
  const setting = 'wmrn-clarity-replay-v1';
  const project = 'zqp84j69lw';
  const privacySignal = () => navigator.globalPrivacyControl === true ||
    [navigator.doNotTrack, window.doNotTrack, navigator.msDoNotTrack].some(value => value === '1' || value === 'yes');

  if (window !== window.top || location.origin !== origin) return;

  function preference() {
    try {
      return localStorage.getItem(setting);
    } catch {
      return 'unavailable';
    }
  }

  function canRecord() {
    return location.href === guide && document.referrer === '' &&
      !privacySignal() && preference() === 'allow';
  }

  async function edgeAllows() {
    const response = await fetch('/clarity-permission', {
      method: 'HEAD', cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    });
    return response.status === 204 && response.headers.get('X-Clarity-Allowed') === '1';
  }

  const choice = document.getElementById('clarity-choice');
  if (choice && location.pathname === '/session-replay/') {
    const status = document.getElementById('clarity-status');
    let allowedByEdge = false;
    function update() {
      const saved = preference();
      choice.checked = saved === 'allow';
      choice.disabled = saved === 'unavailable' || (saved !== 'allow' && (privacySignal() || !allowedByEdge));
      status.textContent = privacySignal() || !allowedByEdge || saved === 'unavailable'
        ? 'Browser privacy settings or unavailable preferences keep replay off.'
        : choice.checked ? 'Replay is allowed on this browser.' : 'Replay is off on this browser.';
    }
    choice.addEventListener('change', () => {
      try {
        if (!choice.checked) localStorage.removeItem(setting);
        else if (allowedByEdge && !privacySignal()) localStorage.setItem(setting, 'allow');
      } catch {}
      update();
    });
    window.addEventListener('storage', update);
    window.addEventListener('pageshow', update);
    update();
    if (!privacySignal()) {
      void edgeAllows().then(allowed => { allowedByEdge = allowed; update(); }).catch(update);
    }
    return;
  }

  if (!canRecord()) return;
  const lifecycle = new AbortController();
  const options = { capture: true, signal: lifecycle.signal };
  function stop() {
    lifecycle.abort();
    window.clarity?.('stop');
  }
  for (const name of ['pagehide', 'hashchange', 'popstate']) window.addEventListener(name, stop, options);
  window.addEventListener('storage', () => { if (!canRecord()) stop(); }, options);
  window.addEventListener('click', event => { if (event.target.closest?.('a')) stop(); }, options);
  void edgeAllows().then(allowed => {
    if (!allowed || lifecycle.signal.aborted || !canRecord() || window.clarity) return;
    const queue = function () { (queue.q ||= []).push(arguments); };
    window.clarity = queue;
    queue('consentv2', { ad_Storage: 'denied', analytics_Storage: 'denied' });
    const tag = document.createElement('script');
    tag.async = true;
    tag.referrerPolicy = 'no-referrer';
    tag.src = 'https://www.clarity.ms/tag/' + project;
    tag.addEventListener('error', stop, { once: true });
    document.head.append(tag);
  }).catch(stop);
})();
