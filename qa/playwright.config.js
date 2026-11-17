// Meptor MIS UI/QA suite. Runs against the live local stack (http://mis.localhost:8080, Metabase :3000).
// Credentials are read from stack/LOCAL-CREDENTIALS.txt at runtime and never printed.
const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
	testDir: "./tests",
	timeout: 90_000,
	expect: { timeout: 15_000 },
	fullyParallel: false,
	workers: 1,
	retries: 0,
	reporter: [["list"], ["json", { outputFile: "reports/playwright-results.json" }]],
	use: {
		trace: "retain-on-failure",
		screenshot: "only-on-failure",
		actionTimeout: 15_000,
	},
	projects: [
		{ name: "setup", testMatch: /auth\.setup\.js/ },
		{ name: "desktop", testMatch: /\.spec\.js/, testIgnore: /mobile\.spec\.js/, dependencies: ["setup"],
		  use: { viewport: { width: 1440, height: 900 }, storageState: ".auth/state.json" } },
		{ name: "mobile", testMatch: /mobile\.spec\.js/, dependencies: ["setup"],
		  use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: ".auth/state.json" } },
	],
});
