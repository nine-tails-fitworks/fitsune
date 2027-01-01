import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    {
      // The policy blocks this style attribute and reports an error on every page. app.css hides the element instead.
      name: 'announcer-without-style',
      enforce: 'pre',
      transform: {
        filter: { id: /kit\/src\/runtime\/components\/root\.svelte$/ },
        handler(code) {
          const changed = code.replace(/(<div\s+id="svelte-announcer"[^>]*?)\sstyle="[^"]*"/, '$1');
          if (changed === code) throw new Error("SvelteKit's announcer has changed, see announcer-without-style in vite.config.ts");
          return changed;
        },
      },
    },
    sveltekit({
      adapter: adapter(),
      csp: {
        mode: 'nonce',
        directives: {
          'default-src': ['none'],
          'script-src': ['self', 'wasm-unsafe-eval'],
          'style-src': ['self'],
          'img-src': ['self', 'https://images.evetech.net'],
          'connect-src': ['self'],
          'font-src': ['self'],
          'base-uri': ['none'],
          'frame-ancestors': ['none'],
          'form-action': ['self', 'https://login.eveonline.com'],
        },
      },
    }),
  ],
});
