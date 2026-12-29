import touchStates from "./postcss-touch-states.mjs";

const postcssConfig = {
  plugins: [
    ["@tailwindcss/postcss", {}],
    // After Tailwind, so it sees the final CSS.
    process.env.TRACT_WEBPACK ? ["./postcss-touch-states.cjs", {}] : touchStates,
  ],
};

export default postcssConfig;
