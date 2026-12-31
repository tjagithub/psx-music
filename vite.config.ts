import {defineConfig} from "vite";
import {offline} from "./scripts/pwa/plugin";

export default defineConfig({
  base: "./",
  plugins: [offline()],
  worker: {format: "es"},
  build: {target: "es2022"},
});
