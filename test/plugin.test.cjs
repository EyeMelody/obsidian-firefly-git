"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { JSDOM } = require("jsdom");
const git = require("../src/git-core.cjs");

// Obsidian supplies these modules and the document when loading a desktop plugin.
function createHostLoader({ document, requestUrl, gitOverrides } = {}) {
	class HostClass {}
	const host = { Plugin: HostClass, Modal: HostClass, ItemView: HostClass, PluginSettingTab: HostClass, Notice: HostClass, requestUrl };
	host.setIcon = (element, icon) => { element.dataset.icon = icon; };
	const modules = new Map();
	function loadSource(filename) {
		if (modules.has(filename)) return modules.get(filename).exports;
		const mod = { exports: {} };
		modules.set(filename, mod);
		const localRequire = createRequire(filename);
		const imports = id => {
			if (id === "obsidian") return host;
			if (id === "./git-core.cjs") return { ...git, ...gitOverrides };
			if (id.startsWith("./")) return loadSource(localRequire.resolve(id));
			return localRequire(id);
		};
		const load = compileFunction(fs.readFileSync(filename, "utf8"), ["module", "require", "document"], { filename });
		load(mod, imports, document);
		return mod.exports;
	}
	return loadSource;
}

function loadPlugin(options) {
	const Plugin = createHostLoader(options)(require.resolve("../src/plugin.cjs"));
	const plugin = new Plugin();
	plugin.manifest = { id: "firefly-git", version: "test" };
	return plugin;
}

test("设置页保留原来的页面顺序和图床切换行为", async () => {
	const plugin = loadPlugin();
	const Tab = createHostLoader()(require.resolve("../src/settings-tab.cjs"));
	const tab = new Tab({}, plugin);
	tab.containerEl = { addClass() {} };
	tab.refreshSettingsPage = () => {};
	let saved = 0;
	plugin.saveSettings = async () => { saved++; };
	plugin.settings.imageEmbedInline = true;
	const pages = tab.getSettingDefinitions().filter(item => item.type === "page");
	assert.deepEqual(pages.map(item => item.name), ["通用设置", "目录映射", "Git管理", "图片管理", "问题排查"]);
	const images = pages.find(page => page.name === "图片管理");
	const target = images.items.find(item => item.heading === "图片存储").items.find(item => item.name === "目标存储");
	const options = new Map();
	let update;
	target.render({ addDropdown(render) {
		render({
			addOption(key, label) { options.set(key, label); },
			setValue(value) { assert.equal(value, "LOCAL"); return this; },
			onChange(callback) { update = callback; },
		});
	} });
	assert.deepEqual([...options.keys()], ["LOCAL", "CLOUDFLARE_R2", "AWS_S3", "ALIYUN_OSS", "TENCENTCLOUD_COS"]);
	await update("ALIYUN_OSS");
	assert.equal(plugin.settings.imageStore, "ALIYUN_OSS");
	assert.equal(plugin.settings.imageEmbedInline, false);
	assert.equal(saved, 1);
});

test("环境状态使用原生设置行，成功时隐藏空提示", async () => {
	const dom = new JSDOM('<div class="setting-item"><div><div>环境状态</div><div id="desc"></div></div><div id="control"></div></div>');
	try {
		const { document, HTMLElement } = dom.window;
		HTMLElement.prototype.addClass = function (name) { this.classList.add(name); };
		HTMLElement.prototype.empty = function () { this.replaceChildren(); };
		HTMLElement.prototype.createEl = function (tag, options) {
			const element = document.createElement(tag);
			element.className = options.cls || "";
			element.textContent = options.text || "";
			for (const [key, value] of Object.entries(options.attr || {})) element.setAttribute(key, value);
			return this.appendChild(element);
		};
		HTMLElement.prototype.createDiv = function (options) { return this.createEl("div", options); };
		HTMLElement.prototype.createSpan = function (options) { return this.createEl("span", options); };
		const plugin = loadPlugin();
		let remoteOk = true;
		plugin.getEnvironmentStatus = async () => ({
			git: { ok: true, version: "git version 2.40" },
			project: { ok: true },
			links: { ready: true },
			remote: { checked: true, ok: remoteOk, remote: "origin", branch: "main", message: "连接失败" },
		});
		const Tab = createHostLoader()(require.resolve("../src/settings-tab.cjs"));
		const tab = new Tab({}, plugin);
		const settingEl = document.querySelector(".setting-item");
		const descEl = document.getElementById("desc");
		const controlEl = document.getElementById("control");
		tab.renderEnvironmentStatus({ settingEl, descEl, controlEl });
		await tab.updateEnvironmentStatus();
		assert.equal(settingEl.firstElementChild.firstElementChild.textContent, "环境状态");
		assert.equal(descEl.querySelectorAll(".is-good").length, 3);
		assert.equal(descEl.querySelector('[role="status"]').hidden, true);
		assert.deepEqual([...controlEl.querySelectorAll("button")].map(button => button.textContent), ["重新检测", "删除映射"]);
		assert.ok(controlEl.querySelector(".mod-warning"));
		remoteOk = false;
		await tab.updateEnvironmentStatus(true);
		assert.equal(descEl.querySelector('[role="status"]').hidden, false);
		assert.match(descEl.querySelector('[role="status"]').textContent, /连接失败/);
	} finally {
		dom.window.close();
	}
});

