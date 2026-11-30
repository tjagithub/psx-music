/** @type {import("dependency-cruiser").IConfiguration} */
module.exports = {
  forbidden: [
    {name: "no-circular", severity: "error", from: {}, to: {circular: true}},
    {
      name: "formats-stay-pure",
      comment: "Format parsers know nothing of the app, so they can become a package.",
      severity: "error",
      from: {path: "^src/formats/"},
      to: {path: "^src/", pathNot: "^src/formats/"},
    },
    {
      name: "spu-on-formats-only",
      severity: "error",
      from: {path: "^src/spu/"},
      to: {path: "^src/", pathNot: "^src/(spu|formats)/"},
    },
    {
      name: "no-ui-below",
      comment: "Only main.ts and the UI itself may import the UI.",
      severity: "error",
      from: {path: "^src/(formats|spu|scan|player|library|export|audio)/"},
      to: {path: "^src/ui/"},
    },
    {name: "not-to-tests", severity: "error", from: {path: "^src/"}, to: {path: "^tests/"}},
    {
      name: "not-to-unresolvable",
      severity: "error",
      from: {},
      to: {couldNotResolve: true, pathNot: "[?](worker|url)"},
    },
    {name: "no-orphans", severity: "warn", from: {orphan: true, pathNot: "[.]d[.]ts$"}, to: {}},
  ],
  options: {
    parser: "swc",
    tsConfig: {fileName: "tsconfig.json"},
    doNotFollow: {path: "node_modules"},
    exclude: {path: "[?](worker|url)"},
  },
};
