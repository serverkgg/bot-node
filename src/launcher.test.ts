import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	BOT_STATE_DIR,
	BotFramework,
	BotPlatform,
	BotRuntime,
	DEPLOY_MARKER as BRIDGE_DEPLOY_MARKER,
	LAUNCHER_KEYS as BRIDGE_LAUNCHER_KEYS,
	detect,
	detectWantedFiles,
	renderDetectTable,
} from "@serverkgg/bridge/bot";
import {
	botEnvironment,
	DEFAULT_STATE_DIR,
	DEPLOY_MARKER,
	detectManager,
	detectStart,
	installArgv,
	LAUNCHER_KEYS,
	NODE_OPTIONS_KEY,
	READY_LINE,
	RESUME_KEY,
	startCandidates,
} from "@serverkgg/bridge/bot/launcher";
import { READY_LINE as READY_PATTERN } from "./lifecycle";
import { LAUNCHER_NODE_OPTIONS, STATE_DIR } from "./shared";

const ROOT = new URL("..", import.meta.url).pathname;

const TABLE_FILE = join(ROOT, "image", "detect.json");

const TEMPLATES = join(ROOT, "templates");

const ASKPASS = join(ROOT, "image", "git-askpass");

const SHA = "0123456789abcdef0123456789abcdef01234567";

const templateStart = (name: string) => {
	const dir = join(TEMPLATES, name);
	const packageJson = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
	const files = new Set(startCandidates(packageJson).filter((file: string) => existsSync(join(dir, file))));

	return detectStart(files, packageJson, {
		procfile: existsSync(join(dir, "Procfile")) ? readFileSync(join(dir, "Procfile"), "utf8") : null,
	});
};

describe("the detection table", () => {
	it("is the table the bridge renders, committed beside the launcher", () => {
		expect(readFileSync(TABLE_FILE, "utf8")).toBe(renderDetectTable());
	});
});

describe("agreeing with the bridge", () => {
	it("strips exactly the launcher keys the driver hands it, plus its own resume state", () => {
		expect(NODE_OPTIONS_KEY).toBe(LAUNCHER_NODE_OPTIONS);
		expect(
			[
				...LAUNCHER_KEYS,
			].sort(),
		).toEqual(
			[
				...BRIDGE_LAUNCHER_KEYS,
				LAUNCHER_NODE_OPTIONS,
				RESUME_KEY,
			].sort(),
		);
		expect(
			botEnvironment({
				SERVERK_GIT_TOKEN: "ghs_installation",
				SERVERK_REPO_REF: SHA,
				SERVERK_INSTALL_COMMAND: "npm i",
				SERVERK_PRE_DEPLOY_COMMAND: "prisma migrate deploy",
				DISCORD_TOKEN: "token",
				SERVERK_BOT: "1",
			}),
		).toEqual({
			DISCORD_TOKEN: "token",
			SERVERK_BOT: "1",
		});
	});

	it("reads the deploy marker where the bridge writes it, and the ready line the lifecycle waits for", () => {
		expect(BRIDGE_DEPLOY_MARKER).toBe(`${BOT_STATE_DIR}/${DEPLOY_MARKER}`);
		expect(DEFAULT_STATE_DIR).toBe(STATE_DIR);
		expect(READY_PATTERN.test(READY_LINE)).toBe(true);
	});
});

describe("starting the templates", () => {
	it("runs both templates through their start script", () => {
		for (const name of [
			"discord-node",
			"telegram-node",
		]) {
			expect(templateStart(name)).toEqual({
				source: "start-script",
				argv: [
					"sh",
					"-c",
					"exec node index.js",
				],
			});
		}
	});

	it("installs both templates with npm ci from their committed lockfile", () => {
		for (const name of [
			"discord-node",
			"telegram-node",
		]) {
			const dir = join(TEMPLATES, name);
			const plan = detectManager(
				new Set(
					readdirSync(dir).filter((file) =>
						[
							"package.json",
							"package-lock.json",
						].includes(file),
					),
				),
				JSON.parse(readFileSync(join(dir, "package.json"), "utf8")),
			);

			expect(plan).toEqual({
				manager: "npm",
				locked: true,
				lockfile: "package-lock.json",
			});
			expect(installArgv(plan)).toEqual([
				"npm",
				"ci",
			]);
		}
	});
});

describe("the templates as the platform inspects them", () => {
	const inspect = (name: string) => {
		const dir = join(TEMPLATES, name);
		const files = readdirSync(dir).map((path) => ({
			path,
		}));
		const contents = Object.fromEntries(
			detectWantedFiles(files).map((path) => [
				path,
				readFileSync(join(dir, path), "utf8"),
			]),
		);

		return detect({
			files,
			contents,
		});
	};

	it("detects each template cleanly and agrees with the launcher on how to start it", () => {
		const expected = {
			"discord-node": {
				platform: BotPlatform.Discord,
				framework: BotFramework.DiscordJs,
				tokenKey: "DISCORD_TOKEN",
			},
			"telegram-node": {
				platform: BotPlatform.Telegram,
				framework: BotFramework.Grammy,
				tokenKey: "TELEGRAM_TOKEN",
			},
		};

		for (const [name, wanted] of Object.entries(expected)) {
			const result = inspect(name);

			expect(result).toMatchObject({
				runtime: BotRuntime.Node,
				package: "bot-node",
				install: {
					command: "npm ci",
				},
				start: {
					command: "node index.js",
				},
				warnings: [],
				...wanted,
			});
			expect(templateStart(name)?.argv.at(-1)).toBe(`exec ${result.start?.command}`);
		}
	});
});

describe("the git environment", () => {
	it("answers askpass only for the repository's own host", () => {
		const ask = (prompt: string) => {
			const result = Bun.spawnSync(
				[
					"sh",
					ASKPASS,
					prompt,
				],
				{
					env: {
						SERVERK_GIT_HOST: "github.com",
						SERVERK_GIT_TOKEN: "ghs_installation",
					},
					stdout: "pipe",
				},
			);

			return {
				code: result.exitCode,
				answer: result.stdout.toString().trim(),
			};
		};

		expect(ask("Username for 'https://github.com': ")).toEqual({
			code: 0,
			answer: "x-access-token",
		});
		expect(ask("Password for 'https://x-access-token@github.com': ")).toEqual({
			code: 0,
			answer: "ghs_installation",
		});
		expect(ask("Password for 'https://x-access-token@evil.example': ").code).toBe(1);
		expect(ask("Username for 'https://github.com.evil.example': ").code).toBe(1);
	});
});
