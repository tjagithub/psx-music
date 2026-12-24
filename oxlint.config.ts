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
  rules: {
    "no-undef": "off",
    "no-unused-vars": ["error", {ignoreRestSiblings: true}],
    // Sequential reads bound memory and keep disc order; optilint asks for a reason at each one.
    "no-await-in-loop": "off",
    // Disc text is bytes, not Unicode: these rules expect code points.
    "require-unicode-regexp": "off",
    "unicorn/no-hex-escape": "off",
    "unicorn/prefer-code-point": "off",
    // Sorting or reversing a fresh array in place is fine.
    "unicorn/no-array-reverse": "off",
    "unicorn/no-array-sort": "off",
    // Taste, with no bug behind it.
    "no-inline-comments": "off",
    "require-await": "off",
    "sort-vars": "off",
    "unicorn/consistent-function-scoping": "off",
    "unicorn/no-array-callback-reference": "off",
    "unicorn/prefer-add-event-listener": "off",
    // Workers have no target origin.
    "unicorn/require-post-message-target-origin": "off",
  },
  overrides: [
    {files: ["tests/**"], rules: {"max-lines-per-function": "off"}},
    {files: ["scripts/**"], rules: {"max-depth": "off"}},
  ],
});