test("修改映射名称时先建立新链接，名称冲突时保留旧链接", async () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-mapping-"));
	const repo = path.join(root, "blog");
	const vault = path.join(root, "vault");
	fs.mkdirSync(vault);
	fs.mkdirSync(path.join(repo, "src/content"), { recursive: true });
	fs.writeFileSync(path.join(repo, "package.json"), "{}");
	fs.writeFileSync(path.join(repo, "src/content.config.ts"), "");
	const plugin = loadPlugin();
	plugin.settings.blogRepositoryPath = repo;
	plugin.settings.mappingSignature = plugin.getMappingConfigKey();
	plugin.getVaultBasePath = () => vault;
	plugin.saveData = async () => {};
	plugin.refreshView = async () => {};
	plugin.scheduleThemeRefresh = () => {};
	plugin.clearEnvironmentCache = () => {};
	plugin.updateVaultStatusMap = () => {};
	plugin.decorateFileExplorer = () => {};
	const indexed = [];
	plugin.app = { vault: { adapter: {
		queue: async action => action(),
		reconcileInternalFile: async file => indexed.push(file),
	} } };
	const oldRoot = path.join(vault, "Firefly");
	fs.mkdirSync(oldRoot);
	for (const section of plugin.getSections()) {
		const target = path.join(repo, section.repoSub);
		fs.mkdirSync(target, { recursive: true });
		fs.symlinkSync(target, path.join(oldRoot, section.folder), "junction");
	}
	const target = path.join(repo, "src/content/posts");
	fs.writeFileSync(path.join(target, "article.md"), "article");
	fs.mkdirSync(path.join(oldRoot, "Taken"));
	assert.equal(await plugin.saveMappingName("folderPosts", "Taken"), false);
	assert.equal(plugin.settings.folderPosts, "Posts");
	assert.equal(fs.readFileSync(path.join(oldRoot, "Posts/article.md"), "utf8"), "article");
	assert.equal(await plugin.saveMappingName("folderPosts", "Articles"), true);
	assert.ok(indexed.indexOf("Firefly/Posts") >= 0);
	assert.ok(indexed.indexOf("Firefly/Posts") < indexed.indexOf("Firefly/Articles"));
	assert.equal(fs.existsSync(path.join(oldRoot, "Posts")), false);
	assert.equal(fs.readFileSync(path.join(oldRoot, "Articles/article.md"), "utf8"), "article");
	assert.equal(await plugin.saveMappingName("folderRoot", "Blog"), true);
	assert.equal(fs.readFileSync(path.join(vault, "Blog/Articles/article.md"), "utf8"), "article");
	assert.ok(fs.statSync(path.join(oldRoot, "Taken")).isDirectory());
	assert.equal(fs.existsSync(path.join(oldRoot, "Articles")), false);
	assert.equal(fs.realpathSync(path.join(vault, "Blog/Gallery")), fs.realpathSync(path.join(repo, "public/gallery")));
});

