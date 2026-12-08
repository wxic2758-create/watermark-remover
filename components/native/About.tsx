import {Frame} from './Frame';import type {NativeRouteProps} from './registry';import {uiStringsFor} from '@/lib/ui-strings';
export default function About(p:NativeRouteProps){const t=uiStringsFor(p.config.language);return <Frame {...p}><aside className="methodLink"><a href="/#editor">{t.openEditor}</a></aside></Frame>}
