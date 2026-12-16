/** Placeholder ESLint config — expand when app lint scripts are wired (BC-8). */
module.exports = {
  root: true,
  env: { browser: true, es2022: true, node: true, webextensions: true },
  parserOptions: { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true } },
  ignorePatterns: ["node_modules/", "dist/"],
  rules: {},
};