test("已有三项映射时只补建 Gallery，并保留原来的自定义名称", async () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-gallery-"));
	const repo = path.join(root, "blog");
	const vault = path.join(root, "vault");
	const plugin = loadPlugin();
	plugin.settings.blogRepositoryPath = repo;
	plugin.settings.folderRoot = "Writing";
	plugin.settings.folderPosts = "Articles";
	plugin.settings.mappingSignature = "Writing|Articles|Dynamic|Projects";
	plugin.getVaultBasePath = () => vault;
	plugin.saveData = async () => {};
	plugin.clearEnvironmentCache = () => {};
	const indexed = [];
	plugin.refreshMappingIndex = async (removed, mapped) => {
		assert.deepEqual(removed, []);
		indexed.push(...mapped);
	};
	const mappedRoot = path.join(vault, "Writing");
	fs.mkdirSync(mappedRoot, { recursive: true });
	for (const section of plugin.getSections()) {
		const target = path.join(repo, section.repoSub);
		fs.mkdirSync(target, { recursive: true });
		if (section.key !== "gallery") fs.symlinkSync(target, path.join(mappedRoot, section.folder), "junction");
	}
	await plugin.upgradeGalleryMapping();
	assert.equal(plugin.settings.mappingSignature, "Writing|Articles|Dynamic|Projects|Gallery");
	assert.deepEqual(indexed, ["Writing/Gallery"]);
	assert.equal(fs.realpathSync(path.join(mappedRoot, "Articles")), fs.realpathSync(path.join(repo, "src/content/posts")));
	assert.equal(fs.realpathSync(path.join(mappedRoot, "Gallery")), fs.realpathSync(path.join(repo, "public/gallery")));
	assert.equal(plugin.getVaultRelativeForStatus("public/gallery/album/cover.png"), "Writing/Gallery/album/cover.png");
	await plugin.upgradeGalleryMapping();
	assert.equal(indexed.length, 1);
});

test("图床模板区分仓库分区和映射名称，并迁移旧模板", async () => {
	const key = "assets/posts/Articles/ai-art/picture.png";
	const requestUrl = async request => {
		if (request.method === "PUT") return { status: 200 };
		return { status: 200, text: "<ListBucketResult><Key>" + key + "</Key><Key>assets/other.png</Key></ListBucketResult>" };
	};
	const plugin = loadPlugin({ requestUrl });
	plugin.loadData = async () => ({
		folderPosts: "Articles",
		r2Setting: { path: "old/{section}/{filename}" },
	});
	plugin.readEnvironmentCache = () => null;
	plugin.getVaultBasePath = () => "";
	let savedTemplate;
	plugin.saveData = async settings => { savedTemplate = settings.r2Setting.path; };
	await plugin.loadSettings();
	assert.equal(savedTemplate, "old/{mapped-section}/{filename}");
	assert.deepEqual(plugin.getImageUploadPathContext("Firefly/Gallery/album/urls.txt"), {
		repoSection: "gallery", mappedSection: "Gallery", folder: "album",
	});
	const config = {
		bucketName: "test-bucket", endpoint: "https://store.example.invalid",
		accessKeyId: "test", secretAccessKey: "fixture",
		path: "assets/{repo-section}/{mapped-section}/{folder}/{filename}",
	};
	plugin.settings.r2Setting = config;
	const image = { name: "picture.png", type: "image/png", arrayBuffer: async () => new Uint8Array([1]).buffer };
	assert.equal(await plugin.uploadImageToStore(image, "CLOUDFLARE_R2", "Firefly/Articles/ai-art/example.md"),
		"https://store.example.invalid/test-bucket/" + key);
	const store = createHostLoader({ requestUrl })(require.resolve("../src/image-store.cjs"));
	assert.deepEqual(await store.listRemoteImageObjects("CLOUDFLARE_R2", config), [key]);
});

