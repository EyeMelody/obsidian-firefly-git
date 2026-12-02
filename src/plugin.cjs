"use strict";

const {
	Plugin,
	ItemView,
	Modal,
	Notice,
	setIcon,
	addIcon,
	requestUrl,
} = require("obsidian");
const { execFile } = require("child_process");
const { promisify } = require("util");
const {
	runGit,
	gitErrorMessage,
	detectGitCli,
	detectRemotePush,
	assertGitRepository,
	getPathDiff,
	getGitStatuses,
	commitAndPush,
	pathExists,
} = require("./git-core.cjs");
const FireflyGitSettingTab = require("./settings-tab.cjs");
const { installRootSort } = require("./file-explorer.cjs");
const {
	DEFAULT_IMAGE_OBJECT_PATH,
	DEFAULT_SETTINGS,
	DEFAULT_FIREFLY_VAULT_ROOT,
	normalizeImageStore,
	getImageConfig,
	trimSetting,
	sanitizeFolderName,
} = require("./settings-model.cjs");
const {
	IMAGE_FILE_EXTENSION_PATTERN,
	IMAGE_MIME_TYPES,
	getImageStoreConfigError,
	buildImageObjectPublicUrl,
	getImageContentType,
	listRemoteImageObjects,
	deleteRemoteImageObject,
	uploadImage,
} = require("./image-store.cjs");
const path = require("path");
const fs = require("fs").promises;
const fsNative = require("fs");
const { StateField, StateEffect } = require("@codemirror/state");

// Keep pending image insertions in editor state so edits move the original range.
const trackImageRange = StateEffect.define();
const imageRanges = StateField.define({
	create: () => new Map(),
	update(ranges, transaction) {
		if (!ranges.size && !transaction.effects.length) return ranges;
		const next = new Map();
		for (const [id, range] of ranges) {
			if (transaction.changes.touchesRange(range.from, range.to) === "cover") continue;
			const from = transaction.changes.mapPos(range.from, 1);
			const to = Math.max(from, transaction.changes.mapPos(range.to, -1));
			next.set(id, { from, to });
		}
		for (const effect of transaction.effects) {
			if (!effect.is(trackImageRange)) continue;
			const { id, range } = effect.value;
			if (range) next.set(id, range);
			else next.delete(id);
		}
		return next;
	},
});

const execFileAsync = promisify(execFile);
const VIEW_TYPE = "firefly-git-view";
const MAX_LOG_BYTES = 256 * 1024;
const MAX_LOG_BACKUPS = 2;

