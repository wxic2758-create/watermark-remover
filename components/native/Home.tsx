import {Frame} from './Frame';import Editor from './Editor';import type {NativeRouteProps} from './registry';import {uiStringsFor} from '@/lib/ui-strings';
export default function Home(p:NativeRouteProps){return <Frame {...p}><Editor t={uiStringsFor(p.config.language)}/></Frame>}
