import vue from "@vitejs/plugin-vue";
import vueJsx from "@vitejs/plugin-vue-jsx";
import wails from "@wailsio/runtime/plugins/vite";
import { codeInspectorPlugin } from "code-inspector-plugin";
import path from "path";
import { defineConfig } from "vite";
import topLevelAwait from "vite-plugin-top-level-await";
import { staticI18nPlugin } from "./plugins/static-i18n-plugin.js";

const isDev = process.env.NODE_ENV === "development";

// https://vitejs.dev/config/
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@bindings": path.resolve(__dirname, "./bindings"),
    },
  },
  build: {
    target: ["es2019", "safari13"],
    cssTarget: "safari13",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) {
            return undefined;
          }
          if (id.includes("/vue/") || id.includes("/vue-router/")) {
            return "vendor-vue";
          }
          if (id.includes("/@wailsio/runtime/")) {
            return "vendor-wails";
          }
          if (id.includes("/chart.js/") || id.includes("/vue-chartjs/")) {
            return "vendor-charts";
          }
          if (id.includes("/@floating-ui/")) {
            return "vendor-floating-ui";
          }
          if (id.includes("/sortablejs/")) {
            return "vendor-sortable";
          }
          if (
            id.includes("/dayjs/")
            || id.includes("/resize-observer-polyfill/")
            || id.includes("/copy-text-to-clipboard/")
          ) {
            return "vendor-utils";
          }
          return "vendor";
        },
      },
    },
  },
  plugins: [
    isDev &&
      codeInspectorPlugin({
        bundler: "vite",
        editor: "code",
        hotKeys: ["ctrlKey"],
      }),
    wails("./bindings"),
    topLevelAwait(),
    staticI18nPlugin(),
    vue(),
    vueJsx(),
  ].filter(Boolean),
});
