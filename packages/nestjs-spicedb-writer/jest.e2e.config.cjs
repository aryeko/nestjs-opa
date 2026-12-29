module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/test/**/*.e2e.ts'],
  // A failed test can leave connections open, which would keep Jest running.
  forceExit: true,
};
