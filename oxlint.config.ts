import {defineConfig} from "oxlint";

export default defineConfig({
  categories: {
    correctness: "error",
    nursery: "warn",
    pedantic: "warn",
    perf: "error",
    restriction: "warn",
    style: "allow",
    suspicious: "warn",
  },
});
