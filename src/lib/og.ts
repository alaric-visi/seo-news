/**
 * Open Graph images (1200 x 630 PNG), rendered at build time with satori + resvg.
 * Same look as the site: pale ground, ink Funnel Display headline, white cards on a grey panel.
 */
import { Resvg } from '@resvg/resvg-js';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import satori from 'satori';
import { BRAND } from './brand';

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

const require = createRequire(import.meta.url);
const font = (pkg: string, file: string) => readFileSync(require.resolve(`${pkg}/files/${file}`));

let logoDataUriCache: string | null = null;
function loadLogoDataUri(): string {
  if (!logoDataUriCache) {
    logoDataUriCache = `data:image/png;base64,${readFileSync(join(process.cwd(), 'public', 'icon-512.png')).toString('base64')}`;
  }
  return logoDataUriCache;
}

let fonts: Parameters<typeof satori>[1]['fonts'] | null = null;
function loadFonts() {
  fonts ??= [
    { name: 'Inter', data: font('@fontsource/inter', 'inter-latin-400-normal.woff'), weight: 400, style: 'normal' },
    { name: 'Funnel Display', data: font('@fontsource/funnel-display', 'funnel-display-latin-400-normal.woff'), weight: 400, style: 'normal' },
  ];
  return fonts;
}

export interface OgContent {
  /** Small line above the title, e.g. the date. */
  kicker: string;
  title: string;
  subtitle?: string;
  /** Cards along the bottom, e.g. "14 stories". */
  pills?: string[];
  /** Mark the first card as live (an active rollout). */
  highlightFirstPill?: boolean;
}

type Node = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, children?: unknown, extra: Record<string, unknown> = {}): Node => ({
  type,
  props: { style: { display: 'flex', ...style }, children, ...extra },
});

/** Shrinks the title as it gets longer so it always fits in three lines. */
function titleSize(title: string): number {
  if (title.length <= 40) return 84;
  if (title.length <= 70) return 70;
  if (title.length <= 100) return 60;
  return 52;
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > max * 0.6 ? cut.lastIndexOf(' ') : cut.length).replace(/[\s,.;:–—-]+$/, '')}…`;
}

export async function renderOgImage(content: OgContent): Promise<Buffer> {
  const title = clip(content.title, 130);
  const pills = content.pills ?? [];

  const tree = h(
    'div',
    { width: '100%', height: '100%', flexDirection: 'column', backgroundColor: BRAND.paper, fontFamily: 'Inter', color: BRAND.ink },
    [
      h('div', { flexDirection: 'column', justifyContent: 'space-between', flexGrow: 1, padding: '48px 60px 40px' }, [
        // Header: logo, name, domain
        h('div', { alignItems: 'center', justifyContent: 'space-between' }, [
          h('div', { alignItems: 'center', gap: 16 }, [
            h('img', { width: 56, height: 56 }, undefined, { src: loadLogoDataUri(), width: 56, height: 56 }),
            h('div', { fontFamily: 'Funnel Display', fontSize: 38, letterSpacing: '-0.035em' }, 'SEO News'),
          ]),
          h('div', { fontSize: 22, color: BRAND.mute }, 'seo-news.mikehiggins.me.uk'),
        ]),

        // Body: kicker, title, subtitle
        h('div', { flexDirection: 'column', gap: 14 }, [
          h('div', { fontFamily: 'Funnel Display', fontSize: 27, color: BRAND.teal }, content.kicker),
          h('div', { fontFamily: 'Funnel Display', fontSize: titleSize(title), lineHeight: 1.06, letterSpacing: '-0.028em' }, title),
          ...(content.subtitle ? [h('div', { fontSize: 25, lineHeight: 1.4, color: BRAND.body }, clip(content.subtitle, 140))] : []),
        ]),
      ]),

      // Footer: cards on the grey panel, and attribution
      h('div', { alignItems: 'center', justifyContent: 'space-between', padding: '28px 60px', backgroundColor: BRAND.panel }, [
        h(
          'div',
          { gap: 12 },
          pills.map((p, i) => {
            const live = i === 0 && content.highlightFirstPill;
            return h(
              'div',
              { alignItems: 'center', gap: 10, padding: '12px 18px', borderRadius: 6, backgroundColor: BRAND.card, fontFamily: 'Funnel Display', fontSize: 23, color: live ? BRAND.liveText : BRAND.ink },
              [...(live ? [h('div', { width: 12, height: 12, borderRadius: 6, backgroundColor: BRAND.live })] : []), h('div', {}, p)],
            );
          }),
        ),
        h('div', { fontSize: 22, color: BRAND.mute }, 'by Mike Higgins'),
      ]),
    ],
  );

  const svg = await satori(tree as any, { width: OG_WIDTH, height: OG_HEIGHT, fonts: loadFonts() });
  // satori has already turned text into paths, so skip resvg's system font scan
  // (it costs ~1.5 s per image).
  return new Resvg(svg, { fitTo: { mode: 'width', value: OG_WIDTH }, font: { loadSystemFonts: false } }).render().asPng();
}
