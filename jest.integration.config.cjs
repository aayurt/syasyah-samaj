/**
 * Integration-suite runner (Payload-backed, real Postgres).
 *
 * Payload 3.x ships ESM, so the default CJS Jest config cannot load it; these
 * suites need Node's ESM VM. Run them from a container/host that has the app
 * environment:
 *
 *   NODE_OPTIONS=--experimental-vm-modules \
 *     node_modules/.bin/jest --config jest.integration.config.cjs --forceExit
 *
 * The suites bootstrap Payload themselves and purge only their own fixtures.
 */
module.exports = {
  testEnvironment: 'node',
  rootDir: __dirname,
  testMatch: ['<rootDir>/src/**/*.integration.test.ts'],
  transform: { '^.+\\.tsx?$': ['ts-jest', { useESM: true, tsconfig: { module: 'ESNext', moduleResolution: 'Bundler', allowJs: true } }] },
  extensionsToTreatAsEsm: ['.ts'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
  transformIgnorePatterns: [],
}
