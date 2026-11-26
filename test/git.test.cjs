"use strict";

const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { getGitStatuses, getPathDiff, commitAndPush, detectRemotePush } = require("../src/git-core.cjs");

let suiteDir;
before(() => {
	suiteDir = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-git-tests-"));
});

function fixture() {
	const root = fs.mkdtempSync(path.join(suiteDir, "case-"));
	const repo = path.join(root, "blog");
	const remote = path.join(root, "origin.git");
	fs.mkdirSync(repo);
	const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
	const write = (name, content) => fs.writeFileSync(path.join(repo, name), content);
	const publish = (statuses, branch = "main") => commitAndPush(repo, statuses, "publish", "origin", branch, "");
	git("init", "-b", "main");
	git("config", "user.name", "FireFly test");
	git("config", "user.email", "test@example.invalid");
	git("config", "commit.gpgsign", "false");
	git("config", "core.hooksPath", path.join(root, "no-hooks"));
	git("init", "--bare", remote);
	git("remote", "add", "origin", remote);
	write("old.md", "first\n");
	git("add", "old.md");
	git("commit", "-m", "initial");
	return { root, repo, remote, git, write, publish };
}

test("状态列表只返回元数据；预览可单独读取", async () => {
	const { repo, write } = fixture();
	write("new.md", "new text\n");
	const [status] = await getGitStatuses(repo);
	assert.equal(status.path, "new.md");
	assert.equal(Object.hasOwn(status, "diff"), false);
	assert.match(await getPathDiff(repo, status), /\+new text/);
});

test("分支不匹配时，发布与远端检查一致，暂存区不变", async () => {
	const { repo, git, write, publish } = fixture();
	write("old.md", "change\n");
	await assert.rejects(publish(await getGitStatuses(repo), "draft"), /draft/);
	assert.equal(git("diff", "--cached", "--name-only"), "");
	assert.equal((await detectRemotePush(repo, "origin", "draft", "")).ok, false);
});

test("重命名的预览和提交包含新旧路径，并保留未选中的暂存文件", async () => {
	const { repo, git, write, publish } = fixture();
	git("mv", "old.md", "new.md");
	write("another.md", "keep staged\n");
	git("add", "another.md");
	const rename = (await getGitStatuses(repo)).find(status => status.oldPath);
	assert.equal(rename.oldPath, "old.md");
	assert.equal(rename.path, "new.md");
	assert.match(await getPathDiff(repo, rename), /rename to new.md/);
	await publish([rename]);
	assert.equal(git("ls-tree", "--name-only", "origin/main"), "new.md");
	assert.equal(git("diff", "--cached", "--name-only"), "another.md");
});

test("推送失败后，干净工作区能补推原提交", async () => {
	const { root, repo, remote, git, write, publish } = fixture();
	write("old.md", "publish this\n");
	git("remote", "set-url", "origin", path.join(root, "offline.git"));
	await assert.rejects(publish(await getGitStatuses(repo)), /本地提交已保留/);
	const saved = git("rev-parse", "HEAD");
	assert.deepEqual(await getGitStatuses(repo), []);
	git("remote", "set-url", "origin", remote);
	await publish([]);
	assert.equal(git("rev-parse", "origin/main"), saved);
	assert.equal(git("rev-parse", "HEAD"), saved);
});

