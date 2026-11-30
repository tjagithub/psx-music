/** @type {import("dependency-cruiser").IConfiguration} */
module.exports = {
  forbidden: [
    {name: "no-circular", severity: "error", from: {}, to: {circular: true}},
    {
      name: "disc-at-bottom",
      severity: "error",
      from: {path: "^packages/disc/"},
      to: {path: "^(src|packages)/", pathNot: "^packages/disc/"},
    },
    {
      name: "formats-on-disc-only",
      severity: "error",
      from: {path: "^packages/formats/"},
      to: {path: "^(src|packages)/", pathNot: "^packages/(formats|disc)/"},
    },
    {
      name: "spu-on-formats-only",
      severity: "error",
      from: {path: "^packages/spu/"},
      to: {path: "^(src|packages)/", pathNot: "^packages/(spu|formats|disc)/"},
    },
    {
      name: "scan-on-packages-only",
      severity: "error",
      from: {path: "^packages/scan/"},
      to: {path: "^(src|packages)/", pathNot: "^packages/(scan|formats|disc)/"},
    },
    {
      name: "packages-by-name",
      comment: "Reach another package as @psx/<name>/…, never by a relative path.",
      severity: "error",
      from: {path: "^packages/([^/]+)/"},
      to: {
        path: "^packages/",
        pathNot: "^packages/$1/",
        dependencyTypes: ["local"],
        dependencyTypesNot: ["aliased-workspace"],
      },
    },
    {
      name: "app-uses-package-names",
      severity: "error",
      from: {path: "^(src|tests)/"},
      to: {
        path: "^packages/",
        dependencyTypes: ["local"],
        dependencyTypesNot: ["aliased-workspace"],
      },
    },
    {
      name: "no-ui-below",
      comment: "Only main.ts and the UI itself may import the UI.",
      severity: "error",
      from: {path: "^src/(scan|player|library|export|audio)/"},
      to: {path: "^src/ui/"},
    },
    {
      name: "not-to-tests",
      severity: "error",
      from: {path: "^(src|packages)/"},
      to: {path: "^tests/"},
    },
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
    enhancedResolveOptions: {exportsFields: ["exports"], conditionNames: ["import", "default"]},
  },
};
