import { describeScenarios } from '../scenarios.js';

// Needs the compose stack: see "Run with SpiceDB and OPA" in the README.
const url = process.env.API_URL ?? 'http://localhost:3000';
describeScenarios('SpiceDB and OPA', () => url);
