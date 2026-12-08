import {Frame} from './Frame';import ContactForm from './ContactForm';import {uiStringsFor} from '@/lib/ui-strings';import type {NativeRouteProps} from './registry';
export default function Contact(p:NativeRouteProps){return <Frame {...p}><ContactForm t={uiStringsFor(p.config.language)}/></Frame>}
