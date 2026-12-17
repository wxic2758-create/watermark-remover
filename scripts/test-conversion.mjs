import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { events } from '../backend/conversion.mjs';

test('project attribution, privacy, paid event rejection and probe isolation', async () => {
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE shipsite_events(id TEXT PRIMARY KEY, name TEXT NOT NULL,path TEXT NOT NULL,props TEXT NOT NULL, occurred_at TEXT NOT NULL,sid TEXT NOT NULL)");
 sql.exec("INSERT INTO shipsite_events VALUES('old','page_view','/','{}',datetime('now'),'')");
 sql.exec(readFileSync('migrations/0002_conversion.sql','utf8'));
 assert.equal(sql.prepare("SELECT shipsite_project_id FROM shipsite_events WHERE id='old'").get().shipsite_project_id,null);
 const DB={prepare(q){
   const s=sql.prepare(q); let args=[];
   return {bind(...a){args=a;return this},run:async()=>({meta:s.run(...args)}),first:async()=>s.get(...args)};
 },async batch(list){
   sql.exec('BEGIN');
   try {for(const item of list) await item.run(); sql.exec('COMMIT');}
   catch(e){sql.exec('ROLLBACK');throw e;}
 }};
 const origin='https://watermarkremovernow.com', project='prj_3f73311c-626', plan='monthly';
 const env={DB,SHIPSITE_ENVIRONMENT:'production',NEXT_PUBLIC_SITE_URL:origin};
 const request=(name, extra={}, props={},path='/')=>new Request(origin+'/api/_site/events',{
   method:'POST',headers:{origin,'Content-Type':'application/json', ...extra},
   body:JSON.stringify({name,path,props:{...props,account:'PRIVATE',order_id:'PRIVATE'},shipsite_project_id:'wrong'})
 });
 const rows=()=>sql.prepare('SELECT * FROM shipsite_events WHERE id<>?').all('old');
 const status=async (...args)=>(await events(request(...args),env)).status;
 assert.equal(await status('page_view',{origin:'https://example.org'}),403);
 assert.equal(await status('page_view',{}, {},'/?ref=PRIVATE'),400);
 assert.equal(await status('page_view',{'sec-gpc':'1'}),204);
 assert.equal(await status('page_view',{dnt:'1'}),204);

 for(const name of ['checkout_started','purchase','first_paid_use']) assert.equal(await status(name),400);
 assert.equal(rows().length,0);
 const sequence=['page_view','task_start','task_complete','export'];
 for(const name of sequence) assert.equal(await status(name,{}, {entrance:true,offer_id:plan}),201);
 assert.equal(JSON.parse(rows()[0].props).entrance,true);
 assert.equal(await status('page_view',{'X-Shipsite-Probe':'1'}),201);
 assert.equal(JSON.parse(rows().at(-1).props).probe,1);
 const all=rows();
 assert.ok(all.every(row=>row.shipsite_project_id===project));
 assert.ok(!JSON.stringify(all).includes('PRIVATE'));
 sql.close();
});
