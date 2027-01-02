/** Site-relative links (respecting Astro's base path), with trailing slashes. */
const BASE = import.meta.env.BASE_URL.replace(/\/?$/, '/');

export function href(path = '', hash?: string): string {
  const clean = path.replace(/^\/+|\/+$/g, '');
  const isFile = /\.[a-z0-9]+$/i.test(clean);
  const url = clean ? `${BASE}${clean}${isFile ? '' : '/'}` : BASE;
  return hash ? `${url}#${hash}` : url;
}

export const dayHref = (dayOrSlug: string, daySlugs?: ReadonlyMap<string, string>) =>
  href(daySlugs?.get(dayOrSlug) ?? dayOrSlug);
export const updateHref = (slug: string) => href(`updates/${slug}`);
export const updatesHref = () => href('updates');
export const docsHref = (id?: string) => href('docs-changes', id ? `c-${id}` : undefined);
export const searchHref = () => href('search');
export const tagHref = (tag: string) => href(`tag/${tag}`);
export const archiveHref = (month?: string) => href('archive', month ? `m-${month}` : undefined);
export const rssHref = () => href('rss.xml');
