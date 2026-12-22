// One Worker and one authoritative project per production host. The request
// cannot nominate a project or create a financial/entitlement event.
const project = 'prj_3f73311c-626';
const origin = 'https://watermarkremovernow.com';
const steps = new Set(['file_selected','page_view','task_start','task_complete','task_error','export','share','download']);
const studySteps = new Set(['selection_size','free_second_batch','repeat_editor','logo_preview','pro_offer_seen','pro_interest','pro_continue_free','study_export']);
const blocked = r => r.headers.get('DNT') === '1' || r.headers.get('Sec-GPC') === '1';
const probe = r => r.headers.get('x-shipsite-probe') === '1';
const headers = { 'Cache-Control':'private, no-store' };
const reply = (status,error) => Response.json(error ? {error} : {ok:true}, {status,headers});
const hex = async key => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(project + ':' + key));
  return Array.from(new Uint8Array(digest,0,8), n=>n.toString(16).padStart(2,'0')).join('');
};
function insert(db,id,name,path,props) {
  return db.prepare(`INSERT INTO shipsite_events(id,name,path,props,occurred_at,sid,shipsite_project_id)
    VALUES(?,?,?,?,?,'',?) ON CONFLICT(id) DO NOTHING`).bind(
    id,name,path,JSON.stringify(props),new Date().toISOString(),project);
}
function projectProps(name, fields) {
  const props = {};
  if (name === 'page_view' && fields.entrance === true) {
    props.entrance = true;
    if (/^(google|bing|yahoo|duckduckgo|chatgpt|perplexity|reddit|facebook|youtube|instagram|x|newsletter|producthunt)$/i.test(fields.utm_source || '') &&
        typeof fields.utm_source === 'string') props.utm_source = fields.utm_source.toLowerCase();
  }
  if (['sample','file','play','local','batch','text','table','scan','clip','form','lookup','quiz','resize','export','share','invite','download'].includes(fields.mode)) props.mode=fields.mode;
  if (['csv','xlsx','pdf','png','jpg','json','tsv','mp3','wav','zip','midi','mp4','webm'].includes(fields.format)) props.format=fields.format;
  for (const key of ['count','total']) {
    if (Number.isInteger(fields[key]) && fields[key]>=1 && fields[key]<=12) props[key]=fields[key];
  }
  return props;
}
function studyProps(name, fields) {
  if (!['file','sample','pricing'].includes(fields.audience)) return null;
  const props = { audience: fields.audience };
  if (name.startsWith('pro_')) {
    if (!['second_batch','over_limit','batch_logo','pricing'].includes(fields.source) ||
        (fields.source === 'pricing') !== (fields.audience === 'pricing')) return null;
    props.source = fields.source;
    props.offer = '7d_499';
    if (fields.source === 'over_limit') {
      if (fields.audience !== 'file' || !['13-24','25-79','80','81-99','100','101+'].includes(fields.band)) return null;
      props.band = fields.band;
    }
  } else if (fields.audience === 'pricing') return null;
  if (name === 'selection_size') {
    if (!['1','2-12','13-24','25-79','80','81-99','100','101+'].includes(fields.band)) return null;
    props.band = fields.band;
  }
  if (name === 'study_export') {
    if (!['single','zip','logo'].includes(fields.kind) || !['1','2-12'].includes(fields.band)) return null;
    props.kind = fields.kind;
    props.band = fields.band;
  }
  return props;
}
export async function events(request,env) {
  if (env.SHIPSITE_ENVIRONMENT !== 'production' || env.NEXT_PUBLIC_SITE_URL !== origin ||
      new URL(request.url).origin !== origin) return reply(404,'unavailable');
  if (request.method==='HEAD') return new Response(null,{status:204,headers});
  if (request.method!=='POST') return reply(405,'method_not_allowed');
  if (blocked(request)) return new Response(null,{status:204,headers});
  if (request.headers.get('origin')!==origin) return reply(403,'invalid_origin');
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')
    return reply(415,'unsupported_media_type');
  if (Number(request.headers.get('content-length'))>4096) return reply(413,'body_too_large');
  let body;
  try {
    const reader=request.body.getReader();
    const bytes=new Uint8Array(4096);
    let n=0;
    while(true) {
      const {done,value}=await reader.read();
      if(done) break;
      if (n+value.length>4096) { await reader.cancel(); return reply(413,'body_too_large'); }
      bytes.set(value,n); n+=value.length;
    }
    body=JSON.parse(new TextDecoder().decode(bytes.subarray(0,n)));
  } catch { return reply(400,'invalid_event'); }
  const {name,path,props={}}=body || {};
  if ((!steps.has(name) && !studySteps.has(name)) || typeof path!=='string' || path.length>160 ||
      !/^\/(?:[A-Za-z0-9_-]{1,64}\/){0,5}$/.test(path) || !props || typeof props!=='object' ||
      Array.isArray(props)) return reply(400,'invalid_event');
  const isStudy = studySteps.has(name);
  if (isStudy && (!/^\/(?:batch-watermark-remover\/|remove-date-stamp\/|pricing\/)?$/.test(path) ||
      typeof props.event_key !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(props.event_key))) {
    return reply(400,'invalid_event');
  }
  const clean=isStudy ? studyProps(name,props) : projectProps(name,props);
  if(!clean) return reply(400,'invalid_props');
  if (probe(request) || props.probe===1) clean.probe=1;
  try {
    const db=env.DB;
    const now=Date.now(), minute=Math.floor(now/60000);
    const bucket=await hex('limit:'+minute+':'+(request.headers.get('cf-connecting-ip')||'unknown'));
    const hit=await db.prepare(`INSERT INTO event_limits(bucket,expires,hits) VALUES(?,?,1)
      ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits<120`).bind(bucket,(minute+1)*60000).run();
    if(!hit.meta.changes) return reply(429,'rate_limited');
    const id=isStudy ? 'study_'+name+'_'+(clean.probe ? 'probe_' : '')+props.event_key :
      'evt_'+crypto.randomUUID().replaceAll('-','').slice(-16);
    await db.batch([db.prepare('DELETE FROM event_limits WHERE expires<=?').bind(now),
      db.prepare('DELETE FROM shipsite_events WHERE shipsite_project_id=? AND occurred_at<?')
        .bind(project,new Date(now-90*86400000).toISOString()),
      insert(db,id,name,path,clean)]);
    return reply(201);
  } catch {return reply(503,'unavailable');}
}
