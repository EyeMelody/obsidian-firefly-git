"use strict";

const fs = require("fs").promises;
const path = require("path");
const execFileAsync = require("util").promisify(require("child_process").execFile);

function toText(value) {
	if (value === undefined || value === null) return "";
	if (Buffer.isBuffer(value)) return value.toString("utf8");
	return String(value);
}

async function pathExists(target) {
	try {
		await fs.stat(target);
		return true;
	} catch (error) {
		return false;
	}
}

async function listGitRemotes(repositoryPath) {
	const remotes = new Map();
	try {
		const output = await runGit(repositoryPath, ["remote", "-v"]);
		for (const rawLine of output.replace(/\r/g, "").split("\n")) {
			const line = rawLine.trim();
			if (!line) continue;
			const match = line.match(/^(\S+)\s+(.+?)\s+\((fetch|push)\)$/);
			if (!match) continue;
			const name = match[1];
			const url = match[2];
			if (!remotes.has(name)) remotes.set(name, { name: name, url: url });
			else if (!remotes.get(name).url && url) remotes.get(name).url = url;
		}
	} catch (error) {}
	return Array.from(remotes.values());
}

async function listGitBranches(repositoryPath, remoteName) {
	const result = { current: "", local: [], remote: [] };
	const remote = String(remoteName || "origin").trim() || "origin";
	try {
		result.current = (await runGit(repositoryPath, ["branch", "--show-current"])).trim();
	} catch (error) {}
	try {
		const output = await runGit(repositoryPath, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
		result.local = output.replace(/\r/g, "").split("\n").map(function (line) { return line.trim(); }).filter(Boolean);
	} catch (error) {}
	try {
		const output = await runGit(repositoryPath, ["for-each-ref", "--format=%(refname:short)", "refs/remotes/" + remote]);
		const prefix = remote + "/";
		result.remote = output.replace(/\r/g, "").split("\n").map(function (line) { return line.trim(); }).filter(function (line) { return line && !/\/HEAD$/.test(line); }).map(function (line) { return line.indexOf(prefix) === 0 ? line.slice(prefix.length) : line; });
	} catch (error) {}
	return result;
}

async function runGit(repositoryPath, args) {
	const result = await execFileAsync("git", args, {
		cwd: repositoryPath,
		windowsHide: true,
		maxBuffer: 30 * 1024 * 1024,
		encoding: "utf8",
	});
	return toText(result.stdout);
}

async function runGitAllowDiffExit(repositoryPath, args) {
	try {
		return await runGit(repositoryPath, args);
	} catch (error) {
		if (Number(error && error.code) === 1) return toText(error.stdout);
		throw error;
	}
}

function gitErrorMessage(error) {
	if (!error) return String(error);
	return toText(error.stderr) || toText(error.stdout) || (error.message || String(error));
}

async function detectGitCli() {
	try {
		const result = await execFileAsync("git", ["--version"], { windowsHide: true, timeout: 5000, encoding: "utf8" });
		const version = toText(result.stdout).trim();
		return { ok: true, version: version, error: "" };
	} catch (error) {
		return { ok: false, version: "", error: gitErrorMessage(error) };
	}
}

async function detectRemotePush(repositoryPath, remoteName, branchSetting, proxyUrl) {
	const remote = String(remoteName || "origin").trim() || "origin";
	const baseOptions = {
		cwd: repositoryPath,
		windowsHide: true,
		timeout: 15000,
		maxBuffer: 30 * 1024 * 1024,
		encoding: "utf8",
		env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" }),
	};
	const run = async function (args) {
		const result = await execFileAsync("git", args, baseOptions);
		return toText(result.stdout);
	};
	try {
		const url = (await run(["remote", "get-url", remote])).trim();
		const branch = await getPublishBranch(repositoryPath, branchSetting);
		const cleanProxy = proxyUrl && proxyUrl.trim();
		const args = [];
		if (cleanProxy) args.push("-c", "http.proxy=" + cleanProxy, "-c", "https.proxy=" + cleanProxy);
		args.push("push", "--dry-run", remote, "refs/heads/" + branch + ":refs/heads/" + branch);
		await run(args);
		return { ok: true, checked: true, remote: remote, url: url, branch: branch, message: "远端可推送" };
	} catch (error) {
		const raw = gitErrorMessage(error).trim();
		let message = raw;
		if (/no such remote/i.test(raw)) message = "未配置远端 " + remote;
		else if (/could not read username|authentication failed|terminal prompts disabled|permission denied/i.test(raw)) message = "远端认证失败，请检查凭据、远程地址或代理";
		else if (/timeout|timed out|etimedout/i.test(raw)) message = "远端连接超时，请检查网络或代理";
		return { ok: false, checked: true, remote: remote, url: "", branch: String(branchSetting || "").trim(), message: message };
	}
}

async function assertGitRepository(repositoryPath) {
	await runGit(repositoryPath, ["rev-parse", "--show-toplevel"]);
}

async function getCurrentBranch(repositoryPath) {
	return (await runGit(repositoryPath, ["branch", "--show-current"])).trim();
}

async function getPublishBranch(repo, configured) {
	const current = await getCurrentBranch(repo);
	if (!current) throw new Error("当前未检出本地分支，无法推送");
	if (configured && configured !== current) throw new Error("当前分支为 " + current + "，设置的推送分支为 " + configured + "，请先核对分支");
	return current;
}

function statusLabel(indexStatus, workTreeStatus) {
	if (indexStatus === "?" && workTreeStatus === "?") return "未跟踪";
	if (indexStatus === "A" || workTreeStatus === "A") return "新增";
	if (indexStatus === "D" || workTreeStatus === "D") return "删除";
	if (indexStatus === "R" || workTreeStatus === "R") return "重命名";
	if (indexStatus === "U" || workTreeStatus === "U") return "冲突";
	return "已修改";
}

function parseGitStatus(output) {
	const records = output.indexOf("\0") !== -1 ? output.split("\0") : output.split(/\r?\n/);
	const statuses = [];
	for (let index = 0; index < records.length; index += 1) {
		const record = records[index];
		if (!record) continue;
		const indexStatus = record.slice(0, 1);
		const workTreeStatus = record.slice(1, 2);
		const filePath = record.slice(3);
		const renamed = indexStatus === "R" || workTreeStatus === "R";
		const paired = renamed || indexStatus === "C" || workTreeStatus === "C";
		const source = paired ? records[++index] : undefined;
		statuses.push({
			oldPath: renamed ? source : undefined,
			path: filePath.replace(/\\/g, "/"),
			status: statusLabel(indexStatus, workTreeStatus),
			indexStatus: indexStatus,
			workTreeStatus: workTreeStatus,
		});
	}
	return statuses;
}

function resolveRepositoryPath(repositoryPath, relPath) {
	const root = path.resolve(repositoryPath);
	const target = path.resolve(root, relPath.replace(/\//g, path.sep));
	const relation = path.relative(root, target);
	if (relation === ".." || relation.indexOf(".." + path.sep) === 0 || relation.indexOf(path.sep + ".." + path.sep) !== -1) {
		throw new Error("路径越界：" + relPath);
	}
	return target;
}

function isBinary(buffer) {
	const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
	return sample.indexOf(0) !== -1;
}

function formatNewFileDiff(filePath, content) {
	const normalized = content.replace(/\r\n/g, "\n");
	const hasTrailing = normalized.slice(-1) === "\n";
	const body0 = hasTrailing ? normalized.slice(0, -1) : normalized;
	const lines = body0.length > 0 ? body0.split("\n") : [""];
	const body = lines.map(function (line) { return "+" + line; }).join("\n");
	const marker = hasTrailing ? "" : "\n\\ No newline at end of file";
	return [
		"diff --git a/" + filePath + " b/" + filePath,
		"new file mode 100644",
		"--- /dev/null",
		"+++ b/" + filePath,
		"@@ -0,0 +1," + lines.length + " @@",
		body + marker,
	].join("\n");
}

async function getUntrackedDiff(repositoryPath, relPath) {
	let file;
	try {
		const absolute = resolveRepositoryPath(repositoryPath, relPath);
		file = await fs.open(absolute, "r");
		const sample = Buffer.alloc(8192);
		const { bytesRead } = await file.read(sample, 0, sample.length, 0);
		if (isBinary(sample.subarray(0, bytesRead))) return "二进制文件 " + relPath + " 不显示差异。";
		return formatNewFileDiff(relPath, await file.readFile("utf8"));
	} catch (error) {
		return "无法读取未跟踪文件 " + relPath + "：" + (error && error.message ? error.message : String(error));
	} finally {
		if (file) await file.close();
	}
}

async function getPathDiff(repositoryPath, status) {
	if (status.indexStatus === "?" && status.workTreeStatus === "?") {
		return getUntrackedDiff(repositoryPath, status.path);
	}
	const paths = status.oldPath ? [status.oldPath, status.path] : [status.path];
	return runGitAllowDiffExit(repositoryPath, ["--literal-pathspecs", "diff", "HEAD", "--", ...paths]);
}

async function getGitStatuses(repositoryPath) {
	const output = await runGit(repositoryPath, ["status", "--porcelain=v1", "--untracked-files=all", "-z"]);
	return parseGitStatus(output);
}

async function commitAndPush(repositoryPath, statuses, commitMessage, remote, branch, proxyUrl, logEvent) {
	const writeLog = typeof logEvent === "function" ? logEvent : async function () {};
	branch = await getPublishBranch(repositoryPath, branch);
	if (!statuses.length) {
		const refs = await runGit(repositoryPath, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/" + branch, "refs/remotes/" + (remote || "origin") + "/" + branch]);
		const ids = new Map(refs.trim().split("\n").map(line => line.trim().split(" ")));
		const local = ids.get("refs/heads/" + branch);
		if (!local || local === ids.get("refs/remotes/" + (remote || "origin") + "/" + branch)) return "没有待提交或待推送的改动";
	}
	const commitPaths = [];
	const stagePaths = [];
	for (const status of statuses) {
		commitPaths.push(status.path);
		if (status.indexStatus !== "D") stagePaths.push(status.path);
		if (status.oldPath) {
			if (status.oldPath.toLowerCase() !== status.path.toLowerCase() && await pathExists(resolveRepositoryPath(repositoryPath, status.oldPath)) && !statuses.some(item => item.path === status.oldPath)) {
				throw new Error("旧路径已有新文件，请分别核对后一起勾选：" + status.oldPath);
			}
			commitPaths.push(status.oldPath);
			if (status.indexStatus !== "R") stagePaths.push(status.oldPath);
		}
	}
	if (commitPaths.length) {
		await writeLog("INFO", "准备提交所选文件", { paths: commitPaths });
		if (stagePaths.length) await runGit(repositoryPath, ["--literal-pathspecs", "add", "--", ...stagePaths]);
		const staged = await runGit(repositoryPath, ["--literal-pathspecs", "diff", "--cached", "--name-only", "--", ...commitPaths]);
		if (staged.trim()) {
			await runGit(repositoryPath, ["--literal-pathspecs", "commit", "-m", commitMessage, "--", ...commitPaths]);
			await writeLog("INFO", "本地 git commit 成功", { message: commitMessage });
		}
	}
	const cleanProxy = proxyUrl && proxyUrl.trim();
	const pushArgs = [];
	if (cleanProxy) pushArgs.push("-c", "http.proxy=" + cleanProxy);
	pushArgs.push("push", remote || "origin", "refs/heads/" + branch + ":refs/heads/" + branch);
	await writeLog("INFO", "开始 git push", { remote: remote || "origin", branch: branch || "(当前分支)", proxy: cleanProxy || "(未设置)" });
	try {
		await runGit(repositoryPath, pushArgs);
	} catch (error) {
		throw new Error("推送失败。本地提交已保留，可再次点击“提交并推送”重试。" + gitErrorMessage(error));
	}
	await writeLog("INFO", "git push 成功", { remote: remote || "origin", branch: branch || "(当前分支)" });
	return "已与 " + (remote || "origin") + "/" + branch + " 同步";
}

module.exports = {
	runGit,
	gitErrorMessage,
	detectGitCli,
	detectRemotePush,
	listGitRemotes,
	listGitBranches,
	assertGitRepository,
	getPathDiff,
	getGitStatuses,
	commitAndPush,
	pathExists,
};
