import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "design", "node_modules", "test/golden"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/consistent-type-imports": "error",
      "no-console": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
    },
  },
  {
    files: ["src/web/**"],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // The command and the scripts speak to a person through the terminal.
    files: ["src/cli/**", "scripts/**"],
    rules: { "no-console": "off" },
  },
);
