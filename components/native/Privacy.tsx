import {Frame} from './Frame';import type {NativeRouteProps} from './registry';import {uiStringsFor} from '@/lib/ui-strings';
export default function Privacy(p:NativeRouteProps){const t=uiStringsFor(p.config.language);return <Frame {...p}><nav className="contents">{p.content.sections.map(s=><a key={s.id} href={"#"+s.id}>{s.title}</a>)}</nav></Frame>}
