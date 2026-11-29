import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "**/target/**", "**/coverage/**", "**/test-results/**", "**/playwright-report/**", "**/gen/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }]
    }
  },
  {
    files: ["**/tests/**/*.{ts,tsx}", "**/*.config.{ts,js,mjs}", "scripts/**/*.mjs", "eslint.config.mjs"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } }
  },
  {
    files: ["packages/vault-format/src/validation.ts"],
    rules: { "no-control-regex": "off" }
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    languageOptions: { globals: globals.node }
  }
);
