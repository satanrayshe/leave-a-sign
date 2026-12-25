import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Reading localStorage on mount and resetting a form when a dialog opens are
      // effects that set state on purpose.
      "react-hooks/set-state-in-effect": "off",
      // The only <img> is a QR code generated in the browser as a data URL.
      "@next/next/no-img-element": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "components/ui/**",
    ".data*/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