const CUSTOM_ICON_FILENAME = "firefly-obsidian-gray.svg";
function normalizeImagePathForCompare(value) {
	let raw = String(value || "").trim();
	if (!raw) return "";
	if (/^\/\//.test(raw)) raw = "https:" + raw;
	if (/^https?:\/\//i.test(raw)) {
		try { raw = new URL(raw).pathname; } catch (error) { raw = raw.replace(/^https?:\/\/[^/]+/i, ""); }
	} else {
		raw = raw.split(/[?#]/)[0];
	}
	try { raw = decodeURIComponent(raw); } catch (error) {}
	return raw.replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/^\/+|\/+$/g, "");
}

function collectMarkdownFiles(dir) {
	const files = [];
	if (!fsNative.existsSync(dir)) return files;
	const stack = [dir];
	while (stack.length) {
		const current = stack.pop();
		let entries = [];
		try { entries = fsNative.readdirSync(current, { withFileTypes: true }); } catch (error) { continue; }
		for (const entry of entries) {
			if (entry.name.startsWith(".")) continue;
			const fullPath = path.join(current, entry.name);
			if (entry.isDirectory()) stack.push(fullPath);
			else if (/\.(md|mdx)$/i.test(entry.name)) files.push(fullPath);
		}
	}
	return files;
}

function collectReferencedImagePaths(repoPath) {
	const contentRoot = path.join(String(repoPath || "").trim(), "src", "content");
	if (!fsNative.existsSync(contentRoot)) throw new Error("未找到博客内容目录：src/content");
	const references = new Set();
	const addReference = function (value) {
		const normalized = normalizeImagePathForCompare(value);
		if (!normalized) return;
		references.add(normalized);
		const segments = normalized.split("/");
		for (let index = 1; index < segments.length; index += 1) references.add(segments.slice(index).join("/"));
	};
	const urlPattern = /https?:\/\/[^\s)"'<>\]]+/gi;
	for (const file of collectMarkdownFiles(contentRoot)) {
		let text = "";
		try { text = fsNative.readFileSync(file, "utf8"); } catch (error) { continue; }
		let match;
		urlPattern.lastIndex = 0;
		while ((match = urlPattern.exec(text))) addReference(match[0]);
	}
	return references;
}

function makeWebImageFile(url, arrayBuffer) {
	const parsed = new URL(url);
	let name = decodeURIComponent((parsed.pathname.split("/").pop() || "image").replace(/\+/g, " "));
	if (!/\.[a-zA-Z0-9]+$/.test(name)) name += ".png";
	return {
		name: name,
		type: IMAGE_MIME_TYPES[name.split(".").pop().toLowerCase()] || "image/png",
		size: arrayBuffer.byteLength,
		arrayBuffer: async function () { return arrayBuffer; },
	};
}

function collectWebImageUrls(dataTransfer) {
	const urls = [];
	const add = function (value) {
		const raw = String(value || "").trim();
		if (!/^https?:\/\//i.test(raw)) return;
		if (urls.indexOf(raw) === -1) urls.push(raw);
	};
	try {
		const html = dataTransfer && dataTransfer.getData ? dataTransfer.getData("text/html") : "";
		const imageRegex = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
		let match;
		while ((match = imageRegex.exec(html))) add(match[1]);
	} catch (error) {}
	try {
		const text = dataTransfer && dataTransfer.getData ? dataTransfer.getData("text/plain") : "";
		const urlRegex = /https?:\/\/[^\s<>"']+\.(?:png|jpe?g|gif|webp|svg|avif|bmp)(?:\?[^\s<>"']*)?/gi;
		let match;
		while ((match = urlRegex.exec(text))) add(match[0]);
	} catch (error) {}
	return urls;
}

function isImageFile(file) {
	if (!file) return false;
	const type = String(file.type || "").toLowerCase();
	if (type.indexOf("image/") === 0) return true;
	return IMAGE_FILE_EXTENSION_PATTERN.test(String(file.name || ""));
}

function collectImageFiles(dataTransfer) {
	const result = [];
	const seen = new Set();
	const add = function (file) {
		if (!isImageFile(file)) return;
		const key = [String(file.name || ""), Number(file.size || 0), String(file.type || "")].join("|");
		if (seen.has(key)) return;
		seen.add(key);
		result.push(file);
	};
	if (dataTransfer && dataTransfer.files) {
		for (let index = 0; index < dataTransfer.files.length; index += 1) add(dataTransfer.files[index]);
	}
	if (dataTransfer && dataTransfer.items && result.length === 0) {
		for (let index = 0; index < dataTransfer.items.length; index += 1) {
			const item = dataTransfer.items[index];
			if (item && item.kind === "file" && typeof item.getAsFile === "function") add(item.getAsFile());
		}
	}
	return result;
}

function buildImageMarkdown(url, fileName, useAltText) {
	const baseName = String(fileName || "image").replace(/\.[^.]+$/, "");
	const rawAlt = useAltText ? baseName.replace(/-/g, " ").replace(/_/g, " ") : "";
	const alt = rawAlt.replace(/[\r\n]/g, " ").replace(/[\[\]]/g, "").trim();
	return "![" + alt + "](" + String(url || "").trim() + ")";
}

function uploadErrorMessage(error) {
	if (!error) return "未知错误";
	return String(error.message || error);
}

const FIREFLY_SECTIONS = [
	{ key: "posts", folder: "Posts", label: "文章", repoSub: "src/content/posts", settingKey: "folderPosts" },
	{ key: "dynamic", folder: "Dynamic", label: "动态", repoSub: "src/content/dynamic", settingKey: "folderDynamic" },
	{ key: "projects", folder: "Projects", label: "项目", repoSub: "src/content/projects", settingKey: "folderProjects" },
	{ key: "gallery", folder: "Gallery", label: "相册", repoSub: "public/gallery", settingKey: "folderGallery" },
];

function buildSections(settings) {
	const used = new Set();
	return FIREFLY_SECTIONS.map(function (section) {
		const base = sanitizeFolderName(settings && settings[section.settingKey], section.folder);
		let folder = base;
		let suffix = 2;
		while (used.has(folder.toLowerCase())) {
			folder = base + suffix;
			suffix += 1;
		}
		used.add(folder.toLowerCase());
		return Object.assign({}, section, { folder: folder });
	});
}

function normalizeSlashes(value) {
	return String(value || "").replace(/\\/g, "/");
}

function vaultPathKey(value) {
	const normalized = normalizeSlashes(value);
	// Git can retain the index spelling after a case-only rename on Windows.
	return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function trimLogFile(file) {
	try {
		const stat = fsNative.statSync(file);
		if (stat.size <= MAX_LOG_BYTES) return;
		const contents = fsNative.readFileSync(file);
		const notice = "[日志已截断，仅保留最近 " + Math.round(MAX_LOG_BYTES / 1024) + "KB]\n";
		fsNative.writeFileSync(file, notice + contents.slice(contents.length - MAX_LOG_BYTES).toString("utf8"), "utf8");
	} catch (error) {}
}

function rotateLogFile(file) {
	for (let index = MAX_LOG_BACKUPS + 1; index <= 10; index += 1) {
		const extra = file + "." + index;
		try { if (fsNative.existsSync(extra)) fsNative.unlinkSync(extra); } catch (error) {}
	}
	try {
		const oldest = file + "." + MAX_LOG_BACKUPS;
		if (fsNative.existsSync(oldest)) fsNative.unlinkSync(oldest);
	} catch (error) {}
	for (let index = MAX_LOG_BACKUPS - 1; index >= 1; index -= 1) {
		const from = file + "." + index;
		const to = file + "." + (index + 1);
		try { if (fsNative.existsSync(from)) fsNative.renameSync(from, to); } catch (error) {}
	}
	try { fsNative.renameSync(file, file + ".1"); } catch (error) {}
}

function isManagedVaultPath(vaultPath, sections, rootName) {
	const p = vaultPathKey(vaultPath);
	const root = sanitizeFolderName(rootName, DEFAULT_FIREFLY_VAULT_ROOT);
	for (const section of (sections || FIREFLY_SECTIONS)) {
		if (p.startsWith(vaultPathKey(root + "/" + section.folder + "/"))) return true;
	}
	return false;
}

function sectionForVaultPath(vaultPath, sections, rootName) {
	const p = vaultPathKey(vaultPath);
	const root = sanitizeFolderName(rootName, DEFAULT_FIREFLY_VAULT_ROOT);
	for (const section of (sections || FIREFLY_SECTIONS)) {
		if (p === vaultPathKey(root + "/" + section.folder)) return section;
	}
	return null;
}

function colorWithAlpha(color, alpha) {
	const text = String(color || "").trim();
	const match = text.match(/^oklch\(([^)]*)\)$/i);
	if (match) return "oklch(" + match[1] + " / " + alpha + ")";
	return text;
}

async function readFireflyThemePalette(repositoryPath) {
	let hue = 168;
	let lightPrimary = "oklch(0.70 0.14 var(--hue))";
	let darkPrimary = "oklch(0.75 0.14 var(--hue))";
	let readSiteConfig = false;
	let readVariables = false;
	if (repositoryPath) {
		try {
			const siteText = await fs.readFile(path.join(repositoryPath, "src/config/siteConfig.ts"), "utf8");
			const themeBlock = siteText.match(/themeColor\s*:\s*\{[\s\S]*?\}/);
			const hueMatch = (themeBlock ? themeBlock[0] : siteText).match(/hue\s*:\s*(-?\d+(?:\.\d+)?)/);
			if (hueMatch) {
				hue = Number(hueMatch[1]);
				readSiteConfig = true;
			}
		} catch (error) {}
		try {
			const variablesText = await fs.readFile(path.join(repositoryPath, "src/styles/variables.styl"), "utf8");
			const primaryValues = Array.from(variablesText.matchAll(/--primary\s*:\s*([^;\n]+)/g)).map(function (item) { return item[1].trim(); });
			if (primaryValues[0]) {
				lightPrimary = primaryValues[0];
				readVariables = true;
			}
			if (primaryValues[1]) darkPrimary = primaryValues[1];
		} catch (error) {}
	}
	const fillHue = function (value) { return String(value || "").replace(/var\(--hue\)/g, String(hue)).trim(); };
	return {
		hue: hue,
		lightPrimary: fillHue(lightPrimary),
		darkPrimary: fillHue(darkPrimary),
		readSiteConfig: readSiteConfig,
		readVariables: readVariables,
	};
}

async function lstatOrNull(target) {
	try {
		return await fs.lstat(target);
	} catch (error) {
		return null;
	}
}

async function validateFireflyRepository(repositoryPath) {
	if (!repositoryPath) throw new Error("博客仓库路径为空");
	let stat = null;
	try {
		stat = await fs.stat(repositoryPath);
	} catch (error) {
		throw new Error("路径不存在：" + repositoryPath);
	}
	if (!stat.isDirectory()) throw new Error("不是文件夹：" + repositoryPath);
	const missing = [];
	const required = ["package.json", "src/content/posts", "src/content.config.ts"];
	for (const rel of required) {
		if (!(await pathExists(path.join(repositoryPath, rel)))) missing.push(rel);
	}
	if (missing.length > 0) throw new Error("缺少 Firefly 项目标志：" + missing.join("、"));
	return true;
}

async function readJunctionTarget(linkPath) {
	try {
		return path.resolve(await fs.readlink(linkPath));
	} catch (error) {
		return "";
	}
}

async function removeJunction(linkPath) {
	const stat = await lstatOrNull(linkPath);
	if (!stat) return false;
	if (!stat.isSymbolicLink()) throw new Error("不是目录链接，拒绝删除：" + linkPath);
	await fs.unlink(linkPath);
	return true;
}

async function createJunction(linkPath, targetPath, replace = true) {
	await fs.mkdir(path.dirname(linkPath), { recursive: true });
	const stat = await lstatOrNull(linkPath);
	if (stat) {
		if (!stat.isSymbolicLink()) throw new Error("目标已存在且不是目录链接：" + linkPath);
		const current = await readJunctionTarget(linkPath);
		if (current && current.toLowerCase() === path.resolve(targetPath).toLowerCase()) return "exists";
		if (!replace) throw new Error("目标名称已被其他目录链接占用：" + linkPath);
		await removeJunction(linkPath);
	}
	await fs.symlink(path.resolve(targetPath), linkPath, "junction");
	return "created";
}

async function cleanupStaleSectionLinks(root, repositoryPath, sections) {
	const wanted = new Set(sections.map(function (section) { return section.folder.toLowerCase(); }));
	const allowedTargets = new Set(sections.map(function (section) { return path.resolve(path.join(repositoryPath, section.repoSub)).toLowerCase(); }));
	let entries = [];
	try { entries = await fs.readdir(root); } catch (error) { return; }
	for (const name of entries) {
		if (wanted.has(name.toLowerCase())) continue;
		const linkPath = path.join(root, name);
		const stat = await lstatOrNull(linkPath);
		if (!stat || !stat.isSymbolicLink()) continue;
		const target = (await readJunctionTarget(linkPath)).toLowerCase();
		if (!target || !allowedTargets.has(target)) continue;
		try { await removeJunction(linkPath); } catch (error) {}
	}
}

async function ensureDirectoryLinks(repositoryPath, vaultBase, sections, rootName) {
	const list = sections || FIREFLY_SECTIONS;
	const root = path.join(vaultBase, sanitizeFolderName(rootName, DEFAULT_FIREFLY_VAULT_ROOT));
	await cleanupStaleSectionLinks(root, repositoryPath, list);
	const results = [];
	for (const section of list) {
		const linkPath = path.join(root, section.folder);
		const targetPath = path.join(repositoryPath, section.repoSub);
		try {
			if (section.key === "gallery") await fs.mkdir(targetPath, { recursive: true });
			const action = await createJunction(linkPath, targetPath);
			results.push({ section: section.folder, action: action, linkPath: linkPath, targetPath: targetPath });
		} catch (error) {
			results.push({ section: section.folder, action: "error", message: error && error.message ? error.message : String(error) });
		}
	}
	return results;
}

async function removeDirectoryLinks(vaultBase, sections, repositoryPath, rootName) {
	const list = sections || FIREFLY_SECTIONS;
	const displayRoot = sanitizeFolderName(rootName, DEFAULT_FIREFLY_VAULT_ROOT);
	const root = path.join(vaultBase, displayRoot);
	const results = [];
	for (const section of list) {
		const linkPath = path.join(root, section.folder);
		try {
			results.push({ section: section.folder, removed: await removeJunction(linkPath) });
		} catch (error) {
			results.push({ section: section.folder, removed: false, message: error && error.message ? error.message : String(error) });
		}
	}
	if (repositoryPath) await cleanupStaleSectionLinks(root, repositoryPath, list);
	let rootRemoved = false;
	let rootMessage = "";
	const rootStat = await lstatOrNull(root);
	if (rootStat) {
		if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
			rootMessage = displayRoot + " 路径不是普通文件夹，已保留";
		} else {
			try {
				const entries = await fs.readdir(root);
				if (entries.length === 0) {
					await fs.rmdir(root);
					rootRemoved = true;
				} else {
					rootMessage = displayRoot + " 文件夹内还有 " + entries.length + " 项，已保留";
				}
			} catch (error) {
				rootMessage = "无法清理 " + displayRoot + " 文件夹：" + (error && error.message ? error.message : String(error));
			}
		}
	}
	return { sections: results, rootRemoved: rootRemoved, rootMessage: rootMessage };
}

async function inspectDirectoryLinks(repositoryPath, vaultBase, sections, rootName) {
	const list = sections || FIREFLY_SECTIONS;
	const root = path.join(vaultBase, sanitizeFolderName(rootName, DEFAULT_FIREFLY_VAULT_ROOT));
	const missing = [];
	const mismatched = [];
	for (const section of list) {
		const linkPath = path.join(root, section.folder);
		const targetPath = path.join(repositoryPath, section.repoSub);
		const stat = await lstatOrNull(linkPath);
		if (!stat || !stat.isSymbolicLink()) {
			missing.push(section.folder);
			continue;
		}
		const current = await readJunctionTarget(linkPath);
		if (!current || current.toLowerCase() !== path.resolve(targetPath).toLowerCase()) mismatched.push(section.folder);
	}
	return { ready: missing.length === 0 && mismatched.length === 0, missing: missing, mismatched: mismatched };
}

function statusClassForLabel(label) {
	if (label === "未跟踪" || label === "新增") return "firefly-st-added";
	if (label === "删除") return "firefly-st-deleted";
	if (label === "重命名") return "firefly-st-renamed";
	if (label === "冲突") return "firefly-st-conflict";
	if (label === "上传中") return "firefly-st-uploading";
	return "firefly-st-modified";
}

function formatLogDetail(detail) {
	if (detail === undefined || detail === null || detail === "") return "";
	if (typeof detail === "string") return detail;
	try {
		return JSON.stringify(detail);
	} catch (error) {
		return String(detail);
	}
}

function renderDiffLines(el, diff) {
	const lines = diff.replace(/\r\n/g, "\n").split("\n");
	for (const line of lines) {
		const lineEl = el.createDiv({ cls: "firefly-sync-diff-line", text: line || " " });
		if (line.charAt(0) === "+" && line.indexOf("+++") !== 0) lineEl.addClass("is-add");
		if (line.charAt(0) === "-" && line.indexOf("---") !== 0) lineEl.addClass("is-remove");
		if (line.indexOf("@@") === 0 || line.indexOf("diff ") === 0 || line.indexOf("---") === 0 || line.indexOf("+++") === 0) {
			lineEl.addClass("is-header");
		}
	}
}

function statusPathLabel(status) {
	return status.oldPath ? status.oldPath + " → " + status.path : status.path;
}

async function showPathDiff(el, repo, status) {
	el.setText("正在读取差异…");
	try {
		const diff = await getPathDiff(repo, status);
		if (!el.isConnected) return;
		el.empty();
		if (diff) renderDiffLines(el, diff);
		else el.setText("（无差异或二进制文件）");
	} catch (error) {
		if (el.isConnected) el.setText("读取差异失败：" + gitErrorMessage(error));
	}
}

class DiffModal extends Modal {
	constructor(app, status, repo) {
		super(app);
		this.status = status;
		this.repo = repo;
		this.modalEl.addClass("firefly-sync-modal");
	}
	onOpen() {
		this.setTitle(statusPathLabel(this.status));
		const diff = this.contentEl.createDiv({ cls: "firefly-sync-diff" });
		void showPathDiff(diff, this.repo, this.status);
	}
	onClose() {
		this.contentEl.empty();
	}
}

class CommitModal extends Modal {
	constructor(app, repo, statuses, onSubmit) {
		super(app);
		this.statuses = statuses;
		this.onSubmit = onSubmit;
		this.repo = repo;
		this.selected = new Set(statuses.map(function (s) { return s.path; }));
		this.modalEl.addClass("firefly-sync-modal");
	}
	onOpen() {
		this.setTitle("提交并推送博客改动");
		this.build();
	}
	onClose() {
		this.contentEl.empty();
	}
	build() {
		const container = this.contentEl;
		container.empty();
		container.createEl("p", {
			text: "选择要提交的文件（取消勾选可排除）。点击文件右侧查看 diff。不会复制任何文件，直接提交仓库改动。",
			cls: "firefly-sync-setting-note",
		});
		const actions = container.createDiv({ cls: "firefly-sync-selection-actions" });
		this.countEl = actions.createSpan();
		const self = this;
		const selectAll = actions.createEl("button", { text: "全选" });
		selectAll.addEventListener("click", function () {
			for (const s of self.statuses) self.selected.add(s.path);
			self.refreshList();
		});
		const clear = actions.createEl("button", { text: "清空" });
		clear.addEventListener("click", function () {
			self.selected.clear();
			self.refreshList();
		});
		const layout = container.createDiv({ cls: "firefly-sync-diff-layout" });
		this.listEl = layout.createDiv({ cls: "firefly-sync-diff-list" });
		this.diffEl = layout.createDiv({ cls: "firefly-sync-diff" });
		this.refreshList();
		this.diffEl.setText("选择文件以查看差异");
		const buttons = container.createDiv({ cls: "modal-button-container" });
		const cancel = buttons.createEl("button", { text: "取消" });
		cancel.addEventListener("click", function () { self.close(); });
		const go = buttons.createEl("button", { text: "提交并推送", cls: "mod-cta" });
		go.addEventListener("click", function () {
			const paths = Array.from(self.selected).sort();
			if (paths.length === 0) {
				new Notice("至少选择一个文件");
				return;
			}
			self.close();
			void self.onSubmit(self.statuses.filter(status => self.selected.has(status.path)));
		});
	}
	refreshList() {
		if (!this.listEl) return;
		this.listEl.empty();
		const items = this.statuses.slice().sort(function (a, b) { return a.path.localeCompare(b.path); });
		const self = this;
		for (const status of items) {
			const row = this.listEl.createDiv({ cls: "firefly-sync-tree-row" });
			if (this.selected.has(status.path)) row.addClass("is-selected");
			const checkbox = row.createEl("input", { type: "checkbox" });
			checkbox.checked = this.selected.has(status.path);
			checkbox.addEventListener("click", function (event) { event.stopPropagation(); });
			checkbox.addEventListener("change", function () {
				if (checkbox.checked) self.selected.add(status.path);
				else self.selected.delete(status.path);
				self.refreshList();
			});
			row.createSpan({ cls: "firefly-sync-file-name", text: statusPathLabel(status) });
			row.createSpan({ cls: "firefly-sync-file-state", text: status.status });
			row.addEventListener("click", function () { self.renderDiff(status); });
		}
		if (this.countEl) this.countEl.setText("已选 " + this.selected.size + " / " + this.statuses.length);
	}
	renderDiff(status) {
		if (!this.diffEl) return;
		this.diffEl.empty();
		this.diffEl.createDiv({ cls: "firefly-sync-diff-title", text: statusPathLabel(status) + "  ·  " + status.status });
		const body = this.diffEl.createDiv();
		void showPathDiff(body, this.repo, status);
	}
}

class FireflyGitView extends ItemView {
	constructor(leaf, plugin) {
		super(leaf);
		this.plugin = plugin;
	}
	getViewType() {
		return VIEW_TYPE;
	}
	getDisplayText() {
		return "Firefly Git";
	}
	getIcon() {
		return this.plugin.activeRibbonIconId || "git-pull-request";
	}
	async onOpen() {
		this.render();
		return Promise.resolve();
	}
	async onClose() {
		this.contentEl.empty();
		return Promise.resolve();
	}
	render() {
		const container = this.contentEl;
		container.empty();
		container.addClass("firefly-sync-shell");
		const panel = container.createDiv({ cls: "firefly-sync-panel" });
		const toolbar = panel.createDiv({ cls: "firefly-sync-toolbar" });
		const icon = toolbar.createSpan({ cls: "firefly-sync-toolbar-icon" });
		setIcon(icon, this.plugin.activeRibbonIconId || "git-pull-request");
		toolbar.createSpan({ cls: "firefly-sync-title", text: "Firefly Git" });
		const self = this;
		const refresh = toolbar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "刷新" } });
		setIcon(refresh, "refresh-cw");
		refresh.addEventListener("click", function () { void self.plugin.refreshStatus(); });
		const settings = toolbar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "设置" } });
		setIcon(settings, "settings");
		settings.addEventListener("click", function () {
			const s = self.app.setting;
			if (s) {
				s.open();
				s.openTabById(self.plugin.manifest.id);
			}
		});
		const repo = panel.createDiv({ cls: "firefly-sync-repository" });
		repo.setText(this.plugin.settings.blogRepositoryPath || "（未配置博客仓库路径）");
		const actions = panel.createDiv({ cls: "firefly-sync-tabs" });
		const commit = actions.createEl("button", { text: "提交并推送…", cls: "mod-cta" });
		commit.addEventListener("click", function () { void self.plugin.openCommitModal(); });
		const all = actions.createEl("button", { text: "全部提交" });
		all.addEventListener("click", function () { void self.plugin.commitAll(); });
		const heading = panel.createDiv({ cls: "firefly-sync-section-heading" });
		heading.createSpan({ text: "博客仓库改动" });
		heading.createSpan({ cls: "firefly-sync-count", text: String(this.plugin.statuses.length) });
		const tree = panel.createDiv({ cls: "firefly-sync-tree" });
		this.renderStatusTree(tree);
		const status = panel.createDiv({ cls: "firefly-sync-status" });
		status.createDiv({ cls: "firefly-sync-status-line", text: "点击文件查看 diff；不复制任何文件，直接提交仓库改动。" });
	}
	renderStatusTree(parent) {
		if (!this.plugin.settings.blogRepositoryPath) {
			parent.createDiv({ cls: "firefly-sync-tree-empty", text: "请先在设置中填写博客仓库路径" });
			return;
		}
		const repo = this.plugin.statusRepository;
		const statuses = this.plugin.statuses.slice().sort(function (a, b) { return a.path.localeCompare(b.path); });
		if (statuses.length === 0) {
			parent.createDiv({ cls: "firefly-sync-tree-empty", text: "仓库干净，没有未提交改动" });
			return;
		}
		const self = this;
		for (const status of statuses) {
			const row = parent.createDiv({ cls: "firefly-sync-tree-row" });
			row.createSpan({ cls: "firefly-sync-file-icon", text: "▤" });
			row.createSpan({ cls: "firefly-sync-file-name", text: statusPathLabel(status) });
			row.createSpan({ cls: "firefly-sync-file-state", text: status.status });
			row.addEventListener("click", function () { new DiffModal(self.app, status, repo).open(); });
		}
	}
}


