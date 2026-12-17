'use client';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { conversion } from '../lib/conversion';
export default function ConversionView() {
  const path = usePathname();
  useEffect(() => { conversion('page_view'); }, [path]);
  return null;
}
