// @ts-check
import { unified } from '@astrojs/markdown-remark';
import starlight from '@astrojs/starlight';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';

import rehypeBreakPaths from './src/markdown/break-paths';

// Served from GitHub Pages at https://doomscroll.niessen.dev/. The Pages
// workflow passes the site's address in; a build of your own gets this one.
const site = process.env.SITE_URL ?? 'https://doomscroll.niessen.dev';
const base = process.env.SITE_BASE ?? '/';
// The base without its trailing slash: '' at the root of a domain.
const root = base.replace(/\/$/, '');

export default defineConfig({
  site,
  base,
  trailingSlash: 'always',
  markdown: {
    // Astro's default processor, satteri (0.11.7), panics without naming
    // the file when a closing tag such as </Steps> ends up inside a list
    // item, which Prettier produces when no blank line precedes it. The
    // unified (remark) pipeline reports the file and line instead.
    processor: unified({ rehypePlugins: [rehypeBreakPaths] }),
  },
  integrations: [
    starlight({
      title: 'Doomscroll',
      description:
        'Scroll TikTok, Instagram Reels and YouTube Shorts side by side in one fast, private app.',
      logo: { src: './src/assets/logo.svg', alt: '' },
      favicon: '/favicon.svg',
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/DavidNiessen/doomscroll' },
      ],
      editLink: {
        baseUrl: 'https://github.com/DavidNiessen/doomscroll/edit/main/apps/web/',
      },
      customCss: [
        '@fontsource-variable/inter',
        '@fontsource-variable/space-grotesk',
        '@fontsource-variable/jetbrains-mono',
        './src/styles/docs.css',
      ],
      lastUpdated: true,
      sidebar: [
        {
          label: 'Start here',
          items: ['docs', 'docs/install', 'docs/first-board'],
        },
        {
          label: 'Using Doomscroll',
          items: [
            'docs/boards-and-feeds',
            'docs/playback',
            'docs/keyboard-shortcuts',
            'docs/accounts',
            'docs/filters',
            'docs/library-and-history',
            'docs/wellbeing',
          ],
        },
        {
          label: 'Help',
          items: ['docs/privacy', 'docs/troubleshooting', 'docs/legal'],
        },
        {
          label: 'Contributing',
          items: [
            'docs/development',
            'docs/architecture',
            'docs/writing-a-provider',
            'docs/fixing-a-provider',
          ],
        },
      ],
      plugins: [
        // Pages outside Starlight cannot be validated; these are the ones
        // the docs link to.
        starlightLinksValidator({ exclude: [`${root}/`, `${root}/#*`] }),
      ],
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
