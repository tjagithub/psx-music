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
  // tsc already reports undefined names, and it knows the Bun, Node and DOM globals.
  rules: {"no-undef": "off"},
});
