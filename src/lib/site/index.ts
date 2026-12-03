import { SiteConfigError, siteInfo, siteType, type SiteType } from './config';
import { depotSource } from './depot';
import { terminalSource } from './terminal';
import type { SiteSource } from './types';

export { LayoutConflict, WriteRefused } from '@/lib/depotWrite';
export { SiteConfigError, siteInfo, siteType };
export type { SiteSource, SiteType };

/** Sumber data sesuai SITE_TYPE di .env. */
const SOURCES: Partial<Record<SiteType, SiteSource>> = {
  depot: depotSource,
  terminal: terminalSource,
};

export function getSite(): SiteSource {
  const type = siteType();
  const src = SOURCES[type];
  if (!src) throw new SiteConfigError(`SITE_TYPE=${type} is not implemented yet. Use SITE_TYPE=depot for now.`);
  return src;
}