test("OSS 和 COS 上传仍发送签名请求并返回配置的公开地址", async () => {
	const requests = [];
	const plugin = loadPlugin({ requestUrl: async request => {
		requests.push(request);
		return { status: 200 };
	} });
	const shared = { bucket: "test-bucket", path: "images/{filename}", customDomainName: "cdn.example.invalid" };
	plugin.settings.ossSetting = { ...shared, region: "oss-cn-test", accessKeyId: "test-id", accessKeySecret: "fixture" };
	plugin.settings.cosSetting = { ...shared, region: "ap-test", secretId: "test-id", secretKey: "fixture" };
	const file = { name: "a b.png", type: "image/png", arrayBuffer: async () => new Uint8Array([1]).buffer };
	for (const provider of ["ALIYUN_OSS", "TENCENTCLOUD_COS"]) {
		assert.equal(await plugin.uploadImageToStore(file, provider, "Firefly/Posts/example.md"), "https://cdn.example.invalid/images/a%20b.png");
	}
	const [oss, cos] = requests;
	assert.deepEqual(requests.map(request => request.method), ["PUT", "PUT"]);
	assert.equal(new URL(oss.url).hostname, shared.bucket + ".oss-cn-test.aliyuncs.com");
	assert.equal(new URL(cos.url).hostname, shared.bucket + ".cos.ap-test.myqcloud.com");
	assert.match(oss.headers.Authorization, /^OSS test-id:/);
	assert.match(cos.headers.Authorization, /q-signature=[a-f0-9]+/);
});

test("Windows 目录只改大小写后，文件状态和自动发布仍匹配 Git 路径", { skip: process.platform !== "win32" }, async () => {
	const vaultPath = "Firefly/Posts/AI-Art/21cQP4Q.md";
	const status = { path: "src/content/posts/ai-art/21cQP4Q.md", status: "已修改" };
	const attachment = { path: "src/content/posts/ai-art/photo.png", status: "未跟踪" };
	const dom = new JSDOM('<div class="workspace-leaf-content" data-type="file-explorer"><div class="nav-files-container"><div class="nav-file-title" data-path="' + vaultPath + '"></div></div></div>');
	try {
		const { document } = dom.window;
		const plugin = loadPlugin({ document, gitOverrides: { getGitStatuses: async () => [status, attachment] } });
		plugin.app = {
			vault: { getMarkdownFiles: () => [{ path: vaultPath }] },
			workspace: { getLeavesOfType: () => [] },
		};
		plugin.statuses = [status];
		plugin.updateVaultStatusMap();
		plugin.decorateFileExplorer();
		assert.equal(document.querySelector(".nav-file-title").dataset.fireflyState, "已修改");

		plugin.settings.autoPublishOnSave = true;
		plugin.pendingAutoPublishPaths.add(vaultPath.toLowerCase());
		plugin.noteAttachments.set(vaultPath.toLowerCase(), new Set(["Firefly/Posts/AI-Art/photo.png"]));
		plugin.getRepoRoot = async () => "test";
		let published;
		plugin.commitPaths = async statuses => { published = statuses; return true; };
		await plugin.flushAutoPublish();
		assert.deepEqual(published, [status, attachment]);
	} finally {
		dom.window.close();
	}
});

test("连续两次装饰相同的文件树，第二次没有节点或属性变化", () => {
	const dom = new JSDOM('<div class="workspace-leaf-content" data-type="file-explorer"><div class="nav-files-container"><div class="nav-folder"><div class="nav-folder-title" data-path="Firefly"></div></div><div class="nav-folder"><div class="nav-folder-title" data-path="Firefly/Posts"></div></div></div></div>');
	const { document, MutationObserver } = dom.window;
	const plugin = loadPlugin({ document });
	const observer = new MutationObserver(() => {});
	observer.observe(document.body, { subtree: true, childList: true, attributes: true });
	try {
		plugin.decorateFileExplorer();
		assert.ok(observer.takeRecords().length > 0);
		assert.equal(document.querySelectorAll(".firefly-folder-tag").length, 2);
		plugin.decorateFileExplorer();
		assert.equal(observer.takeRecords().length, 0);
	} finally {
		observer.disconnect();
		dom.window.close();
	}
});

