export default {
  extends: ["@commitlint/config-conventional"],
  defaultIgnores: false,
  rules: {
    "header-max-length": [2, "always", 72],
    "scope-case": [2, "always", "kebab-case"],
    // Squash commits may include long paragraphs and issue references.
    "body-max-line-length": [0],
    "footer-max-line-length": [0],
  },
};
