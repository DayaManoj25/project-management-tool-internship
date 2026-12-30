// Jest = test runner. Supertest (used inside the tests) sends HTTP requests
// to our Express app without starting a real server.
/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  // SWC compiles TypeScript to JavaScript very fast for the tests
  // (type errors are caught separately by `tsc --noEmit`).
  transform: { '^.+\\.ts$': '@swc/jest' },
  // The generated Prisma client imports "./enums.js" while the file on disk is
  // enums.ts; map ".js" imports back to the TypeScript file.
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  // Runs ONCE before all tests: create + migrate the test database
  globalSetup: '<rootDir>/test/global-setup.ts',
  // Runs before EACH test file: point the app at the test database
  setupFiles: ['<rootDir>/test/setup-env.ts'],
  collectCoverageFrom: ['src/**/*.ts', '!src/generated/**', '!src/server.ts', '!src/worker.ts', '!src/types/**'],
  // On GitHub, failed tests also become annotations on the commit: the name and
  // message are visible without opening (or being allowed to open) the log.
  reporters: process.env.GITHUB_ACTIONS ? ['default', ['github-actions', { silent: false }]] : ['default'],
  // `npm run test:coverage` (CI) FAILS if coverage drops below these. The
  // spec asks for 70%+; we're at ~97% statements / ~90% branches, so the bar
  // sits a little under that: a real drop fails the build, small changes don't.
  coverageThreshold: { global: { statements: 95, branches: 85, functions: 95, lines: 95 } },
};
