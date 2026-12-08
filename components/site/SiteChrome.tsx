'use client';
import {usePathname} from 'next/navigation';
import type {SiteConfig} from '@/lib/site-config';
import {uiStringsFor} from '@/lib/ui-strings';
export function SiteHeader({config,currentPath,path}:{config:SiteConfig,currentPath?:string,path?:string}){const pathname=usePathname() ?? currentPath ?? path ?? '';const t=uiStringsFor(config.language);return <header><a className="skip" href="#main-content">{t.skip}</a><div className="rail bar"><a className="brand" href="/">{config.brandLogo&&<img src={config.brandLogo} alt="" width="32" height="32"/>}{config.brandName}</a><nav>{config.nav.map(n=><a key={n.href} href={n.href} aria-current={pathname.replace(/\/$/,'')===n.href.replace(/\/$/,'')?'page':undefined}>{n.label}</a>)}</nav></div></header>}
export function SiteFooter({config}:{config:SiteConfig}){return <footer><div className="rail">{(config.footerGroups??[]).map(g=><div key={g.title}><strong>{g.title}</strong><nav>{g.links.map(n=><a key={n.href} href={n.href}>{n.label}</a>)}</nav></div>)}<p>{config.footerNote}</p></div></footer>}