class ImageUploadProgressModal extends Modal {
	constructor(app, total, title, busyLabel) {
		super(app);
		this.total = total;
		this.rows = [];
		this.modalTitle = title || "图片上传";
		this.busyLabel = busyLabel || "上传中…";
	}
	onOpen() {
		this.titleEl.setText(this.modalTitle);
		this.modalEl.style.maxWidth = "520px";
		this.summaryEl = this.contentEl.createDiv({ text: "准备处理 " + this.total + " 张图片" });
		this.summaryEl.style.marginBottom = "12px";
		this.summaryEl.style.color = "var(--text-muted)";
		this.listEl = this.contentEl.createDiv();
		for (let index = 0; index < this.total; index += 1) {
			const row = this.listEl.createDiv();
			row.style.padding = "8px 0";
			row.style.borderBottom = "1px solid var(--background-modifier-border)";
			const head = row.createDiv();
			head.style.display = "flex";
			head.style.justifyContent = "space-between";
			head.style.gap = "12px";
			const nameEl = head.createDiv({ text: "图片 " + (index + 1) });
			nameEl.style.fontWeight = "600";
			nameEl.style.overflow = "hidden";
			nameEl.style.textOverflow = "ellipsis";
			nameEl.style.whiteSpace = "nowrap";
			const statusEl = head.createDiv({ text: "等待中" });
			statusEl.style.color = "var(--text-muted)";
			statusEl.style.flex = "0 0 auto";
			const track = row.createDiv();
			track.style.height = "4px";
			track.style.marginTop = "6px";
			track.style.background = "var(--background-modifier-border)";
			track.style.borderRadius = "999px";
			track.style.overflow = "hidden";
			const bar = track.createDiv();
			bar.style.height = "100%";
			bar.style.width = "0%";
			bar.style.background = "var(--interactive-accent)";
			bar.style.transition = "width 180ms ease";
			this.rows.push({ name: nameEl, status: statusEl, bar: bar });
		}
	}
	setName(index, name) {
		if (this.rows[index] && name) this.rows[index].name.setText(String(name));
	}
	update(index, state, message) {
		const row = this.rows[index];
		if (!row) return;
		const labels = { waiting: "等待中", uploading: this.busyLabel, success: "完成", error: "失败" };
		row.status.setText(message || labels[state] || state);
		row.status.style.color = state === "error" ? "var(--text-error)" : state === "success" ? "var(--text-success)" : "var(--text-muted)";
		if (state === "uploading") row.bar.style.width = "55%";
		if (state === "success") row.bar.style.width = "100%";
		if (state === "error") {
			row.bar.style.width = "100%";
			row.bar.style.background = "var(--text-error)";
		}
	}
	finish() {
		if (this.summaryEl) this.close();
	}
	onClose() {
		this.contentEl.empty();
		this.summaryEl = null;
		this.listEl = null;
		this.rows.length = 0;
	}
}

