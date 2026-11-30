import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import stylex from "@stylexjs/unplugin";

export default defineConfig({
  srcDir: "./ui",
  output: "static",
  integrations: [react()],
  // Page CSS stays inline, so the StyleX plugin finds no CSS asset in the client
  // bundle and always writes its rules to assets/stylex.css (linked in Base.astro).
  build: { inlineStylesheets: "always" },
  vite: {
    plugins: [
      stylex.vite({
        unstable_moduleResolution: { type: "commonJS", rootDir: process.cwd() },
      }),
    ],
  },
});
