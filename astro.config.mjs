import { defineConfig } from "astro/config";
import { satteri } from '@astrojs/markdown-satteri';
import { satteriKatex } from './plugins/satteri-katex';

export default defineConfig({
  output: "static",
  markdown: {
    processor: satteri({
      features: { math: { singleDollarTextMath: false } },
      mdastPlugins: [satteriKatex({ throwOnError: false })],
    }),
  },
  devToolbar: { enabled: false },
});
