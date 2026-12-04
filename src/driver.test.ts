import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { BridgeKind, BridgeLayout, BridgeStopSignal } from "@serverkgg/bridge";
import {
	BOT_CRASH_EVIDENCE,
	BOT_DEPLOY_MODULE,
	BOT_IDENTITY_MODULE,
	BOT_TAB,
	BotSection,
	DEPLOYMENT_EVENT_PATTERN,
	LAUNCHER_RULES,
	LOGIN_LINE,
	NODE_RULES,
} from "@serverkgg/bridge/bot";
import { READY_LINE as LAUNCHER_READY_LINE } from "@serverkgg/bridge/bot/launcher";
import { driver } from "./driver";
import { LAUNCHER_PATH } from "./shared";
import { fakeContext } from "./testing";

const ROOT = new URL("..", import.meta.url).pathname;

const tabs = driver.panel?.tabs ?? [];

describe("validating the driver the way the platform does", () => {
	it("passes the same validate run that happens in the hook and at release", () => {
		const result = Bun.spawnSync(
			[
				`${ROOT}node_modules/.bin/serverk-bridge`,
				"validate",
			],
			{
				cwd: ROOT,
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const output = `${result.stdout.toString()}${result.stderr.toString()}`;

		expect(output).toContain("bot-node is valid");
		expect(output).toContain("manifest: BotPackage, 3 port(s), 3 conditional, 2 tcp+udp");
		expect(output).not.toContain("warning:");
		expect(output).toContain("environment: vault on");
		expect(output).toContain("detect: image/detect.json matches this bridge");
		expect(output).toContain("setup: none");
		expect(result.exitCode).toBe(0);
	});

	it("ships the detection table the launcher reads inside the image", () => {
		expect(readFileSync(`${ROOT}image/Dockerfile`, "utf8")).toContain(
			"COPY image/git-askpass image/detect.json /serverk/",
		);
	});

	it("ships the launcher the bridge compiles at the path the driver starts", () => {
		const manifest = JSON.parse(readFileSync(`${ROOT}package.json`, "utf8"));

		expect(manifest.scripts.compile).toBe("serverk-bridge compile --launcher");
		expect(readFileSync(`${ROOT}image/Dockerfile`, "utf8")).toContain(`COPY dist/launcher.mjs ${LAUNCHER_PATH}`);
	});
});

describe("assembling the bot driver", () => {
	it("never gates a start behind a setup flow", () => {
		expect(driver.setup).toBeUndefined();
	});

	it("keeps one bot tab with only the identity card on it", () => {
		expect(tabs.map((tab) => tab.id)).toEqual([
			BOT_TAB,
		]);
		expect(
			tabs[0]?.sections.map((section) => [
				section.id,
				section.layout,
			]),
		).toEqual([
			[
				BotSection.Identity,
				BridgeLayout.Detail,
			],
		]);
	});

	it("registers the identity module and the deploy module the platform invokes", () => {
		expect(driver.modules?.[BOT_IDENTITY_MODULE]?.kind).toBe(BridgeKind.Detail);

		const deploy = driver.modules?.[BOT_DEPLOY_MODULE];

		expect(deploy?.kind).toBe(BridgeKind.Actions);
		expect(deploy?.kind === BridgeKind.Actions && deploy.requiresRunning).toBe(false);
	});

	it("starts through the launcher, flips to running on its ready line and waits up to fifteen minutes for it", () => {
		expect(driver.lifecycle.ready?.test(LAUNCHER_READY_LINE)).toBe(true);
		expect(driver.lifecycle.ready?.test(`${LAUNCHER_READY_LINE} now`)).toBe(false);
		expect(driver.lifecycle.readyTimeoutSeconds).toBe(900);
		expect(driver.lifecycle.onReady).toBeDefined();
	});

	it("calls the bot ready after twenty seconds alive or its login line, and names every known failure", () => {
		expect(driver.lifecycle.graceSeconds).toBe(20);
		expect(driver.lifecycle.stableLine).toBe(LOGIN_LINE);
		expect(driver.events?.patterns).toEqual([
			DEPLOYMENT_EVENT_PATTERN,
			...BOT_CRASH_EVIDENCE,
		]);
	});

	it("stops the bot with SIGTERM at once and kills it after fifteen seconds", () => {
		expect(driver.lifecycle.stopSignal).toBe(BridgeStopSignal.Term);
		expect(driver.lifecycle.stopTimeoutSeconds).toBe(15);
	});

	it("colours the launcher lines and node errors in the console", () => {
		expect(driver.terminal?.rules).toEqual([
			...LAUNCHER_RULES,
			...NODE_RULES,
		]);
		expect(driver.terminal?.commands).toEqual([]);
	});

	it("counts no players, because a bot has none", async () => {
		expect(await driver.query?.sample(fakeContext().context)).toEqual({
			online: null,
			max: null,
		});
	});
});
