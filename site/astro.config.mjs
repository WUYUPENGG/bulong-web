import { defineConfig } from "astro/config";

export default defineConfig({
  output: "static",
  site: "https://wuyupengg.github.io/aramhex-web",
  build: {
    format: "directory",
  },
});
