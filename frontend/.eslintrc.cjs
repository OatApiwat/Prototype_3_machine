// ESLint v8 config (the classic one its CLI looks for when there is no eslint.config.js).
// It only needs to catch real breakage: the frontend/Dockerfile runs `npm run lint` before the build.
module.exports = {
  root: true,
  env: { browser: true, es2022: true, node: true },
  parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } },
  settings: { react: { version: 'detect' } },
  plugins: ['react', 'react-hooks'],
  extends: ['eslint:recommended', 'plugin:react/recommended', 'plugin:react-hooks/recommended'],
  rules: {
    // the store of the dashboard hangs its dev hooks off window on purpose
    'react/prop-types': 'off',
  },
};