test("置顶通过原生排序完成，关闭置顶时恢复原顺序", () => {
	const dom = new JSDOM('<div class="workspace-leaf-content" data-type="file-explorer"><div class="nav-files-container"><div class="nav-folder"><div class="nav-folder-title" data-path="Other"></div></div><div class="nav-folder"><div class="nav-folder-title" data-path="Firefly"></div></div></div></div>');
	const plugin = loadPlugin({ document: dom.window.document });
	const root = {};
	const items = ["Other", "Firefly", "Last"].map(path => ({ file: { path } }));
	const original = () => items;
	let sorts = 0;
	const view = { getSortedFolderItems: original, requestSort() { sorts++; } };
	plugin.app = {
		vault: { getRoot: () => root },
		workspace: { getLeavesOfType: () => [{ view }] },
	};
	try {
		plugin.decorateFileExplorer();
		assert.deepEqual(view.getSortedFolderItems(root), [items[1], items[0], items[2]]);
		const pin = dom.window.document.querySelector(".firefly-tag-root + .firefly-root-pin");
		assert.equal(pin.dataset.icon, "pin");
		assert.equal(dom.window.document.querySelectorAll(".firefly-root-pin").length, 1);
		assert.equal(view.getSortedFolderItems({}), items);
		assert.deepEqual([...dom.window.document.querySelectorAll(".nav-folder-title")].map(el => el.dataset.path), ["Other", "Firefly"]);
		plugin.decorateFileExplorer();
		assert.equal(sorts, 1);
		plugin.settings.pinFolderToTop = false;
		plugin.decorateFileExplorer();
		assert.equal(dom.window.document.querySelector(".firefly-root-pin"), null);
		assert.equal(view.getSortedFolderItems(root), items);
		assert.equal(sorts, 2);
		plugin.explorerSortHooks.get(view).dispose();
		assert.equal(view.getSortedFolderItems, original);
	} finally {
		dom.window.close();
	}
});

test("较慢的旧配置检查不会覆盖新配置；相同配置共享检查", async () => {
	const repo = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-env-test-"));
	fs.mkdirSync(path.join(repo, "src/content/posts"), { recursive: true });
	fs.writeFileSync(path.join(repo, "package.json"), "{}");
	fs.writeFileSync(path.join(repo, "src/content.config.ts"), "");
	let started;
	const active = new Map();
	const plugin = loadPlugin({ gitOverrides: {
		detectGitCli: async () => ({ ok: true, version: "test" }),
		detectRemotePush: (repoPath, remote, branch) => {
			assert.equal(repoPath, repo);
			assert.equal(active.has(branch), false);
			const pending = new Promise(resolve => active.set(branch, () => resolve({ ok: true, branch })));
			started();
			return pending;
		},
	} });
	plugin.settings.blogRepositoryPath = repo;
	plugin.getVaultBasePath = () => "";
	const written = [];
	plugin.persistEnvironmentCache = async () => written.push(plugin.environmentCache.status.remote.branch);
	async function start(branch) {
		plugin.settings.branch = branch;
		const ready = new Promise(resolve => { started = resolve; });
		const check = plugin.getEnvironmentStatus({ refreshRemote: true });
		await ready;
		return { check };
	}
	const a = await start("draft");
	const b = await start("main");
	const same = plugin.getRemoteStatus(repo, true, { key: plugin.getRemoteConfigKey(), remote: "origin", branch: "main", proxy: "" });
	active.get("main")();
	assert.equal((await b.check).remote.branch, "main");
	assert.equal((await same).branch, "main");
	active.get("draft")();
	assert.equal((await a.check).remote.branch, "draft");
	assert.deepEqual(written, ["main"]);
	assert.equal(plugin.environmentCache.status.remote.branch, "main");
});

test("S3 与 R2 上传分别沿用桶地址、路径编码和公开域名", async () => {
	const requests = [];
	const plugin = loadPlugin({ requestUrl: async request => {
		requests.push(request);
		return { status: 200 };
	} });
	const config = { bucketName: "test-bucket", accessKeyId: "test", secretAccessKey: "fixture", path: "images/{filename}" };
	plugin.settings.awsS3Setting = { ...config, region: "us-west-1" };
	plugin.settings.r2Setting = { ...config, endpoint: "https://r2.example.invalid/", customDomainName: "cdn.example.invalid" };
	const image = { name: "a b.png", type: "image/png", arrayBuffer: async () => new Uint8Array([1]).buffer };
	const source = "Firefly/Posts/example.md";
	const awsUrl = "https://test-bucket.s3.us-west-1.amazonaws.com/images/a%20b.png";
	assert.equal(await plugin.uploadImageToStore(image, "AWS_S3", source), awsUrl);
	assert.equal(await plugin.uploadImageToStore(image, "CLOUDFLARE_R2", source), "https://cdn.example.invalid/images/a%20b.png");
	assert.deepEqual(requests.map(r => [r.method, r.url]), [["PUT", awsUrl], ["PUT", "https://r2.example.invalid/test-bucket/images/a%20b.png"]]);
});