class FireflyGitPlugin extends Plugin {
	constructor(app, manifest) {
		super(app, manifest);
		this.settings = Object.assign({}, DEFAULT_SETTINGS);
		this.statuses = [];
		this.vaultStatusMap = new Map();
		this.fileExplorerObserver = null;
		this.fileExplorerContainer = null;
		this.decoratePending = false;
		this.statusRefreshTimer = null;
		this.themePalette = null;
		this.themeWatchers = [];
		this.themeRefreshTimer = null;
		this.autoPublishTimer = null;
		this.pendingAutoPublishPaths = new Set();
		this.noteAttachments = new Map();
		this.publishQueue = Promise.resolve();
		this.uploadingVaultPaths = new Set();
		this.explorerSortHooks = new Map();
		this.remoteStatusCache = null;
		this.remoteStatusCacheKey = "";
		this.remoteChecks = new Map();
		this.environmentCache = null;
		this.ribbonIconEl = null;
		this.activeRibbonIconId = "git-pull-request";
		this.lastRootFolderName = "";
		this.pendingPreviousRootFolderName = "";
		this.mappingQueue = Promise.resolve();
		this.settingTab = null;
		this.dirtyImageItems = null;
	}
	async onload() {
		await this.loadSettings();
		await this.upgradeGalleryMapping();
		this.registerEditorExtension(imageRanges);
		this.pruneRuntimeLogs();
		this.appendRuntimeLog("INFO", "Firefly Git 插件启动", { version: this.manifest.version, repository: this.settings.blogRepositoryPath });
		await this.reloadThemePalette();
		this.settingTab = new FireflyGitSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		const self = this;
		this.addCommand({
			id: "open-panel",
			name: "打开 Firefly Git 面板",
			callback: function () { void self.activateView(); },
		});
		this.addCommand({
			id: "commit-all",
			name: "提交并推送全部博客改动",
			callback: function () { void self.commitAll(); },
		});
		this.addCommand({
			id: "ensure-links",
			name: "创建/修复 Firefly 目录链接",
			callback: function () { void self.saveAndEnsureLinks(); },
		});
		this.addCommand({
			id: "remove-links",
			name: "移除 Firefly 目录链接",
			callback: function () { void self.removeDirectoryLinksWithNotice(); },
		});
		this.addCommand({
			id: "reload-app",
			name: "重新加载 Obsidian 窗口",
			callback: function () { self.app.commands.executeCommandById("app:reload"); },
		});
		/* 图片清理功能暂时停用
		this.addCommand({
			id: "check-dirty-images",
			name: "检查并清理脏图片",
			callback: function () { void self.manualCheckDirtyImages(); },
		});
		*/
		await this.refreshRibbonIcon();
		this.registerView(VIEW_TYPE, function (leaf) { return new FireflyGitView(leaf, self); });
		this.startFileExplorerDecorator();
		window.setTimeout(function () { void self.refreshStatus(false); }, 1500);
		this.registerEvent(this.app.vault.on("modify", function (file) {
			if (!isManagedVaultPath(file.path, self.getSections(), self.getRootFolderName())) return;
			self.scheduleStatusRefresh();
			if (self.settings.autoPublishOnSave) self.scheduleAutoPublish(file.path);
		}));
		const refreshOnFileChange = function (file) {
			if (isManagedVaultPath(file.path, self.getSections(), self.getRootFolderName())) self.scheduleStatusRefresh();
		};
		this.registerEvent(this.app.vault.on("create", refreshOnFileChange));
		this.registerEvent(this.app.vault.on("delete", refreshOnFileChange));
		this.registerEvent(this.app.vault.on("rename", function (file, oldPath) {
			if (isManagedVaultPath(file.path, self.getSections(), self.getRootFolderName()) || isManagedVaultPath(oldPath, self.getSections(), self.getRootFolderName())) self.scheduleStatusRefresh();
		}));
		this.registerEvent(this.app.workspace.on("editor-paste", function (evt, editor, view) {
			self.handleImagePaste(evt, editor, view);
		}));
		this.registerEvent(this.app.workspace.on("editor-drop", function (evt, editor, view) {
			self.handleImageDrop(evt, editor, view);
		}));
		/* 图片清理功能暂时停用
		window.setTimeout(function () { void self.maybeCheckDirtyImages(); }, 8000);
		this.registerInterval(window.setInterval(function () { void self.maybeCheckDirtyImages(); }, 6 * 60 * 60 * 1000));
		*/
	}
	onunload() {
		this.appendRuntimeLog("INFO", "Firefly Git 插件卸载");
		if (this.statusRefreshTimer) {
			window.clearTimeout(this.statusRefreshTimer);
			this.statusRefreshTimer = null;
		}
		if (this.themeRefreshTimer) {
			window.clearTimeout(this.themeRefreshTimer);
			this.themeRefreshTimer = null;
		}
		if (this.autoPublishTimer) {
			window.clearTimeout(this.autoPublishTimer);
			this.autoPublishTimer = null;
		}
		this.pendingAutoPublishPaths.clear();
		this.stopThemeWatcher();
		if (this.fileExplorerObserver) {
			this.fileExplorerObserver.disconnect();
			this.fileExplorerObserver = null;
		}
	}
	getVaultBasePath() {
		const adapter = this.app.vault.adapter;
		if (!adapter) return "";
		if (adapter.basePath) return adapter.basePath;
		if (typeof adapter.getBasePath === "function") return adapter.getBasePath();
		return "";
	}
getImageSectionFolder(sourcePath) {
        const root = this.getRootFolderName();
        const raw = String(sourcePath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        if (!raw) {
            const postsSection = this.getSections().find(function (section) { return section.key === "posts"; });
            const postsFolder = postsSection ? postsSection.folder : (this.settings.folderPosts || "Posts");
            return root + "/" + postsFolder;
        }
        const sections = this.getSections();
        for (const section of sections) {
            const prefix = root + "/" + section.folder;
            if (vaultPathKey(raw) === vaultPathKey(prefix) || vaultPathKey(raw).startsWith(vaultPathKey(prefix + "/"))) return prefix;
        }
        if (raw.indexOf(root + "/") === 0) {
            const parts = raw.slice(root.length + 1).split("/");
            if (parts.length > 1 && parts[0]) return root + "/" + parts[0];
        }
        const noteDir = raw.split("/").slice(0, -1).join("/");
        return noteDir || root;
    }
    getImageUploadPathContext(sourcePath) {
        const sectionPath = this.getImageSectionFolder(sourcePath);
        const raw = String(sourcePath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        const noteDir = raw ? path.posix.dirname(raw) : "";
        let folder = "";
        if (vaultPathKey(noteDir).startsWith(vaultPathKey(sectionPath + "/"))) {
            folder = noteDir.slice(sectionPath.length + 1);
        }
        const section = sectionForVaultPath(sectionPath, this.getSections(), this.getRootFolderName());
        return {
            repoSection: section ? path.posix.basename(section.repoSub) : "",
            mappedSection: path.posix.basename(sectionPath),
            folder,
        };
    }
    getLocalImageFolder(sourcePath) {
        const configured = String(this.settings.imageLocalFolder || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/");
        return this.getImageSectionFolder(sourcePath) + "/" + (configured || "images");
    }
    normalizeVaultFolderPath(folder) {
        return String(folder || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/");
    }
    async ensureVaultFolder(folderPath) {
        const normalized = this.normalizeVaultFolderPath(folderPath);
        if (!normalized) throw new Error("请先设置本地图片存放位置");
        const parts = normalized.split("/").filter(Boolean);
        let current = "";
        for (const part of parts) {
            current = current ? current + "/" + part : part;
            if (!this.app.vault.getAbstractFileByPath(current)) {
                try {
                    await this.app.vault.createFolder(current);
                } catch (error) {
                    if (!this.app.vault.getAbstractFileByPath(current)) throw error;
                }
            }
        }
        return normalized;
    }
    async getUniqueVaultPath(folderPath, fileName) {
        const safeName = String(fileName || "image").replace(/[\\/:*?"<>|]/g, "-") || "image";
        const extension = path.posix.extname(safeName);
        const baseName = path.posix.basename(safeName, extension);
        let candidate = folderPath + "/" + safeName;
        let attempt = 1;
        while (this.app.vault.getAbstractFileByPath(candidate)) {
            candidate = folderPath + "/" + baseName + "-" + attempt + extension;
            attempt += 1;
        }
        return candidate;
    }
    buildVaultRelativeLink(sourcePath, targetPath) {
        const from = path.posix.dirname(String(sourcePath || "").replace(/\\/g, "/"));
        const relative = path.posix.relative(from, String(targetPath || "").replace(/\\/g, "/"));
        return relative.split("/").map(function (segment) { return encodeURIComponent(segment); }).join("/");
    }
    async saveImageToLocalFolder(file, sourcePath) {
        const folderPath = await this.ensureVaultFolder(this.getLocalImageFolder(sourcePath));
        const targetPath = await this.getUniqueVaultPath(folderPath, file && file.name);
        const arrayBuffer = await file.arrayBuffer();
        await this.app.vault.createBinary(targetPath, arrayBuffer);
        const link = this.buildVaultRelativeLink(sourcePath, targetPath);
        this.appendRuntimeLog("INFO", "图片保存到本地", { file: file && file.name, targetPath: targetPath });
        return { link, targetPath };
    }
    async buildInlineImageUrl(file) {
        const arrayBuffer = await file.arrayBuffer();
        const mime = getImageContentType(file);
        return "data:" + mime + ";base64," + Buffer.from(arrayBuffer).toString("base64");
    }
	getImageTarget() {
		return normalizeImageStore(this.settings.imageStore);
	}
	refreshSettingsPage() {
		if (this.settingTab && typeof this.settingTab.refreshSettingsPage === "function") this.settingTab.refreshSettingsPage();
	}
	buildDirtyImagePreviewItems(items) {
		const target = this.getImageTarget();
		const config = getImageConfig(this.settings, target);
		return (items || []).map(function (item) {
			return { key: item.key, url: buildImageObjectPublicUrl(target, config, item.key), selected: true };
		});
	}
	isImageUploadAllowedPath(vaultPath) {
		if (!vaultPath) return false;
		return isManagedVaultPath(vaultPath, this.getSections(), this.getRootFolderName());
	}
	handleImagePaste(evt, editor, view) {
		this.handleImageTransfer(evt, editor, view, evt && evt.clipboardData, "paste");
	}
	handleImageDrop(evt, editor, view) {
		this.handleImageTransfer(evt, editor, view, evt && evt.dataTransfer, "drop");
	}
handleImageTransfer(evt, editor, view, dataTransfer, sourceKind) {
        if (!evt || !editor) return;
        const target = this.getImageTarget();
        const embedInline = this.settings.imageEmbedInline === true && target === "LOCAL";
        const activeFile = view && view.file ? view.file : this.app.workspace.getActiveFile();
        if (!this.isImageUploadAllowedPath(activeFile && activeFile.path)) return;
        const files = collectImageFiles(dataTransfer);
        const webUrls = this.settings.uploadWebImages ? collectWebImageUrls(dataTransfer) : [];
        if (!files.length && !webUrls.length) return;
        if (!embedInline && target !== "LOCAL") {
            const configError = getImageStoreConfigError(this.settings, target);
            if (configError) {
                new Notice("图片存储未配置：" + configError, 8000);
                return;
            }
        }
        const cm = editor.cm;
        if (!cm || !cm.state.field(imageRanges, false)) {
            return;
        }
        evt.preventDefault();
        if (sourceKind === "drop" && typeof evt.stopPropagation === "function") evt.stopPropagation();
        const dropAt = sourceKind === "drop" ? cm.posAtCoords({ x: evt.clientX, y: evt.clientY }) : null;
        const range = dropAt == null ? cm.state.selection.main : { from: dropAt, to: dropAt };
        const id = Symbol();
        const original = cm.state.sliceDoc(range.from, range.to);
        cm.dispatch({ effects: trackImageRange.of({ id, range }) });
        void this.uploadAndInsertImages(files, webUrls, activeFile.path, (text, attachments) => {
            const ranges = cm.state.field(imageRanges, false);
            const at = ranges && ranges.get(id);
            const sameFile = (view && view.file ? view.file : this.app.workspace.getActiveFile()) === activeFile;
            const valid = at && sameFile && cm.dom.isConnected && cm.state.sliceDoc(at.from, at.to) === original;
            if (valid && text) {
                if (attachments.length && this.settings.autoPublishOnSave) {
                    const noteKey = vaultPathKey(activeFile.path);
                    const existing = this.noteAttachments.get(noteKey) || new Set();
                    attachments.forEach(path => existing.add(path));
                    this.noteAttachments.set(noteKey, existing);
                }
                cm.dispatch({ changes: { from: at.from, to: at.to, insert: text }, effects: trackImageRange.of({ id }) });
            } else {
                if (at) cm.dispatch({ effects: trackImageRange.of({ id }) });
                if (text) new Notice("原插入位置已更改，图片链接未写入。", 8000);
            }
        });
    }
    async uploadAndInsertImages(files, webUrls, sourcePath, insert) {
        const target = this.getImageTarget();
        const embedInline = this.settings.imageEmbedInline === true && target === "LOCAL";
        const mode = embedInline ? "inline" : target === "LOCAL" ? "local" : "upload";
        const total = files.length + webUrls.length;
        const progressTitle = mode === "inline" ? "图片内嵌" : mode === "local" ? "保存图片" : "图片上传";
        const progress = this.settings.showProgressModal ? new ImageUploadProgressModal(this.app, total, progressTitle, mode === "upload" ? "上传中…" : "处理中…") : null;
        if (progress) progress.open();
        const notice = progress ? null : new Notice("正在处理 " + total + " 张图片…", 0);
        const links = [];
        const attachments = [];
        let index = 0;
        try {
            for (const file of files) {
                const current = index++;
                if (progress) progress.setName(current, file && file.name);
                await this.processSingleImage(file, mode, target, progress, current, sourcePath, links, attachments);
            }
            for (const webUrl of webUrls) {
                const current = index++;
                let file;
                try {
                    file = await this.downloadWebImage(webUrl);
                    if (progress) progress.setName(current, file.name);
                } catch (error) {
                    if (progress) progress.update(current, "error", "下载失败");
                    this.appendRuntimeLog("ERROR", "网络图片下载失败", { url: webUrl, error: uploadErrorMessage(error) });
                    new Notice("网络图片下载失败：" + uploadErrorMessage(error), 8000);
                    continue;
                }
                await this.processSingleImage(file, mode, target, progress, current, sourcePath, links, attachments);
            }
        } finally {
            if (progress) progress.finish();
            if (notice && typeof notice.hide === "function") notice.hide();
            insert(links.join("\n"), attachments);
        }
        if (links.length) {
            new Notice((mode === "upload" ? "已上传 " : "已处理 ") + links.length + " 张图片", 5000);
        }
    }
    async processSingleImage(file, mode, target, progress, index, sourcePath, links, attachments) {
        if (progress) progress.update(index, "uploading");
        try {
            const value = mode === "inline"
                ? await this.buildInlineImageUrl(file)
                : mode === "local"
                    ? await this.saveImageToLocalFolder(file, sourcePath)
                    : await this.uploadImageToStore(file, target, sourcePath);
            if (!value) throw new Error("未能获取图片地址");
            if (progress) progress.update(index, "success");
            this.appendRuntimeLog("INFO", "图片处理成功", { file: file && file.name, mode: mode, target: target });
            if (mode === "local") attachments.push(value.targetPath);
            links.push(buildImageMarkdown(mode === "local" ? value.link : value, file && file.name, this.settings.imageUploadAltText !== false));
        } catch (error) {
            if (progress) progress.update(index, "error", uploadErrorMessage(error));
            this.appendRuntimeLog("ERROR", "图片处理失败", { file: file && file.name, mode: mode, target: target, error: uploadErrorMessage(error) });
            new Notice("图片处理失败：" + uploadErrorMessage(error), 8000);
        }
    }
	async uploadSingleImage(file, target, progress, index) {
		if (progress) progress.update(index, "uploading");
		try {
			const url = await this.uploadImageToStore(file, target);
			if (!url) throw new Error("图床未返回图片地址");
			if (progress) progress.update(index, "success");
			this.appendRuntimeLog("INFO", "图片上传成功", { file: file && file.name, target: target, url: url });
			return url;
		} catch (error) {
			if (progress) progress.update(index, "error", uploadErrorMessage(error));
			this.appendRuntimeLog("ERROR", "图片上传失败", { file: file && file.name, target: target, error: uploadErrorMessage(error) });
			new Notice("图片上传失败：" + uploadErrorMessage(error), 8000);
			return "";
		}
	}
	async uploadImageToStore(file, target, sourcePath) {
		const config = getImageConfig(this.settings, target);
		const pathContext = this.getImageUploadPathContext(sourcePath);
		return uploadImage(file, target, config, pathContext);
	}
	async downloadWebImage(url) {
		const response = await requestUrl({ url: url, method: "GET", throw: false });
		if (response.status < 200 || response.status >= 300) {
			throw new Error("下载网络图片失败 (" + response.status + ")");
		}
		return makeWebImageFile(url, response.arrayBuffer);
	}
	async scanDirtyImages() {
		const target = this.getImageTarget();
		if (target === "LOCAL") throw new Error("脏图片检查仅支持远程图床");
		const configError = getImageStoreConfigError(this.settings, target);
		if (configError) throw new Error("图片存储未配置：" + configError);
		const repoPath = trimSetting(this.settings.blogRepositoryPath);
		if (!repoPath) throw new Error("请先设置博客仓库路径");
		if (!fsNative.existsSync(path.join(repoPath, "src", "content"))) throw new Error("未找到博客内容目录：src/content");
		const config = getImageConfig(this.settings, target);
		const referenced = collectReferencedImagePaths(repoPath);
		const keys = await listRemoteImageObjects(target, config);
		const dirty = keys.filter(function (key) { return !referenced.has(normalizeImagePathForCompare(key)); });
		return dirty.map(function (key) { return { key: key }; });
	}
	async manualCheckDirtyImages() {
		if (this.settings.imageCleanupEnabled !== true) {
			new Notice("图片清理未启用，请先在图片管理页开启“启用图片清理”。", 6000);
			return;
		}
		if (this.dirtyImageCheckRunning) {
			new Notice("正在检查中，请稍候…", 4000);
			return;
		}
		this.dirtyImageCheckRunning = true;
		const notice = new Notice("正在检查目标存储中的脏图片…", 0);
		try {
			const items = await this.scanDirtyImages();
			this.dirtyImageItems = this.buildDirtyImagePreviewItems(items);
			this.settings.imageCleanupLastCheck = Date.now();
			await this.saveSettings();
			if (typeof notice.hide === "function") notice.hide();
			if (this.settingTab) this.settingTab.refreshSettingsPage();
			if (items.length) new Notice("检查完成：发现 " + items.length + " 张未被文章引用的图片。", 8000);
			else new Notice("检查完成：未发现未被文章引用的图片。", 6000);
		} catch (error) {
			if (typeof notice.hide === "function") notice.hide();
			this.appendRuntimeLog("ERROR", "脏图片检查失败", { target: this.getImageTarget(), error: uploadErrorMessage(error) });
			new Notice("脏图片检查失败：" + uploadErrorMessage(error), 8000);
		} finally {
			this.dirtyImageCheckRunning = false;
		}
	}
	async maybeCheckDirtyImages() {
		if (this.settings.imageCleanupEnabled !== true) return;
		if (this.dirtyImageCheckRunning) return;
		const intervalDays = Number(this.settings.imageCleanupIntervalDays);
		if (!Number.isFinite(intervalDays) || intervalDays <= 0) return;
		const lastCheck = Number(this.settings.imageCleanupLastCheck) || 0;
		if (lastCheck && Date.now() - lastCheck < intervalDays * 24 * 60 * 60 * 1000) return;
		const target = this.getImageTarget();
		if (target === "LOCAL") return;
		if (getImageStoreConfigError(this.settings, target)) return;
		if (!trimSetting(this.settings.blogRepositoryPath)) return;
		this.dirtyImageCheckRunning = true;
		try {
			const items = await this.scanDirtyImages();
			this.dirtyImageItems = this.buildDirtyImagePreviewItems(items);
			this.settings.imageCleanupLastCheck = Date.now();
			await this.saveSettings();
			if (this.settingTab) this.settingTab.refreshSettingsPage();
			if (items.length) new Notice("图片清理：发现 " + items.length + " 张未被文章引用的图片，请在图片管理页查看并清理。", 10000);
		} catch (error) {
			this.appendRuntimeLog("WARN", "自动脏图片检查失败", { target: target, error: uploadErrorMessage(error) });
		} finally {
			this.dirtyImageCheckRunning = false;
		}
	}
	async deleteDirtyImageObjects(items) {
		if (this.settings.imageCleanupEnabled !== true) {
			new Notice("图片清理未启用，已取消删除操作。", 6000);
			return;
		}
		const target = this.getImageTarget();
		const config = getImageConfig(this.settings, target);
		let success = 0;
		let failed = 0;
		const deletedKeys = new Set();
		for (const item of items || []) {
			try {
				await deleteRemoteImageObject(target, config, item.key);
				success += 1;
				deletedKeys.add(item.key);
				this.appendRuntimeLog("INFO", "已删除脏图片", { key: item.key });
			} catch (error) {
				failed += 1;
				this.appendRuntimeLog("ERROR", "删除脏图片失败", { key: item.key, error: uploadErrorMessage(error) });
			}
		}
		if (deletedKeys.size) {
			this.dirtyImageItems = (this.dirtyImageItems || []).filter(function (item) { return !deletedKeys.has(item.key); });
			if (this.settingTab) this.settingTab.refreshSettingsPage();
		}
		new Notice("脏图片清理完成：成功 " + success + " 项" + (failed ? "，失败 " + failed + " 项（详见运行日志）" : ""), 8000);
	}
	pruneRuntimeLogs() {
		const file = this.getLogFilePath();
		try { fsNative.mkdirSync(path.dirname(file), { recursive: true }); } catch (error) {}
		for (let index = MAX_LOG_BACKUPS + 1; index <= 10; index += 1) {
			const extra = file + "." + index;
			try { if (fsNative.existsSync(extra)) fsNative.unlinkSync(extra); } catch (error) {}
		}
		for (let index = 1; index <= MAX_LOG_BACKUPS; index += 1) {
			const backup = file + "." + index;
			try { if (fsNative.existsSync(backup) && fsNative.statSync(backup).size > MAX_LOG_BYTES) fsNative.unlinkSync(backup); } catch (error) {}
		}
		trimLogFile(file);
	}
	getLogFilePath() {
		return path.join(this.getPluginDir(), "firefly-git.log");
	}
	appendRuntimeLog(level, message, detail) {
		const line = "[" + new Date().toISOString() + "] [" + String(level || "INFO").toUpperCase() + "] " + String(message || "") + (formatLogDetail(detail) ? " | " + formatLogDetail(detail) : "");
		const lineBytes = Buffer.byteLength(line + "\n", "utf8");
		try {
			const file = this.getLogFilePath();
			fsNative.mkdirSync(path.dirname(file), { recursive: true });
			try {
				const stat = fsNative.statSync(file);
				if (stat.size + lineBytes > MAX_LOG_BYTES) rotateLogFile(file);
			} catch (error) {}
			fsNative.appendFileSync(file, line + "\n", "utf8");
		} catch (error) {
			console.debug("Firefly Git 日志写入失败", error);
		}
	}
	async openLogFile() {
		const file = this.getLogFilePath();
		this.appendRuntimeLog("INFO", "打开运行日志", { file: file });
		try {
			if (!fsNative.existsSync(file)) fsNative.writeFileSync(file, "", "utf8");
		} catch (error) {
			new Notice("无法创建日志文件：" + file);
			return;
		}
		try {
			const win = window;
			const electron = win && win.require ? win.require("electron") : require("electron");
			if (electron && electron.shell && typeof electron.shell.openPath === "function") {
				const openError = await electron.shell.openPath(file);
				if (!openError) return;
			}
		} catch (error) {}
		try {
			await execFileAsync("cmd", ["/c", "start", "", file], { windowsHide: true });
		} catch (error) {
			new Notice("无法打开日志，文件位置：" + file, 10000);
		}
	}
	getSections() {
		return buildSections(this.settings);
	}
	getRootFolderName() {
		return sanitizeFolderName(this.settings.folderRoot, DEFAULT_FIREFLY_VAULT_ROOT);
	}
	getMappingConfigKey() {
		const folders = this.getSections().map(function (section) { return section.folder; });
		return [this.getRootFolderName()].concat(folders).join("|");
	}
	getRemoteConfigKey() {
		return [
			this.settings.blogRepositoryPath.trim(),
			String(this.settings.remote || "origin").trim() || "origin",
			String(this.settings.branch || "").trim(),
			String(this.settings.proxyUrl || "").trim(),
		].join("|");
	}
	getEnvironmentCacheKey() {
		return ["v2", this.manifest.version, this.getRemoteConfigKey(), this.getRootFolderName(), this.getSections().map(function (section) { return section.folder; }).join(",")].join("|");
	}
	getPluginDir() {
		let pluginDir = this.manifest && this.manifest.dir ? this.manifest.dir : "";
		if (!pluginDir) {
			const configDir = this.app && this.app.vault ? (this.app.vault.configDir || ".obsidian") : ".obsidian";
			pluginDir = path.join(this.getVaultBasePath(), configDir, "plugins", this.manifest.id);
		} else if (!path.isAbsolute(pluginDir)) {
			pluginDir = path.join(this.getVaultBasePath(), pluginDir);
		}
		return pluginDir;
	}
	getEnvironmentCachePath() {
		return path.join(this.getPluginDir(), "firefly-git-env-cache.json");
	}
	readEnvironmentCache() {
		try {
			const parsed = JSON.parse(fsNative.readFileSync(this.getEnvironmentCachePath(), "utf8"));
			return parsed && parsed.key && parsed.status ? parsed : null;
		} catch (error) {
			return null;
		}
	}
	async persistEnvironmentCache() {
		try {
			fsNative.mkdirSync(path.dirname(this.getEnvironmentCachePath()), { recursive: true });
			fsNative.writeFileSync(this.getEnvironmentCachePath(), JSON.stringify(this.environmentCache), "utf8");
		} catch (error) {
			this.appendRuntimeLog("ERROR", "保存状态缓存失败", { error: error && error.message ? error.message : String(error) });
		}
	}
	clearEnvironmentCache() {
		this.environmentCache = null;
		try {
			const cachePath = this.getEnvironmentCachePath();
			if (fsNative.existsSync(cachePath)) fsNative.unlinkSync(cachePath);
		} catch (error) {}
	}
	async resolveRibbonIconId() {
		const iconPath = path.join(this.getPluginDir(), CUSTOM_ICON_FILENAME);
		try {
			const svg = await fs.readFile(iconPath, "utf8");
			const match = svg.match(/<svg\b[^>]*>([\s\S]*?)<\/svg>/i);
			if (!match) throw new Error("invalid svg");
			const iconMarkup = `<g transform="scale(4.1666666667)">${match[1]}</g>`;
			addIcon("firefly-git-custom-icon", iconMarkup);
			return "firefly-git-custom-icon";
		} catch (error) {
			this.appendRuntimeLog("ERROR", "读取插件图标失败", { icon: iconPath, error: error && error.message ? error.message : String(error) });
			return "git-pull-request";
		}
	}
	async refreshRibbonIcon() {
		this.activeRibbonIconId = await this.resolveRibbonIconId();
		if (!this.ribbonIconEl) {
			const self = this;
			this.ribbonIconEl = this.addRibbonIcon(this.activeRibbonIconId, "Firefly Git", function () { void self.activateView(); });
		} else {
			setIcon(this.ribbonIconEl, this.activeRibbonIconId);
		}
		try { await this.refreshView(); } catch (error) {}
	}
	async getRemoteStatus(repositoryPath, refresh, config) {
		const { key, remote, branch, proxy } = config;
		if (!refresh && this.remoteStatusCache && this.remoteStatusCacheKey === key) return this.remoteStatusCache;
		if (this.remoteChecks.has(key)) return this.remoteChecks.get(key);
		const check = detectRemotePush(repositoryPath, remote, branch, proxy);
		this.remoteChecks.set(key, check);
		try {
			const result = await check;
			if (this.getRemoteConfigKey() === key) {
				this.remoteStatusCache = result;
				this.remoteStatusCacheKey = key;
			}
			return result;
		} finally {
			this.remoteChecks.delete(key);
		}
	}
	async getEnvironmentStatus(options) {
		const refreshRemote = Boolean(options && options.refreshRemote);
		const cacheKey = this.getEnvironmentCacheKey();
		if (!refreshRemote && this.environmentCache && this.environmentCache.key === cacheKey && this.environmentCache.status) {
			return this.environmentCache.status;
		}
		const repositoryPath = this.settings.blogRepositoryPath.trim();
		const sections = this.getSections();
		const rootName = this.getRootFolderName();
		const config = { key: this.getRemoteConfigKey(), remote: this.settings.remote, branch: this.settings.branch, proxy: this.settings.proxyUrl };
		const git = await detectGitCli();
		const project = { ok: false, message: "请先填写博客仓库路径" };
		if (repositoryPath) {
			try {
				await validateFireflyRepository(repositoryPath);
				project.ok = true;
				project.message = "有效";
			} catch (error) {
				project.message = error && error.message ? error.message : String(error);
			}
		}
		let links = { ready: false, missing: [], mismatched: [] };
		let remote = { ok: false, checked: false, remote: String(config.remote || "origin"), url: "", branch: "", message: "未检测" };
		const vaultBase = this.getVaultBasePath();
		if (project.ok) {
			const pending = [this.getRemoteStatus(repositoryPath, refreshRemote, config)];
			if (vaultBase) pending.push(inspectDirectoryLinks(repositoryPath, vaultBase, sections, rootName));
			const statuses = await Promise.all(pending);
			remote = statuses[0];
			if (vaultBase) links = statuses[1];
		} else if (this.getEnvironmentCacheKey() === cacheKey) {
			this.remoteStatusCache = null;
			this.remoteStatusCacheKey = "";
		}
		const result = { git: git, project: project, links: links, remote: remote };
		if (this.getEnvironmentCacheKey() !== cacheKey) return result;
		this.environmentCache = { key: cacheKey, savedAt: Date.now(), status: result };
		void this.persistEnvironmentCache();
		return result;
	}
	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
		let migratedImagePath = false;
		["r2Setting", "awsS3Setting", "ossSetting", "cosSetting"].forEach((key) => {
			this.settings[key] = Object.assign({}, DEFAULT_SETTINGS[key], this.settings[key] || {});
			const template = trimSetting(this.settings[key].path);
			if (!template) this.settings[key].path = DEFAULT_IMAGE_OBJECT_PATH;
			else if (template.includes("{section}")) {
				this.settings[key].path = template === "{section}/assets/images/{folder}/{filename}"
					? DEFAULT_IMAGE_OBJECT_PATH
					: template.replaceAll("{section}", "{mapped-section}");
				migratedImagePath = true;
			}
		});
		if (migratedImagePath) {
			try { await this.saveData(this.settings); }
			catch (error) { this.appendRuntimeLog("WARN", "保存图床路径模板迁移失败", gitErrorMessage(error)); }
		}
		this.environmentCache = this.readEnvironmentCache();
		this.lastRootFolderName = this.getRootFolderName();
		if (!this.settings.mappingSignature) {
			const vaultBase = this.getVaultBasePath();
			const repository = this.settings.blogRepositoryPath.trim();
			const root = this.getRootFolderName();
			const legacySections = this.getSections().filter(section => section.key !== "gallery");
			if (vaultBase && repository && (await inspectDirectoryLinks(repository, vaultBase, legacySections, root)).ready) {
				this.settings.mappingSignature = [root, ...legacySections.map(section => section.folder)].join("|");
			}
		}
	}
	async upgradeGalleryMapping() {
		const root = this.getRootFolderName();
		const sections = this.getSections();
		const legacySections = sections.filter(section => section.key !== "gallery");
		const legacySignature = [root, ...legacySections.map(section => section.folder)].join("|");
		if (this.settings.mappingSignature !== legacySignature) return;
		const vault = this.getVaultBasePath();
		const repo = this.settings.blogRepositoryPath.trim();
		const rootPath = vault && path.join(vault, root);
		const gallery = sections.find(section => section.key === "gallery");
		if (!rootPath || !repo) return;
		const rootStat = await lstatOrNull(rootPath);
		if (!rootStat?.isDirectory() || rootStat.isSymbolicLink()) return;
		if (!(await inspectDirectoryLinks(repo, vault, legacySections, root)).ready) return;
		const target = path.join(repo, gallery.repoSub);
		if (!(await lstatOrNull(target))?.isDirectory()) return;
		try {
			await createJunction(path.join(rootPath, gallery.folder), target, false);
			this.settings.mappingSignature = this.getMappingConfigKey();
			try { await this.saveData(this.settings); }
			catch (error) {
				this.settings.mappingSignature = legacySignature;
				throw error;
			}
			this.clearEnvironmentCache();
			await this.refreshMappingIndex([], [root + "/" + gallery.folder]);
		} catch (error) {
			this.appendRuntimeLog("WARN", "自动添加相册映射失败", gitErrorMessage(error));
		}
	}
	async reloadThemePalette() {
		const repositoryPath = this.settings.blogRepositoryPath.trim();
		this.themePalette = await readFireflyThemePalette(repositoryPath);
		this.applyThemePalette();
		this.startThemeWatcher();
		return this.themePalette;
	}
	applyThemePalette() {
		const palette = this.themePalette || {};
		const light = palette.lightPrimary || "oklch(0.70 0.14 168)";
		const dark = palette.darkPrimary || "oklch(0.75 0.14 168)";
		const bodyStyle = document.body.style;
		bodyStyle.setProperty("--firefly-primary-light", light);
		bodyStyle.setProperty("--firefly-primary-dark", dark);
		bodyStyle.setProperty("--firefly-root-bg-light", colorWithAlpha(light, 0.10));
		bodyStyle.setProperty("--firefly-root-border-light", colorWithAlpha(light, 0.36));
		bodyStyle.setProperty("--firefly-root-bg-dark", colorWithAlpha(dark, 0.14));
		bodyStyle.setProperty("--firefly-root-border-dark", colorWithAlpha(dark, 0.42));
		bodyStyle.setProperty("--firefly-root-tag-bg-light", colorWithAlpha(light, 0.15));
		bodyStyle.setProperty("--firefly-root-tag-border-light", colorWithAlpha(light, 0.44));
		bodyStyle.setProperty("--firefly-root-tag-bg-dark", colorWithAlpha(dark, 0.18));
		bodyStyle.setProperty("--firefly-root-tag-border-dark", colorWithAlpha(dark, 0.48));
	}
	startThemeWatcher() {
		this.stopThemeWatcher();
		const repositoryPath = this.settings.blogRepositoryPath.trim();
		if (!repositoryPath) return;
		const self = this;
		const files = [
			path.join(repositoryPath, "src/config/siteConfig.ts"),
			path.join(repositoryPath, "src/styles/variables.styl"),
		];
		for (const file of files) {
			try {
				const watcher = fsNative.watch(file, { persistent: false }, function () {
					self.scheduleThemeRefresh(200);
				});
				watcher.on("error", function () {});
				this.themeWatchers.push(watcher);
			} catch (error) {}
		}
	}
	stopThemeWatcher() {
		for (const watcher of this.themeWatchers) {
			try { watcher.close(); } catch (error) {}
		}
		this.themeWatchers = [];
	}
	scheduleThemeRefresh(delay) {
		if (this.themeRefreshTimer) window.clearTimeout(this.themeRefreshTimer);
		const self = this;
		const wait = typeof delay === "number" ? delay : 400;
		this.themeRefreshTimer = window.setTimeout(function () {
			self.themeRefreshTimer = null;
			void self.reloadThemePalette().then(function () { self.decorateFileExplorer(); });
		}, wait);
	}
	async saveSettings() {
		const nextRootName = this.getRootFolderName();
		if (this.lastRootFolderName && this.lastRootFolderName !== nextRootName && !this.pendingPreviousRootFolderName) {
			this.pendingPreviousRootFolderName = this.lastRootFolderName;
		}
		this.lastRootFolderName = nextRootName;
		const nextKey = this.getRemoteConfigKey();
		if (this.remoteStatusCache && this.remoteStatusCacheKey !== nextKey) {
			this.remoteStatusCache = null;
			this.remoteStatusCacheKey = "";
		}
		const nextEnvironmentKey = this.getEnvironmentCacheKey();
		if (this.environmentCache && this.environmentCache.key !== nextEnvironmentKey) this.clearEnvironmentCache();
		await this.saveData(this.settings);
		await this.refreshView();
		this.scheduleThemeRefresh();
	}
	queueMappingChange(action) {
		const result = this.mappingQueue.then(action);
		this.mappingQueue = result.catch(() => {});
		return result;
	}
	saveMappingName(key, value) {
		return this.queueMappingChange(() => this.applyMappingName(key, value));
	}
	async applyMappingName(key, value) {
		const previousValue = this.settings[key];
		if (previousValue === value) return true;
		const signature = this.settings.mappingSignature;
		const next = { ...this.settings, [key]: value };
		const nextRoot = sanitizeFolderName(next.folderRoot, DEFAULT_FIREFLY_VAULT_ROOT);
		const nextSections = buildSections(next);
		const nextSignature = [nextRoot, ...nextSections.map(section => section.folder)].join("|");
		if (!signature || signature === nextSignature) {
			this.settings[key] = value;
			await this.saveSettings();
			if (!signature) this.pendingPreviousRootFolderName = "";
			return true;
		}

		const repo = this.settings.blogRepositoryPath.trim();
		const vault = this.getVaultBasePath();
		const [oldRoot, ...oldNames] = signature.split("|");
		const created = [];
		let newRoot;
		let rootExisted = true;
		const fold = value => process.platform === "win32" ? value.toLowerCase() : value;
		try {
			if (!vault || !oldRoot || (oldNames.length !== nextSections.length && oldNames.length !== nextSections.length - 1)) throw new Error("无法确认现有映射的位置");
			if ([oldRoot, ...oldNames].some(name => !name || sanitizeFolderName(name, "") !== name)) throw new Error("已有映射名称无效");
			if (process.platform === "win32" && [nextRoot, ...nextSections.map(section => section.folder)].some(name => /\.$/.test(name) || /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name))) {
				throw new Error("映射名称不能以句点结尾，也不能使用 Windows 保留名称");
			}
			await validateFireflyRepository(repo);
			newRoot = path.join(vault, nextRoot);
			const rootStat = await lstatOrNull(newRoot);
			rootExisted = Boolean(rootStat);
			if (rootStat && (!rootStat.isDirectory() || rootStat.isSymbolicLink())) throw new Error("工作目录名称已被占用：" + nextRoot);
			const oldPath = path.join(vault, oldRoot);
			if (nextRoot !== oldRoot && fold(nextRoot) === fold(oldRoot)) throw new Error("仅修改大小写时，请先改为临时名称，再改为目标名称");
			// Keep the existing links in place until the replacement set is ready and saved.
			for (const [index, section] of nextSections.entries()) {
				const destination = path.join(newRoot, section.folder);
				const source = path.join(oldPath, oldNames[index] || section.folder);
				if (destination !== source && fold(destination) === fold(source)) throw new Error("仅修改大小写时，请先改为临时名称，再改为目标名称");
				const target = path.join(repo, section.repoSub);
				if (section.key === "gallery") await fs.mkdir(target, { recursive: true });
				const action = await createJunction(destination, target, false);
				if (action === "created") created.push(destination);
			}
			this.settings[key] = value;
			this.settings.mappingSignature = nextSignature;
			await this.saveSettings();
		} catch (error) {
			this.settings[key] = previousValue;
			this.settings.mappingSignature = signature;
			this.lastRootFolderName = this.getRootFolderName();
			this.pendingPreviousRootFolderName = "";
			for (const destination of created) {
				try { await removeJunction(destination); }
				catch (cleanupError) { this.appendRuntimeLog("WARN", "回滚新映射失败", gitErrorMessage(cleanupError)); }
			}
			if (newRoot && !rootExisted) {
				try { await fs.rmdir(newRoot); } catch (cleanupError) {}
			}
			new Notice("映射名称修改失败：" + gitErrorMessage(error), 10000);
			return false;
		}

		const previousRoot = path.join(vault, oldRoot);
		const rootStat = await lstatOrNull(previousRoot);
		const removedPaths = [];
		if (rootStat?.isDirectory() && !rootStat.isSymbolicLink()) {
			const retained = new Set(nextSections.map(section => fold(path.join(newRoot, section.folder))));
			for (const [index, section] of nextSections.entries()) {
				if (!oldNames[index]) continue;
				const source = path.join(previousRoot, oldNames[index]);
				if (retained.has(fold(source))) continue;
				const target = await readJunctionTarget(source);
				if (!target || fold(target) !== fold(path.resolve(repo, section.repoSub))) continue;
				try {
					if (await removeJunction(source)) removedPaths.push(oldRoot + "/" + oldNames[index]);
				}
				catch (error) { new Notice("新映射已生效，旧链接清理失败：" + gitErrorMessage(error), 8000); }
			}
			if (fold(previousRoot) !== fold(newRoot)) {
				try {
					await fs.rmdir(previousRoot);
					removedPaths.push(oldRoot);
				} catch (error) {}
			}
		}
		try {
			await this.refreshMappingIndex(removedPaths, nextSections.map(section => nextRoot + "/" + section.folder));
		} catch (error) {
			this.appendRuntimeLog("WARN", "刷新映射文件树失败", gitErrorMessage(error));
			new Notice("目录链接已更新。请重新打开 Obsidian 刷新文件树。", 10000);
			return true;
		} finally {
			this.pendingPreviousRootFolderName = "";
			this.clearEnvironmentCache();
			this.updateVaultStatusMap();
			this.decorateFileExplorer();
		}
		new Notice("目录映射已更新：" + value);
		return true;
	}
	async refreshMappingIndex(removedPaths, mappedPaths) {
		const adapter = this.app?.vault.adapter;
		if (!adapter) return;
		if (typeof adapter.queue !== "function" || typeof adapter.reconcileInternalFile !== "function") {
			throw new Error("当前 Obsidian 版本无法主动刷新目录链接");
		}
		// Obsidian ignores a new junction while another watched path points at the same target.
		await adapter.queue(async () => {
			for (const vaultPath of removedPaths) await adapter.reconcileInternalFile(vaultPath);
			for (const vaultPath of mappedPaths) await adapter.reconcileInternalFile(vaultPath);
		});
	}
	saveAndEnsureLinks() {
		return this.queueMappingChange(() => this.ensureLinksWithNotice());
	}
	async ensureLinksWithNotice() {
		const repositoryPath = this.settings.blogRepositoryPath.trim();
		this.appendRuntimeLog("INFO", "开始创建/修复目录链接", { repository: repositoryPath });
		if (!repositoryPath) {
			this.appendRuntimeLog("ERROR", "创建目录链接失败：仓库路径为空");
			new Notice("请先填写博客仓库路径");
			return false;
		}
		try {
			await validateFireflyRepository(repositoryPath);
		} catch (error) {
			this.appendRuntimeLog("ERROR", "创建目录链接失败：仓库路径无效", { repository: repositoryPath, error: error && error.message ? error.message : String(error) });
			new Notice("仓库路径不是有效的 Firefly 项目：" + (error && error.message ? error.message : String(error)), 10000);
			return false;
		}
		const vaultBase = this.getVaultBasePath();
		if (!vaultBase) {
			new Notice("无法获取 vault 路径（仅支持桌面端）");
			return false;
		}
		await this.saveSettings();
		const sections = this.getSections();
		const rootName = this.getRootFolderName();
		const results = await ensureDirectoryLinks(repositoryPath, vaultBase, sections, rootName);
		const created = results.filter(function (item) { return item.action === "created"; }).length;
		const exists = results.filter(function (item) { return item.action === "exists"; }).length;
		const failed = results.filter(function (item) { return item.action === "error"; });
		if (failed.length > 0) {
			this.appendRuntimeLog("ERROR", "目录链接部分失败", { created: created, exists: exists, failed: failed });
			new Notice("目录链接部分失败：" + failed.map(function (item) { return item.section + "：" + item.message; }).join("；"), 15000);
		} else {
			this.appendRuntimeLog("INFO", "目录链接已就绪", { created: created, exists: exists });
			new Notice("目录链接已就绪（新建 " + created + "，已存在 " + exists + "）。若左侧文件树未显示，请按 Ctrl+R 重新加载窗口。", 12000);
		}
		if (failed.length === 0) {
			this.settings.mappingSignature = this.getMappingConfigKey();
			await this.saveData(this.settings);
		}
		const previousRoot = this.pendingPreviousRootFolderName;
		if (previousRoot && previousRoot !== rootName) {
			try {
				const migration = await removeDirectoryLinks(vaultBase, sections, repositoryPath, previousRoot);
				this.appendRuntimeLog("INFO", "已清理旧根目录", { root: previousRoot, removed: migration.sections.filter(function (item) { return item.removed; }).length, rootRemoved: migration.rootRemoved });
			} catch (error) {
				this.appendRuntimeLog("ERROR", "清理旧根目录失败", { root: previousRoot, error: error && error.message ? error.message : String(error) });
			}
		}
		this.pendingPreviousRootFolderName = "";
		this.clearEnvironmentCache();
		this.updateVaultStatusMap(repositoryPath);
		this.decorateFileExplorer();
		return failed.length === 0;
	}
	removeDirectoryLinksWithNotice() {
		return this.queueMappingChange(() => this.removeConfiguredDirectoryLinks());
	}
	async removeConfiguredDirectoryLinks() {
		const vaultBase = this.getVaultBasePath();
		this.appendRuntimeLog("INFO", "开始移除目录链接");
		if (!vaultBase) {
			this.appendRuntimeLog("ERROR", "移除目录链接失败：无法获取 vault 路径");
			new Notice("无法获取 vault 路径（仅支持桌面端）");
			return;
		}
		const sections = this.getSections();
		const repositoryPath = this.settings.blogRepositoryPath.trim();
		const rootName = this.getRootFolderName();
		const removal = await removeDirectoryLinks(vaultBase, sections, repositoryPath, rootName);
		const results = removal.sections;
		const removed = results.filter(function (item) { return item.removed; }).length;
		const failed = results.filter(function (item) { return item.message; });
		const rootDetail = removal.rootRemoved ? "，并清理了 " + rootName + " 文件夹" : (removal.rootMessage ? "；" + removal.rootMessage : "");
		if (failed.length > 0) {
			this.appendRuntimeLog("ERROR", "移除目录链接部分失败", { removed: removed, failed: failed, rootRemoved: removal.rootRemoved, rootMessage: removal.rootMessage });
			new Notice("移除链接部分失败：" + failed.map(function (item) { return item.section + "：" + item.message; }).join("；") + rootDetail, 12000);
		} else {
			this.appendRuntimeLog("INFO", "目录链接已移除", { removed: removed, rootRemoved: removal.rootRemoved, rootMessage: removal.rootMessage });
			new Notice("已移除 " + removed + " 个目录链接" + rootDetail + "。请按 Ctrl+R 重新加载窗口。", 9000);
		}
		if (failed.length === 0) {
			this.settings.mappingSignature = "";
			await this.saveData(this.settings);
		}
		this.vaultStatusMap = new Map();
		this.clearEnvironmentCache();
		this.decorateFileExplorer();
	}
	async activateView() {
		let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
		if (!leaf) {
			leaf = this.app.workspace.getRightLeaf(false);
			if (!leaf) {
				new Notice("无法打开右侧面板");
				return;
			}
			await leaf.setViewState({ type: VIEW_TYPE, active: true });
		}
		await this.app.workspace.revealLeaf(leaf);
		await this.refreshStatus();
	}
	async refreshView() {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE);
		const view = leaves[0] && leaves[0].view;
		if (view instanceof FireflyGitView) view.render();
	}
	async getRepoRoot() {
		const configured = this.settings.blogRepositoryPath.trim();
		if (!configured) throw new Error("请先在设置里填写博客仓库路径");
		await assertGitRepository(configured);
		return (await runGit(configured, ["rev-parse", "--show-toplevel"])).trim();
	}
	async refreshStatus(showError) {
		if (!this.settings.blogRepositoryPath.trim()) {
			this.statuses = [];
			this.vaultStatusMap = new Map();
			await this.refreshView();
			this.decorateFileExplorer();
			return;
		}
		try {
			const repo = await this.getRepoRoot();
			this.statuses = await getGitStatuses(repo);
			this.statusRepository = repo;
			this.updateVaultStatusMap(repo);
			await this.refreshView();
			this.decorateFileExplorer();
		} catch (error) {
			this.appendRuntimeLog("ERROR", "读取 Git 状态失败", { repository: this.settings.blogRepositoryPath, error: gitErrorMessage(error) });
			if (showError !== false) new Notice("读取 Git 状态失败：" + gitErrorMessage(error));
		}
	}
	scheduleStatusRefresh() {
		if (this.statusRefreshTimer) window.clearTimeout(this.statusRefreshTimer);
		const self = this;
		this.statusRefreshTimer = window.setTimeout(function () {
			self.statusRefreshTimer = null;
			void self.refreshStatus(false);
		}, 1200);
	}
	scheduleAutoPublish(vaultPath) {
		if (!this.settings.autoPublishOnSave || !vaultPath) return;
		this.pendingAutoPublishPaths.add(vaultPathKey(vaultPath));
		if (this.autoPublishTimer) window.clearTimeout(this.autoPublishTimer);
		const self = this;
		this.autoPublishTimer = window.setTimeout(function () {
			self.autoPublishTimer = null;
			void self.flushAutoPublish();
		}, 2200);
	}
	async flushAutoPublish() {
		const pending = Array.from(this.pendingAutoPublishPaths);
		this.pendingAutoPublishPaths.clear();
		if (!this.settings.autoPublishOnSave || pending.length === 0) return;
		try {
			const wanted = new Set(pending);
			const batches = pending.map(note => [note, [...(this.noteAttachments.get(note) || [])]]);
			for (const [, attachments] of batches) for (const path of attachments) wanted.add(vaultPathKey(path));
			const repo = await this.getRepoRoot();
			const statuses = (await getGitStatuses(repo)).filter(status => wanted.has(vaultPathKey(this.getVaultRelativeForStatus(status.path))));
			if (!statuses.length || !await this.commitPaths(statuses, repo)) return;
			for (const [note, attachments] of batches) {
				const remaining = this.noteAttachments.get(note);
				if (!remaining) continue;
				attachments.forEach(path => remaining.delete(path));
				if (!remaining.size) this.noteAttachments.delete(note);
			}
		} catch (error) {
			this.appendRuntimeLog("ERROR", "自动发布失败", { files: pending, error: gitErrorMessage(error) });
			new Notice("自动发布失败：" + gitErrorMessage(error), 10000);
		}
	}
	getVaultRelativeForStatus(statusPath) {
		const normalized = normalizeSlashes(statusPath);
		const sections = this.getSections();
		for (const section of sections) {
			const prefix = normalizeSlashes(section.repoSub) + "/";
			if (vaultPathKey(normalized).startsWith(vaultPathKey(prefix))) {
				return normalizeSlashes(this.getRootFolderName() + "/" + section.folder + "/" + normalized.slice(prefix.length));
			}
		}
		return "";
	}
	updateVaultStatusMap() {
		const map = new Map();
		const sections = this.getSections();
		try {
			const files = this.app.vault.getMarkdownFiles();
			const rootName = this.getRootFolderName();
			for (const file of files) {
				if (isManagedVaultPath(file.path, sections, rootName)) {
					map.set(vaultPathKey(file.path), { label: "正常", cls: "firefly-st-clean" });
				}
			}
		} catch (error) {
			console.debug("无法枚举 vault 文件", error);
		}
		for (const status of this.statuses) {
			const vaultPath = this.getVaultRelativeForStatus(status.path);
			if (vaultPath) {
				map.set(vaultPathKey(vaultPath), { label: status.status, cls: statusClassForLabel(status.status) });
			}
		}
		this.vaultStatusMap = map;
	}
	decorateFileExplorer() {
		this.syncExplorerSort();
		const container = document.querySelector('.workspace-leaf-content[data-type="file-explorer"] .nav-files-container');
		if (!container) return;
		const map = this.vaultStatusMap || new Map();
		const sections = this.getSections();
		const rootName = this.getRootFolderName();
		const pinEnabled = this.settings.pinFolderToTop !== false;
		const statusClasses = ["firefly-st-clean", "firefly-st-added", "firefly-st-modified", "firefly-st-deleted", "firefly-st-renamed", "firefly-st-conflict", "firefly-st-uploading"];
		const uploading = this.uploadingVaultPaths || new Set();
		container.querySelectorAll(".nav-file-title").forEach(function (el) {
			const vaultPath = vaultPathKey(el.getAttribute("data-path"));
			const info = uploading.has(vaultPath) ? { cls: "firefly-st-uploading", label: "上传中" } : map.get(vaultPath);
			el.classList.toggle("firefly-file-managed", Boolean(info));
			for (const cls of statusClasses) el.classList.toggle(cls, cls === info?.cls);
			if (info && el.getAttribute("data-firefly-state") !== info.label) {
				el.setAttribute("data-firefly-state", info.label);
			} else if (!info && el.hasAttribute("data-firefly-state")) {
				el.removeAttribute("data-firefly-state");
			}
		});
		container.querySelectorAll(".nav-folder-title").forEach(function (el) {
			const vaultPath = normalizeSlashes(el.getAttribute("data-path") || "");
			const rootFolderEl = el.parentElement && el.parentElement.classList.contains("nav-folder") ? el.parentElement : null;
			if (rootFolderEl) rootFolderEl.classList.toggle("firefly-root-folder", vaultPath === rootName);
			el.classList.toggle("firefly-root-title", vaultPath === rootName);
			const isRootFolder = vaultPath === rootName;
			const section = sectionForVaultPath(vaultPath, sections, rootName);
			el.classList.toggle("firefly-folder-managed", !isRootFolder && Boolean(section));
			let tag = el.querySelector(".firefly-folder-tag");
			if (isRootFolder) {
				if (!tag) {
					tag = document.createElement("span");
					el.appendChild(tag);
				}
				if (tag.className !== "firefly-folder-tag firefly-tag-root") tag.className = "firefly-folder-tag firefly-tag-root";
				if (tag.textContent !== rootName) tag.textContent = rootName;
			} else if (section) {
				if (!tag) {
					tag = document.createElement("span");
					el.appendChild(tag);
				}
				const className = "firefly-folder-tag firefly-tag-" + section.key;
				if (tag.className !== className) tag.className = className;
				if (tag.textContent !== section.label) tag.textContent = section.label;
			} else {
				if (tag) tag.remove();
			}
			const pin = el.querySelector(".firefly-root-pin");
			if (isRootFolder && pinEnabled) {
				if (!pin) {
					const icon = document.createElement("span");
					icon.className = "firefly-root-pin";
					icon.setAttribute("role", "img");
					icon.setAttribute("aria-label", "已置顶");
					setIcon(icon, "pin");
					tag.after(icon);
				}
			} else if (pin) {
				pin.remove();
			}
		});
	}
	syncExplorerSort() {
		if (!this.app) return;
		const views = new Set(this.app.workspace.getLeavesOfType("file-explorer").map(leaf => leaf.view));
		for (const [view, hook] of this.explorerSortHooks) {
			if (views.has(view)) continue;
			hook.dispose();
			this.explorerSortHooks.delete(view);
		}
		const pinnedPath = this.settings.pinFolderToTop !== false ? this.getRootFolderName() : null;
		for (const view of views) {
			let hook = this.explorerSortHooks.get(view);
			if (!hook) {
				hook = { pinnedPath: null };
				hook.dispose = installRootSort(view, this.app.vault.getRoot(), () => hook.pinnedPath);
				if (!hook.dispose) continue;
				this.explorerSortHooks.set(view, hook);
			}
			if (hook.pinnedPath === pinnedPath) continue;
			hook.pinnedPath = pinnedPath;
			view.requestSort();
		}
	}
	startFileExplorerDecorator() {
		const self = this;
		const attach = function () {
			const container = document.querySelector('.workspace-leaf-content[data-type="file-explorer"] .nav-files-container');
			if (!container) return;
			if (self.fileExplorerContainer === container) {
				self.decorateFileExplorer();
				return;
			}
			if (self.fileExplorerObserver) self.fileExplorerObserver.disconnect();
			self.fileExplorerContainer = container;
			self.fileExplorerObserver = new MutationObserver(function () {
				if (self.decoratePending) return;
				self.decoratePending = true;
				window.requestAnimationFrame(function () {
					self.decoratePending = false;
					self.decorateFileExplorer();
				});
			});
			self.fileExplorerObserver.observe(container, { childList: true, subtree: true });
			self.decorateFileExplorer();
		};
		this.registerEvent(this.app.workspace.on("layout-change", attach));
		this.registerEvent(this.app.workspace.on("file-open", function () { self.decorateFileExplorer(); }));
		this.app.workspace.onLayoutReady(function () {
			attach();
			window.setTimeout(attach, 800);
		});
		this.register(function () {
			if (self.fileExplorerObserver) self.fileExplorerObserver.disconnect();
			for (const hook of self.explorerSortHooks.values()) hook.dispose();
			self.explorerSortHooks.clear();
		});
	}
	async openCommitModal() {
		try {
			const repo = await this.getRepoRoot();
			const statuses = await getGitStatuses(repo);
			this.statuses = statuses;
			this.statusRepository = repo;
			this.updateVaultStatusMap(repo);
			await this.refreshView();
			this.decorateFileExplorer();
			if (statuses.length === 0) {
				await this.commitPaths([], repo);
				return;
			}
			const self = this;
			new CommitModal(this.app, repo, statuses, async function (statuses) {
				await self.commitPaths(statuses, repo);
			}).open();
		} catch (error) {
			new Notice("打开失败：" + gitErrorMessage(error));
		}
	}
	commitPaths(statuses, repo) {
		const run = this.publishQueue.then(() => this.publishStatuses(statuses, repo));
		this.publishQueue = run.catch(() => {});
		return run;
	}
	async publishStatuses(statuses, repo) {
		const paths = statuses.map(status => status.path);
		const marked = [];
		for (const relativePath of paths) {
			const vaultPath = vaultPathKey(this.getVaultRelativeForStatus(relativePath));
			if (vaultPath && !this.uploadingVaultPaths.has(vaultPath)) {
				this.uploadingVaultPaths.add(vaultPath);
				marked.push(vaultPath);
			}
		}
		if (marked.length > 0) this.decorateFileExplorer();
		try {
			if (repo !== await this.getRepoRoot()) throw new Error("仓库路径已更改，请刷新后重试");
			const branch = this.settings.branch;
			this.appendRuntimeLog("INFO", "开始提交并推送", { repository: repo, remote: this.settings.remote || "origin", branch: branch, files: paths });
			const self = this;
			const message = await commitAndPush(repo, statuses, this.settings.commitMessage, this.settings.remote, branch, this.settings.proxyUrl, function (level, text, detail) {
				self.appendRuntimeLog(level, text, detail);
			});
			this.appendRuntimeLog("INFO", "提交并推送完成", { message: message, files: paths });
			new Notice(message, 8000);
			return true;
		} catch (error) {
			this.appendRuntimeLog("ERROR", "提交或推送失败", { files: paths, error: gitErrorMessage(error) });
			new Notice(gitErrorMessage(error), 10000);
			return false;
		} finally {
			for (const vaultPath of marked) this.uploadingVaultPaths.delete(vaultPath);
			this.decorateFileExplorer();
			await this.refreshStatus(false);
		}
	}
	async commitAll() {
		try {
			const repo = await this.getRepoRoot();
			await this.commitPaths(await getGitStatuses(repo), repo);
		} catch (error) {
			new Notice(gitErrorMessage(error), 10000);
		}
	}
}

module.exports = FireflyGitPlugin;
