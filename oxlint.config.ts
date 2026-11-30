import {defineConfig} from "oxlint";

export default defineConfig({
  categories: {
    correctness: "error",
    nursery: "warn",
    pedantic: "warn",
    // Perf hints flag deliberate copies (spread in map, copied keys), so they only warn.
    perf: "warn",
    // Restriction rules are opt-in one by one; as a category they fight bitwise decoding code.
    restriction: "off",
    style: "allow",
    suspicious: "warn",
  },
  // tsc already reports undefined names, and it knows the Bun, Node and DOM globals.
  // ignoreRestSiblings allows `const {a, ...rest} = x` to drop a key.
  rules: {"no-undef": "off", "no-unused-vars": ["error", {ignoreRestSiblings: true}]},
});
