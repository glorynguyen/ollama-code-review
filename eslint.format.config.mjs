import baseConfig from "./eslint.config.mjs";

export default [
    ...baseConfig,
    {
        files: ["**/*.ts"],
        rules: {
            "no-trailing-spaces": "error",
            "eol-last": "error",
        },
    },
];
