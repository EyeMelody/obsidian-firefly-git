"use strict";
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};

// src/git-core.cjs
var require_git_core = __commonJS({
  "src/git-core.cjs"(exports2, module2) {
    "use strict";
    var fs2 = require("fs").promises;
    var path2 = require("path");
    var execFileAsync2 = require("util").promisify(require("child_process").execFile);
    function toText(value) {
      if (value === void 0 || value === null) return "";
      if (Buffer.isBuffer(value)) return value.toString("utf8");
      return String(value);
    }
    async function pathExists2(target) {
      try {
        await fs2.stat(target);
        return true;
      } catch (error) {
        return false;
      }
    }
    async function listGitRemotes(repositoryPath) {
      const remotes = /* @__PURE__ */ new Map();
      try {
        const output = await runGit2(repositoryPath, ["remote", "-v"]);
        for (const rawLine of output.replace(/\r/g, "").split("\n")) {
          const line = rawLine.trim();
          if (!line) continue;
          const match = line.match(/^(\S+)\s+(.+?)\s+\((fetch|push)\)$/);
          if (!match) continue;
          const name = match[1];
          const url = match[2];
          if (!remotes.has(name)) remotes.set(name, { name, url });
          else if (!remotes.get(name).url && url) remotes.get(name).url = url;
        }
      } catch (error) {
      }
      return Array.from(remotes.values());
    }
    async function listGitBranches(repositoryPath, remoteName) {
      const result = { current: "", local: [], remote: [] };
      const remote = String(remoteName || "origin").trim() || "origin";
      try {
        result.current = (await runGit2(repositoryPath, ["branch", "--show-current"])).trim();
      } catch (error) {
      }
      try {
        const output = await runGit2(repositoryPath, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
        result.local = output.replace(/\r/g, "").split("\n").map(function(line) {
          return line.trim();
        }).filter(Boolean);
      } catch (error) {
      }
      try {
        const output = await runGit2(repositoryPath, ["for-each-ref", "--format=%(refname:short)", "refs/remotes/" + remote]);
        const prefix = remote + "/";
        result.remote = output.replace(/\r/g, "").split("\n").map(function(line) {
          return line.trim();
        }).filter(function(line) {
          return line && !/\/HEAD$/.test(line);
        }).map(function(line) {
          return line.indexOf(prefix) === 0 ? line.slice(prefix.length) : line;
        });
      } catch (error) {
      }
      return result;
    }
    async function runGit2(repositoryPath, args) {
      const result = await execFileAsync2("git", args, {
        cwd: repositoryPath,
        windowsHide: true,
        maxBuffer: 30 * 1024 * 1024,
        encoding: "utf8"
      });
      return toText(result.stdout);
    }
    async function runGitAllowDiffExit(repositoryPath, args) {
      try {
        return await runGit2(repositoryPath, args);
      } catch (error) {
        if (Number(error && error.code) === 1) return toText(error.stdout);
        throw error;
      }
    }
    function gitErrorMessage2(error) {
      if (!error) return String(error);
      return toText(error.stderr) || toText(error.stdout) || (error.message || String(error));
    }
    async function detectGitCli2() {
      try {
        const result = await execFileAsync2("git", ["--version"], { windowsHide: true, timeout: 5e3, encoding: "utf8" });
        const version = toText(result.stdout).trim();
        return { ok: true, version, error: "" };
      } catch (error) {
        return { ok: false, version: "", error: gitErrorMessage2(error) };
      }
    }
    async function detectRemotePush2(repositoryPath, remoteName, branchSetting, proxyUrl) {
      const remote = String(remoteName || "origin").trim() || "origin";
      const baseOptions = {
        cwd: repositoryPath,
        windowsHide: true,
        timeout: 15e3,
        maxBuffer: 30 * 1024 * 1024,
        encoding: "utf8",
        env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" })
      };
      const run = async function(args) {
        const result = await execFileAsync2("git", args, baseOptions);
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
        return { ok: true, checked: true, remote, url, branch, message: "\u8FDC\u7AEF\u53EF\u63A8\u9001" };
      } catch (error) {
        const raw = gitErrorMessage2(error).trim();
        let message = raw;
        if (/no such remote/i.test(raw)) message = "\u672A\u914D\u7F6E\u8FDC\u7AEF " + remote;
        else if (/could not read username|authentication failed|terminal prompts disabled|permission denied/i.test(raw)) message = "\u8FDC\u7AEF\u8BA4\u8BC1\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u51ED\u636E\u3001\u8FDC\u7A0B\u5730\u5740\u6216\u4EE3\u7406";
        else if (/timeout|timed out|etimedout/i.test(raw)) message = "\u8FDC\u7AEF\u8FDE\u63A5\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u6216\u4EE3\u7406";
        return { ok: false, checked: true, remote, url: "", branch: String(branchSetting || "").trim(), message };
      }
    }
    async function assertGitRepository2(repositoryPath) {
      await runGit2(repositoryPath, ["rev-parse", "--show-toplevel"]);
    }
    async function getCurrentBranch(repositoryPath) {
      return (await runGit2(repositoryPath, ["branch", "--show-current"])).trim();
    }
    async function getPublishBranch(repo, configured) {
      const current = await getCurrentBranch(repo);
      if (!current) throw new Error("\u5F53\u524D\u672A\u68C0\u51FA\u672C\u5730\u5206\u652F\uFF0C\u65E0\u6CD5\u63A8\u9001");
      if (configured && configured !== current) throw new Error("\u5F53\u524D\u5206\u652F\u4E3A " + current + "\uFF0C\u8BBE\u7F6E\u7684\u63A8\u9001\u5206\u652F\u4E3A " + configured + "\uFF0C\u8BF7\u5148\u6838\u5BF9\u5206\u652F");
      return current;
    }
    function statusLabel(indexStatus, workTreeStatus) {
      if (indexStatus === "?" && workTreeStatus === "?") return "\u672A\u8DDF\u8E2A";
      if (indexStatus === "A" || workTreeStatus === "A") return "\u65B0\u589E";
      if (indexStatus === "D" || workTreeStatus === "D") return "\u5220\u9664";
      if (indexStatus === "R" || workTreeStatus === "R") return "\u91CD\u547D\u540D";
      if (indexStatus === "U" || workTreeStatus === "U") return "\u51B2\u7A81";
      return "\u5DF2\u4FEE\u6539";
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
        const source = paired ? records[++index] : void 0;
        statuses.push({
          oldPath: renamed ? source : void 0,
          path: filePath.replace(/\\/g, "/"),
          status: statusLabel(indexStatus, workTreeStatus),
          indexStatus,
          workTreeStatus
        });
      }
      return statuses;
    }
    function resolveRepositoryPath(repositoryPath, relPath) {
      const root = path2.resolve(repositoryPath);
      const target = path2.resolve(root, relPath.replace(/\//g, path2.sep));
      const relation = path2.relative(root, target);
      if (relation === ".." || relation.indexOf(".." + path2.sep) === 0 || relation.indexOf(path2.sep + ".." + path2.sep) !== -1) {
        throw new Error("\u8DEF\u5F84\u8D8A\u754C\uFF1A" + relPath);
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
      const body = lines.map(function(line) {
        return "+" + line;
      }).join("\n");
      const marker = hasTrailing ? "" : "\n\\ No newline at end of file";
      return [
        "diff --git a/" + filePath + " b/" + filePath,
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/" + filePath,
        "@@ -0,0 +1," + lines.length + " @@",
        body + marker
      ].join("\n");
    }
    async function getUntrackedDiff(repositoryPath, relPath) {
      let file;
      try {
        const absolute = resolveRepositoryPath(repositoryPath, relPath);
        file = await fs2.open(absolute, "r");
        const sample = Buffer.alloc(8192);
        const { bytesRead } = await file.read(sample, 0, sample.length, 0);
        if (isBinary(sample.subarray(0, bytesRead))) return "\u4E8C\u8FDB\u5236\u6587\u4EF6 " + relPath + " \u4E0D\u663E\u793A\u5DEE\u5F02\u3002";
        return formatNewFileDiff(relPath, await file.readFile("utf8"));
      } catch (error) {
        return "\u65E0\u6CD5\u8BFB\u53D6\u672A\u8DDF\u8E2A\u6587\u4EF6 " + relPath + "\uFF1A" + (error && error.message ? error.message : String(error));
      } finally {
        if (file) await file.close();
      }
    }
    async function getPathDiff2(repositoryPath, status) {
      if (status.indexStatus === "?" && status.workTreeStatus === "?") {
        return getUntrackedDiff(repositoryPath, status.path);
      }
      const paths = status.oldPath ? [status.oldPath, status.path] : [status.path];
      return runGitAllowDiffExit(repositoryPath, ["--literal-pathspecs", "diff", "HEAD", "--", ...paths]);
    }
    async function getGitStatuses2(repositoryPath) {
      const output = await runGit2(repositoryPath, ["status", "--porcelain=v1", "--untracked-files=all", "-z"]);
      return parseGitStatus(output);
    }
    async function commitAndPush2(repositoryPath, statuses, commitMessage, remote, branch, proxyUrl, logEvent) {
      const writeLog = typeof logEvent === "function" ? logEvent : async function() {
      };
      branch = await getPublishBranch(repositoryPath, branch);
      if (!statuses.length) {
        const refs = await runGit2(repositoryPath, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/" + branch, "refs/remotes/" + (remote || "origin") + "/" + branch]);
        const ids = new Map(refs.trim().split("\n").map((line) => line.trim().split(" ")));
        const local = ids.get("refs/heads/" + branch);
        if (!local || local === ids.get("refs/remotes/" + (remote || "origin") + "/" + branch)) return "\u6CA1\u6709\u5F85\u63D0\u4EA4\u6216\u5F85\u63A8\u9001\u7684\u6539\u52A8";
      }
      const commitPaths = [];
      const stagePaths = [];
      for (const status of statuses) {
        commitPaths.push(status.path);
        if (status.indexStatus !== "D") stagePaths.push(status.path);
        if (status.oldPath) {
          if (status.oldPath.toLowerCase() !== status.path.toLowerCase() && await pathExists2(resolveRepositoryPath(repositoryPath, status.oldPath)) && !statuses.some((item) => item.path === status.oldPath)) {
            throw new Error("\u65E7\u8DEF\u5F84\u5DF2\u6709\u65B0\u6587\u4EF6\uFF0C\u8BF7\u5206\u522B\u6838\u5BF9\u540E\u4E00\u8D77\u52FE\u9009\uFF1A" + status.oldPath);
          }
          commitPaths.push(status.oldPath);
          if (status.indexStatus !== "R") stagePaths.push(status.oldPath);
        }
      }
      if (commitPaths.length) {
        await writeLog("INFO", "\u51C6\u5907\u63D0\u4EA4\u6240\u9009\u6587\u4EF6", { paths: commitPaths });
        if (stagePaths.length) await runGit2(repositoryPath, ["--literal-pathspecs", "add", "--", ...stagePaths]);
        const staged = await runGit2(repositoryPath, ["--literal-pathspecs", "diff", "--cached", "--name-only", "--", ...commitPaths]);
        if (staged.trim()) {
          await runGit2(repositoryPath, ["--literal-pathspecs", "commit", "-m", commitMessage, "--", ...commitPaths]);
          await writeLog("INFO", "\u672C\u5730 git commit \u6210\u529F", { message: commitMessage });
        }
      }
      const cleanProxy = proxyUrl && proxyUrl.trim();
      const pushArgs = [];
      if (cleanProxy) pushArgs.push("-c", "http.proxy=" + cleanProxy);
      pushArgs.push("push", remote || "origin", "refs/heads/" + branch + ":refs/heads/" + branch);
      await writeLog("INFO", "\u5F00\u59CB git push", { remote: remote || "origin", branch: branch || "(\u5F53\u524D\u5206\u652F)", proxy: cleanProxy || "(\u672A\u8BBE\u7F6E)" });
      try {
        await runGit2(repositoryPath, pushArgs);
      } catch (error) {
        throw new Error("\u63A8\u9001\u5931\u8D25\u3002\u672C\u5730\u63D0\u4EA4\u5DF2\u4FDD\u7559\uFF0C\u53EF\u518D\u6B21\u70B9\u51FB\u201C\u63D0\u4EA4\u5E76\u63A8\u9001\u201D\u91CD\u8BD5\u3002" + gitErrorMessage2(error));
      }
      await writeLog("INFO", "git push \u6210\u529F", { remote: remote || "origin", branch: branch || "(\u5F53\u524D\u5206\u652F)" });
      return "\u5DF2\u4E0E " + (remote || "origin") + "/" + branch + " \u540C\u6B65";
    }
    module2.exports = {
      runGit: runGit2,
      gitErrorMessage: gitErrorMessage2,
      detectGitCli: detectGitCli2,
      detectRemotePush: detectRemotePush2,
      listGitRemotes,
      listGitBranches,
      assertGitRepository: assertGitRepository2,
      getPathDiff: getPathDiff2,
      getGitStatuses: getGitStatuses2,
      commitAndPush: commitAndPush2,
      pathExists: pathExists2
    };
  }
});

// src/settings-model.cjs
var require_settings_model = __commonJS({
  "src/settings-model.cjs"(exports2, module2) {
    "use strict";
    var DEFAULT_IMAGE_OBJECT_PATH2 = "assets/images/{mapped-section}/{folder}/{filename}";
    var DEFAULT_SETTINGS2 = {
      blogRepositoryPath: "",
      remote: "origin",
      branch: "",
      commitMessage: "chore: sync blog",
      proxyUrl: "",
      autoPublishOnSave: false,
      pinFolderToTop: true,
      folderRoot: "Firefly",
      folderPosts: "Posts",
      folderDynamic: "Dynamic",
      folderProjects: "Projects",
      folderGallery: "Gallery",
      mappingSignature: "",
      imageEmbedInline: false,
      imageLocalFolder: "images",
      imageUploadAltText: true,
      imageStore: "LOCAL",
      showProgressModal: true,
      uploadWebImages: false,
      imageCleanupEnabled: false,
      imageCleanupIntervalDays: 7,
      imageCleanupLastCheck: 0,
      r2Setting: { accessKeyId: "", secretAccessKey: "", endpoint: "", bucketName: "", path: DEFAULT_IMAGE_OBJECT_PATH2, customDomainName: "" },
      awsS3Setting: { accessKeyId: "", secretAccessKey: "", region: "", bucketName: "", path: DEFAULT_IMAGE_OBJECT_PATH2, customDomainName: "" },
      ossSetting: { region: "", accessKeyId: "", accessKeySecret: "", bucket: "", endpoint: "", path: DEFAULT_IMAGE_OBJECT_PATH2, customDomainName: "" },
      cosSetting: { region: "", bucket: "", secretId: "", secretKey: "", path: DEFAULT_IMAGE_OBJECT_PATH2, customDomainName: "" }
    };
    var DEFAULT_FIREFLY_VAULT_ROOT2 = "Firefly";
    var IMAGE_TARGET_LABELS = {
      LOCAL: "\u672C\u5730",
      CLOUDFLARE_R2: "Cloudflare R2",
      AWS_S3: "AWS S3",
      ALIYUN_OSS: "\u963F\u91CC\u4E91OSS",
      TENCENTCLOUD_COS: "\u817E\u8BAF\u4E91COS"
    };
    function normalizeImageStore2(value) {
      const normalized = String(value || "").trim().toUpperCase();
      return Object.prototype.hasOwnProperty.call(IMAGE_TARGET_LABELS, normalized) ? normalized : "LOCAL";
    }
    function trimSetting2(value) {
      return String(value || "").trim();
    }
    function getImageConfig2(settings, target) {
      const store = normalizeImageStore2(target);
      if (store === "CLOUDFLARE_R2") return settings && settings.r2Setting || {};
      if (store === "AWS_S3") return settings && settings.awsS3Setting || {};
      if (store === "ALIYUN_OSS") return settings && settings.ossSetting || {};
      if (store === "TENCENTCLOUD_COS") return settings && settings.cosSetting || {};
      return {};
    }
    function sanitizeFolderName2(value, fallback) {
      const cleaned = String(value || "").trim().replace(/[\\/:*?"<>|]/g, "").replace(/^\.+$/, "");
      return cleaned || fallback;
    }
    module2.exports = {
      DEFAULT_IMAGE_OBJECT_PATH: DEFAULT_IMAGE_OBJECT_PATH2,
      DEFAULT_SETTINGS: DEFAULT_SETTINGS2,
      DEFAULT_FIREFLY_VAULT_ROOT: DEFAULT_FIREFLY_VAULT_ROOT2,
      IMAGE_TARGET_LABELS,
      normalizeImageStore: normalizeImageStore2,
      getImageConfig: getImageConfig2,
      trimSetting: trimSetting2,
      sanitizeFolderName: sanitizeFolderName2
    };
  }
});

// src/settings-tab.cjs
var require_settings_tab = __commonJS({
  "src/settings-tab.cjs"(exports2, module2) {
    "use strict";
    var { Modal: Modal2, Notice: Notice2, Setting, PluginSettingTab } = require("obsidian");
    var { listGitRemotes, listGitBranches } = require_git_core();
    var { IMAGE_TARGET_LABELS, normalizeImageStore: normalizeImageStore2, getImageConfig: getImageConfig2, sanitizeFolderName: sanitizeFolderName2 } = require_settings_model();
    var IMAGE_PATH_VARIABLES_URL = "https://github.com/EyeMelody/obsidian-firefly-git/blob/main/README.md#\u6A21\u677F\u53D8\u91CF";
    function shortenRemoteLabel(url) {
      const raw = String(url || "").trim();
      if (!raw) return "";
      let cleaned = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^git@([^:]+):/i, "$1/").replace(/^git@/i, "").replace(/^www\./i, "").replace(/\.git$/i, "").replace(/\/+$/, "");
      const parts = cleaned.split("/").filter(Boolean);
      if (parts.length >= 3) return parts.slice(-2).join("/");
      if (parts.length === 2) return parts.join("/");
      return cleaned || raw;
    }
    async function showSystemDialog(options) {
      try {
        const win = window;
        const electron = win.require ? win.require("electron") : win.electron;
        const dialog = electron && electron.remote ? electron.remote.dialog : electron ? electron.dialog : null;
        if (dialog && dialog.showOpenDialog) {
          const res = await dialog.showOpenDialog(options.dialog);
          if (!res.canceled && res.filePaths && res.filePaths[0]) return res.filePaths[0];
          return null;
        }
      } catch (error) {
        console.debug("system dialog unavailable", error);
      }
      const typed = window.prompt(options.prompt, options.defaultPath || "");
      return typed ? typed.trim() : null;
    }
    async function pickDirectory(defaultPath) {
      return showSystemDialog({
        dialog: { defaultPath: defaultPath || void 0, properties: ["openDirectory", "dontAddToRecent"] },
        prompt: "\u8BF7\u8F93\u5165\u535A\u5BA2\u4ED3\u5E93\u7684\u7EDD\u5BF9\u8DEF\u5F84",
        defaultPath
      });
    }
    var DirtyImageCleanupModal = class extends Modal2 {
      constructor(app, plugin, items) {
        super(app);
        this.plugin = plugin;
        this.items = Array.isArray(items) ? items : [];
      }
      onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl("h2", { text: "\u786E\u8BA4\u6E05\u7406\u56FE\u7247" });
        if (!this.items.length) {
          contentEl.createEl("p", { text: "\u672A\u53D1\u73B0\u672A\u88AB\u4EFB\u4F55\u6587\u7AE0\u5F15\u7528\u7684\u56FE\u7247\u3002" });
          new Setting(contentEl).addButton(function(button) {
            button.setButtonText("\u5173\u95ED").setCta().onClick(function() {
              this.close();
            }.bind(this));
          }.bind(this));
          return;
        }
        contentEl.createEl("p", { text: "\u5373\u5C06\u4ECE\u76EE\u6807\u5B58\u50A8\u4E2D\u6C38\u4E45\u5220\u9664\u4EE5\u4E0B " + this.items.length + " \u5F20\u56FE\u7247\uFF1A" });
        const listEl = contentEl.createDiv({ cls: "firefly-dirty-image-list" });
        this.items.forEach(function(item) {
          listEl.createDiv({ cls: "firefly-dirty-image-item", text: item.key });
        });
        contentEl.createEl("p", { text: "\u6E05\u7406\u4F1A\u4ECE\u76EE\u6807\u5B58\u50A8\u4E2D\u6C38\u4E45\u5220\u9664\u8FD9\u4E9B\u56FE\u7247\uFF0C\u65E0\u6CD5\u64A4\u9500\u3002", cls: "firefly-dirty-image-warning" });
        new Setting(contentEl).addButton(function(button) {
          button.setButtonText("\u53D6\u6D88").onClick(function() {
            this.close();
          }.bind(this));
        }.bind(this)).addButton(function(button) {
          button.setButtonText("\u6E05\u7406 " + this.items.length + " \u9879").setClass("mod-warning").onClick(function() {
            const items = this.items.slice();
            this.close();
            void this.plugin.deleteDirtyImageObjects(items);
          }.bind(this));
        }.bind(this));
      }
      onClose() {
        this.contentEl.empty();
      }
    };
    var FireflyGitSettingTab2 = class extends PluginSettingTab {
      constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
        this.envElements = null;
        this.lastEnvironment = null;
        this.lastMappingMode = "create";
        this.envRequestId = 0;
        this.remoteDropdown = null;
        this.branchDropdown = null;
      }
      getSettingDefinitions() {
        this.containerEl.addClass("firefly-git-settings");
        const self = this;
        const definitions = [
          {
            name: "\u535A\u5BA2\u4ED3\u5E93\u5C1A\u672A\u8BBE\u7F6E",
            desc: "\u5148\u586B\u5199 Firefly \u4ED3\u5E93\u8DEF\u5F84\uFF0C\u73AF\u5883\u68C0\u6D4B\u3001\u76EE\u5F55\u6620\u5C04\u548C Git \u8BBE\u7F6E\u624D\u4F1A\u751F\u6548\u3002",
            status: "warning",
            visible: function() {
              return !String(self.plugin.settings.blogRepositoryPath || "").trim();
            }
          },
          {
            name: "\u535A\u5BA2\u4ED3\u5E93\u8DEF\u5F84",
            desc: "\u672C\u5730 Firefly \u4ED3\u5E93\u7684\u6839\u76EE\u5F55\u8DEF\u5F84\uFF0C\u4F8B\u5982 D:\\Firefly",
            render: function(setting) {
              self.renderRepositoryPath(setting);
            }
          },
          {
            name: "\u73AF\u5883\u72B6\u6001",
            render: function(setting) {
              self.renderEnvironmentStatus(setting);
            }
          },
          {
            type: "page",
            name: "\u76EE\u5F55\u6620\u5C04",
            desc: "\u5C06\u672C\u5730 Firefly \u4ED3\u5E93\u7684\u6587\u7AE0\u76EE\u5F55\u6620\u5C04\u5230\u5F53\u524D\u5DE5\u4F5C\u533A\u4E2D",
            items: [
              self.createFolderNameDefinition("\u5DE5\u4F5C\u76EE\u5F55\u540D\u79F0", "folderRoot", "Firefly", "\u5B58\u653E Firefly \u4ED3\u5E93\u4E2D\u7684\u7236\u6587\u4EF6\u5939\u540D\u79F0"),
              self.createFolderNameDefinition("\u6587\u7AE0\u76EE\u5F55\u540D\u79F0", "folderPosts", "Posts", "Posts \u76EE\u5F55\u7684\u6620\u5C04\u540D\u79F0"),
              self.createFolderNameDefinition("\u52A8\u6001\u76EE\u5F55\u540D\u79F0", "folderDynamic", "Dynamic", "Dynamic \u76EE\u5F55\u7684\u6620\u5C04\u540D\u79F0"),
              self.createFolderNameDefinition("\u9879\u76EE\u76EE\u5F55\u540D\u79F0", "folderProjects", "Projects", "Projects \u76EE\u5F55\u7684\u6620\u5C04\u540D\u79F0"),
              self.createFolderNameDefinition("\u76F8\u518C\u76EE\u5F55\u540D\u79F0", "folderGallery", "Gallery", "\u535A\u5BA2\u4E2D public/gallery \u7684\u6620\u5C04\u540D\u79F0")
            ]
          },
          {
            type: "page",
            name: "Git\u7BA1\u7406",
            desc: "\u63A7\u5236 Git \u7684\u8FDC\u7A0B\u4ED3\u5E93\u3001\u63A8\u9001\u5206\u652F\u3001\u63D0\u4EA4\u4FE1\u606F\u4E0E\u7F51\u7EDC\u4EE3\u7406",
            items: [
              {
                name: "\u8FDC\u7A0B\u4ED3\u5E93",
                desc: "\u9009\u62E9 Firefly \u7684\u8FDC\u7A0B\u4ED3\u5E93",
                render: function(setting) {
                  setting.addDropdown(function(dropdown) {
                    self.remoteDropdown = dropdown;
                    dropdown.addOption("origin", "origin");
                    dropdown.setValue(String(self.plugin.settings.remote || "origin").trim() || "origin");
                    dropdown.onChange(async function(value) {
                      self.plugin.settings.remote = value || "origin";
                      await self.plugin.saveSettings();
                      await self.refreshRemoteOptions();
                      await self.refreshBranchOptions();
                      if (self.envElements) void self.updateEnvironmentStatus(false);
                    });
                  });
                  void self.refreshRemoteOptions();
                }
              },
              {
                name: "\u5206\u652F",
                desc: "\u9009\u62E9\u63A8\u9001\u7684\u5206\u652F\uFF1B\u81EA\u52A8\u6A21\u5F0F\u4F1A\u4F7F\u7528\u4E0A\u6B21\u63D0\u4EA4\u65F6\u9009\u62E9\u7684\u5206\u652F",
                render: function(setting) {
                  setting.addDropdown(function(dropdown) {
                    self.branchDropdown = dropdown;
                    dropdown.addOption("", "\u81EA\u52A8");
                    dropdown.setValue(String(self.plugin.settings.branch || "").trim());
                    dropdown.onChange(async function(value) {
                      self.plugin.settings.branch = value || "";
                      await self.plugin.saveSettings();
                      await self.refreshBranchOptions();
                      if (self.envElements) void self.updateEnvironmentStatus(false);
                    });
                  });
                  void self.refreshBranchOptions();
                }
              },
              {
                name: "\u63D0\u4EA4\u4FE1\u606F",
                desc: "\u63D0\u4EA4 Git \u65F6\u7684\u5907\u6CE8\u4FE1\u606F",
                render: function(setting) {
                  setting.addText(function(text) {
                    text.setValue(self.plugin.settings.commitMessage).onChange(async function(value) {
                      self.plugin.settings.commitMessage = value.trim() || "chore: sync blog";
                      await self.plugin.saveSettings();
                    });
                  });
                }
              },
              {
                name: "Git \u4EE3\u7406",
                desc: "\u63D0\u4EA4 Git \u65F6\u4F7F\u7528\u7684\u4EE3\u7406\u5730\u5740\uFF0C\u4F8B\u5982 http://127.0.0.1:7890",
                render: function(setting) {
                  setting.addText(function(text) {
                    text.setValue(self.plugin.settings.proxyUrl || "").onChange(async function(value) {
                      self.plugin.settings.proxyUrl = value.trim();
                      await self.plugin.saveSettings();
                    });
                  });
                }
              }
            ]
          },
          {
            type: "page",
            name: "\u56FE\u7247\u7BA1\u7406",
            desc: "\u63A7\u5236\u56FE\u7247\u7684\u4E0A\u4F20\u65B9\u5F0F",
            items: [
              {
                type: "group",
                heading: "\u901A\u7528",
                items: [
                  {
                    name: "\u56FE\u7247\u66FF\u4EE3\u6587\u672C",
                    desc: "\u4F7F\u7528\u56FE\u7247\u540D\u4F5C\u4E3Aalt\u5C5E\u6027\uFF0C\u4F5C\u4E3A\u56FE\u7247\u65E0\u6CD5\u663E\u793A\u65F6\u7684\u66FF\u4EE3\u6587\u672C",
                    render: function(setting) {
                      setting.addToggle(function(toggle) {
                        toggle.setValue(self.plugin.settings.imageUploadAltText !== false).onChange(async function(value) {
                          self.plugin.settings.imageUploadAltText = value;
                          await self.plugin.saveSettings();
                        });
                      });
                    }
                  }
                ]
              },
              {
                type: "group",
                heading: "\u56FE\u7247\u4E0A\u4F20",
                items: [
                  {
                    name: "\u663E\u793A\u4E0A\u4F20\u8FDB\u5EA6\u5F39\u7A97",
                    desc: "\u4E0A\u4F20\u56FE\u7247\u65F6\u4F1A\u663E\u793A\u5305\u542B\u8BE6\u7EC6\u8FDB\u5EA6\u7684\u5BF9\u8BDD\u6846\u3002\u5173\u95ED\u65F6\u5219\u4F1A\u4F7F\u7528\u66F4\u52A0\u7B80\u6D01\u7684\u72B6\u6001\u6307\u793A\u5668",
                    render: function(setting) {
                      setting.addToggle(function(toggle) {
                        toggle.setValue(self.plugin.settings.showProgressModal !== false).onChange(async function(value) {
                          self.plugin.settings.showProgressModal = value;
                          await self.plugin.saveSettings();
                        });
                      });
                    }
                  },
                  {
                    name: "\u4E0A\u4F20\u7F51\u7EDC\u56FE\u7247",
                    desc: "\u5728\u7C98\u8D34\u7F51\u7EDC\u56FE\u7247\u65F6\uFF0C\u4F1A\u5C06\u5176\u4E0A\u4F20\u5230\u5F53\u524D\u914D\u7F6E\u7684\u56FE\u7247\u5B58\u50A8\u4E2D",
                    render: function(setting) {
                      setting.addToggle(function(toggle) {
                        toggle.setValue(self.plugin.settings.uploadWebImages === true).onChange(async function(value) {
                          self.plugin.settings.uploadWebImages = value;
                          await self.plugin.saveSettings();
                        });
                      });
                    }
                  }
                ]
              },
              {
                type: "group",
                heading: "\u56FE\u7247\u5B58\u50A8",
                items: [
                  {
                    name: "\u76EE\u6807\u5B58\u50A8",
                    desc: "\u9009\u62E9\u4E0A\u4F20\u56FE\u7247\u65F6\u4F7F\u7528\u7684\u8FDC\u7A0B\u5B58\u50A8\u670D\u52A1",
                    render: function(setting) {
                      setting.addDropdown(function(dropdown) {
                        Object.keys(IMAGE_TARGET_LABELS).forEach(function(key) {
                          dropdown.addOption(key, IMAGE_TARGET_LABELS[key]);
                        });
                        dropdown.setValue(normalizeImageStore2(self.plugin.settings.imageStore)).onChange(async function(value) {
                          const nextStore = normalizeImageStore2(value);
                          self.plugin.settings.imageStore = nextStore;
                          if (nextStore !== "LOCAL") self.plugin.settings.imageEmbedInline = false;
                          await self.plugin.saveSettings();
                          self.refreshSettingsPage();
                        });
                      });
                    }
                  },
                  ...normalizeImageStore2(self.plugin.settings.imageStore) === "LOCAL" ? [
                    {
                      name: "\u5C06\u56FE\u7247\u5185\u5D4C\u5230\u7B14\u8BB0",
                      desc: "\u5F00\u542F\u540E\uFF0C\u56FE\u7247\u4F1A\u4EE5Base64\u7684\u5F62\u5F0F\u5185\u5D4C\u5230\u8BE5\u6587\u7AE0\u4E2D",
                      render: function(setting) {
                        setting.addToggle(function(toggle) {
                          toggle.setValue(self.plugin.settings.imageEmbedInline === true).onChange(async function(value) {
                            self.plugin.settings.imageEmbedInline = value;
                            await self.plugin.saveSettings();
                            self.refreshSettingsPage();
                          });
                        });
                      }
                    }
                  ] : [],
                  ...self.createImageStoreDefinitions()
                ]
              }
              /* 图片清理功能暂时停用
              {
                  type: "group",
                  heading: "图片清理",
                  items: [
                      {
                          name: "启用图片清理",
                          render: function (setting) {
                              setting.descEl.empty();
                              setting.descEl.appendText("除非开启此选项，否则Firefly Git不会删除任何图片。");
                              const warning = setting.descEl.createEl("span", { text: "作者不对任何图片清理负责。请确保您有图片的备份。" });
                              warning.style.color = "var(--text-warning)";
                              setting.addToggle(function (toggle) {
                                  toggle.setValue(self.plugin.settings.imageCleanupEnabled === true);
                                  toggle.onChange(async function (value) {
                                      self.plugin.settings.imageCleanupEnabled = value === true;
                                      if (!value) self.plugin.dirtyImageItems = null;
                                      await self.plugin.saveSettings();
                                      self.refreshSettingsPage();
                                  });
                              });
                          }
                      },
                      ...(self.plugin.settings.imageCleanupEnabled === true ? [
                          {
                              name: "自动检查间隔",
                              desc: "每隔多少天自动检查一次目标存储中未被文章引用的图片；设为 0 可关闭自动检查（仅远程存储）",
                              render: function (setting) {
                                  setting.addText(function (text) {
                                      text.inputEl.type = "number";
                                      text.inputEl.min = "0";
                                      text.inputEl.max = "365";
                                      text.inputEl.step = "1";
                                      text.setPlaceholder("7");
                                      text.setValue(String(self.plugin.settings.imageCleanupIntervalDays == null ? 7 : self.plugin.settings.imageCleanupIntervalDays)).onChange(async function (value) {
                                          const parsed = Number(value);
                                          self.plugin.settings.imageCleanupIntervalDays = Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 7;
                                          await self.plugin.saveSettings();
                                      });
                                  });
                              }
                          },
                          {
                              name: "手动检查",
                              desc: normalizeImageStore(self.plugin.settings.imageStore) === "LOCAL" ? "当前为本地存储，脏图片检查仅支持远程图床" : "立即扫描目标存储，检查未被任何文章引用的图片；勾选后可清理",
                              render: function (setting) {
                                  const isLocal = normalizeImageStore(self.plugin.settings.imageStore) === "LOCAL";
                                  setting.addButton(function (button) {
                                      button.setButtonText("立即检查");
                                      button.buttonEl.disabled = isLocal;
                                      button.onClick(function () { void self.plugin.manualCheckDirtyImages(); });
                                  });
                              }
                          },
                          ...(Array.isArray(self.plugin.dirtyImageItems) && self.plugin.dirtyImageItems.length ? [
                              {
                                  name: "待清理图片",
                                  render: function (setting) {
                                      self.renderDirtyImageGallery(setting);
                                  }
                              }
                          ] : [])
                      ] : [])
                  ]
              }
              */
            ]
          },
          {
            type: "page",
            name: "\u901A\u7528\u8BBE\u7F6E",
            desc: "\u7BA1\u7406\u6587\u7AE0\u7684\u81EA\u52A8\u53D1\u5E03\u4E0E\u5DE5\u4F5C\u76EE\u5F55\u7F6E\u9876",
            items: [
              {
                name: "\u4FDD\u5B58\u540E\u81EA\u52A8\u53D1\u5E03",
                desc: "\u5728 Firefly \u7684\u5DE5\u4F5C\u76EE\u5F55\u5185\u4FDD\u5B58\u6587\u7AE0\u540E\uFF0C\u4F1A\u81EA\u52A8\u63D0\u4EA4\u5E76\u63A8\u9001\u8BE5\u6587\u7AE0\u3002",
                render: function(setting) {
                  setting.addToggle(function(toggle) {
                    toggle.setValue(Boolean(self.plugin.settings.autoPublishOnSave)).onChange(async function(value) {
                      self.plugin.settings.autoPublishOnSave = value;
                      await self.plugin.saveSettings();
                    });
                  });
                }
              },
              {
                name: "\u6587\u4EF6\u5939\u7F6E\u9876",
                desc: "\u5C06 Firefly \u7684\u5DE5\u4F5C\u76EE\u5F55\u56FA\u5B9A\u5230\u6587\u4EF6\u5217\u8868\u7684\u9876\u90E8\u3002",
                render: function(setting) {
                  setting.addToggle(function(toggle) {
                    toggle.setValue(self.plugin.settings.pinFolderToTop !== false).onChange(async function(value) {
                      self.plugin.settings.pinFolderToTop = value;
                      await self.plugin.saveSettings();
                      self.plugin.decorateFileExplorer();
                    });
                  });
                }
              }
            ]
          },
          {
            type: "page",
            name: "\u95EE\u9898\u6392\u67E5",
            desc: "\u67E5\u770B\u63D2\u4EF6\u8FD0\u884C\u65E5\u5FD7",
            items: [
              {
                name: "\u8FD0\u884C\u65E5\u5FD7",
                desc: "\u8BB0\u5F55\u63D2\u4EF6\u8FD0\u884C\u65F6\u7684\u4FE1\u606F\uFF0C\u7528\u4E8E\u6392\u67E5\u9519\u8BEF\u539F\u56E0\u3002",
                render: function(setting) {
                  setting.addButton(function(button) {
                    button.setButtonText("\u6253\u5F00\u65E5\u5FD7").onClick(function() {
                      void self.plugin.openLogFile();
                    });
                  });
                }
              },
              {
                name: "\u63D2\u4EF6\u76EE\u5F55",
                desc: "\u6253\u5F00 Firefly Git \u63D2\u4EF6\u6240\u5728\u7684\u672C\u5730\u76EE\u5F55\u3002",
                render: function(setting) {
                  setting.addButton(function(button) {
                    button.setButtonText("\u6253\u5F00\u76EE\u5F55").onClick(async function() {
                      try {
                        const electron = require("electron");
                        if (electron && electron.shell && typeof electron.shell.openPath === "function") {
                          const openError = await electron.shell.openPath(self.plugin.getPluginDir());
                          if (openError) new Notice2(openError);
                        } else {
                          new Notice2("\u5F53\u524D\u73AF\u5883\u65E0\u6CD5\u6253\u5F00\u63D2\u4EF6\u76EE\u5F55\u3002");
                        }
                      } catch (error) {
                        new Notice2("\u6253\u5F00\u63D2\u4EF6\u76EE\u5F55\u5931\u8D25\uFF1A" + String(error));
                      }
                    });
                  });
                }
              }
            ]
          }
        ];
        const pageOrder = ["\u901A\u7528\u8BBE\u7F6E", "\u76EE\u5F55\u6620\u5C04", "Git\u7BA1\u7406", "\u56FE\u7247\u7BA1\u7406", "\u95EE\u9898\u6392\u67E5"];
        const fixedItems = definitions.filter(function(item) {
          return item.type !== "page";
        });
        const pageItems = definitions.filter(function(item) {
          return item.type === "page";
        });
        pageItems.sort(function(a, b) {
          return pageOrder.indexOf(a.name) - pageOrder.indexOf(b.name);
        });
        return fixedItems.concat(pageItems);
      }
      refreshSettingsPage() {
        if (typeof this.update === "function") this.update();
        else this.display();
      }
      renderDirtyImageGallery(setting) {
        const self = this;
        const items = Array.isArray(self.plugin.dirtyImageItems) ? self.plugin.dirtyImageItems : [];
        setting.settingEl.empty();
        setting.settingEl.addClass("firefly-dirty-gallery-setting");
        const wrap = setting.settingEl.createDiv({ cls: "firefly-dirty-gallery-container" });
        const header = wrap.createDiv({ cls: "firefly-dirty-gallery-header" });
        header.createDiv({ text: "\u5F85\u6E05\u7406\u56FE\u7247" });
        header.createDiv({ cls: "firefly-settings-muted", text: "\u52FE\u9009\u9700\u8981\u6E05\u7406\u7684\u56FE\u7247\uFF1B\u9884\u89C8\u56FE\u6765\u81EA\u76EE\u6807\u5B58\u50A8\u3002" });
        if (!items.length) {
          wrap.createDiv({ cls: "firefly-dirty-gallery-empty", text: "\u672A\u53D1\u73B0\u53EF\u6E05\u7406\u7684\u56FE\u7247\u3002" });
          return;
        }
        const gallery = wrap.createDiv({ cls: "firefly-dirty-gallery" });
        const footer = wrap.createDiv({ cls: "firefly-dirty-gallery-footer" });
        const cleanupButton = footer.createEl("button", { cls: "mod-warning", text: "\u6E05\u7406 0 \u9879" });
        cleanupButton.type = "button";
        cleanupButton.disabled = true;
        const updateButton = function() {
          const selected = items.filter(function(item) {
            return item.selected !== false;
          });
          cleanupButton.textContent = "\u6E05\u7406 " + selected.length + " \u9879";
          cleanupButton.disabled = selected.length === 0;
        };
        items.forEach(function(item) {
          const cell = gallery.createDiv({ cls: "firefly-dirty-thumb" + (item.selected !== false ? " is-selected" : "") });
          cell.title = item.key;
          const checkbox = cell.createEl("input", { attr: { type: "checkbox" } });
          checkbox.checked = item.selected !== false;
          const img = cell.createEl("img", { attr: { src: item.url || "", alt: item.key || "\u56FE\u7247\u9884\u89C8", loading: "lazy" } });
          img.addEventListener("error", function() {
            img.remove();
            cell.createDiv({ cls: "firefly-dirty-gallery-empty", text: "\u65E0\u6CD5\u9884\u89C8" });
          });
          cell.createDiv({ cls: "firefly-dirty-thumb-name", text: item.key });
          checkbox.addEventListener("change", function(event) {
            event.stopPropagation();
            item.selected = checkbox.checked;
            cell.classList.toggle("is-selected", checkbox.checked);
            updateButton();
          });
          cell.addEventListener("click", function(event) {
            if (event.target === checkbox) return;
            item.selected = item.selected === false;
            checkbox.checked = item.selected !== false;
            cell.classList.toggle("is-selected", item.selected !== false);
            updateButton();
          });
        });
        updateButton();
        cleanupButton.addEventListener("click", function() {
          const selected = items.filter(function(item) {
            return item.selected !== false;
          });
          if (!selected.length) return;
          new DirtyImageCleanupModal(self.app, self.plugin, selected).open();
        });
      }
      createFolderNameDefinition(name, key, defaultName, description) {
        const self = this;
        return {
          name,
          desc: description || "Firefly \u6839\u76EE\u5F55\u4E0B\u7684\u6620\u5C04\u6587\u4EF6\u5939\u540D\uFF0C\u9ED8\u8BA4 " + defaultName,
          render: function(setting) {
            setting.addText(function(text) {
              const input = text.inputEl;
              let dirty = false;
              let revision = 0;
              const commit = async function() {
                if (!dirty) return;
                dirty = false;
                const submitted = ++revision;
                const value = sanitizeFolderName2(input.value, defaultName);
                try {
                  await self.plugin.saveMappingName(key, value);
                } catch (error) {
                  new Notice2("\u4FDD\u5B58\u6620\u5C04\u540D\u79F0\u5931\u8D25\uFF1A" + self.firstLine(error), 8e3);
                } finally {
                  if (submitted === revision) text.setValue(self.plugin.settings[key] || defaultName);
                  if (self.envElements) void self.updateEnvironmentStatus(false);
                }
              };
              text.setPlaceholder(defaultName).setValue(self.plugin.settings[key] || defaultName).onChange(function() {
                ++revision;
                dirty = true;
              });
              input.addEventListener("blur", commit);
              input.addEventListener("keydown", function(event) {
                if (event.key !== "Enter" || event.isComposing) return;
                event.preventDefault();
                void commit();
              });
            });
          }
        };
      }
      createImageStoreDefinitions() {
        const self = this;
        const store = normalizeImageStore2(this.plugin.settings.imageStore);
        if (store === "LOCAL") {
          if (this.plugin.settings.imageEmbedInline === true) return [];
          return [{
            name: "\u56FE\u7247\u5B58\u653E\u4F4D\u7F6E",
            desc: "\u56FE\u7247\u4F1A\u5B58\u653E\u5230\u5F53\u524D\u6587\u7AE0\u6240\u5C5E\u7684\u5185\u5BB9\u5206\u533A\u4E0B\u7684\u5B50\u76EE\u5F55\u540D",
            render: function(setting) {
              setting.addText(function(text) {
                text.setPlaceholder("images").setValue(String(self.plugin.settings.imageLocalFolder || "images")).onChange(async function(value) {
                  self.plugin.settings.imageLocalFolder = String(value || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/");
                  await self.plugin.saveSettings();
                });
              });
            }
          }];
        }
        const config = getImageConfig2(this.plugin.settings, store);
        const fields = [];
        const addField = function(name, description, placeholder, key, secret) {
          fields.push({
            name,
            desc: description,
            render: function(setting) {
              if (key === "path") {
                setting.addExtraButton(function(button) {
                  button.setIcon("book-open").setTooltip("\u67E5\u770B\u6A21\u677F\u53D8\u91CF\u8BF4\u660E\uFF08GitHub\uFF09").onClick(function() {
                    window.open(IMAGE_PATH_VARIABLES_URL, "_blank", "noopener,noreferrer");
                  });
                });
              }
              setting.addText(function(text) {
                text.setPlaceholder(placeholder).setValue(String(config[key] || ""));
                if (secret) text.inputEl.type = "password";
                text.onChange(async function(value) {
                  config[key] = value;
                  await self.plugin.saveSettings();
                });
              });
            }
          });
        };
        if (store === "CLOUDFLARE_R2") {
          addField("\u5BC6\u94A5ID", "\u60A8\u7684\u5BC6\u94A5ID", "\u8BF7\u8F93\u5165AccessKeyId", "accessKeyId", false);
          addField("\u8BBF\u95EE\u5BC6\u94A5", "\u60A8\u7684\u8BBF\u95EE\u5BC6\u94A5", "\u8BF7\u8F93\u5165SecretAccessKey", "secretAccessKey", true);
          addField("\u7AEF\u70B9", "\u60A8\u7684\u7AEF\u70B9URL", "\u8BF7\u8F93\u5165\u5B8C\u6574\u7684Endpoint URL", "endpoint", false);
          addField("\u5B58\u50A8\u6876", "\u60A8\u7684\u5B58\u50A8\u6876\u540D\u79F0", "\u8BF7\u8F93\u5165BucketName", "bucketName", false);
        } else if (store === "AWS_S3") {
          addField("\u5BC6\u94A5ID", "\u4F60\u7684\u5BC6\u94A5ID", "\u8BF7\u8F93\u5165AccessKeyId", "accessKeyId", false);
          addField("\u8BBF\u95EE\u5BC6\u94A5", "\u4F60\u7684\u8BBF\u95EE\u5BC6\u94A5", "\u8BF7\u8F93\u5165SecretAccessKey", "secretAccessKey", true);
          addField("\u533A\u57DF", "\u4F60\u7684\u533A\u57DF\u4EE3\u7801", "\u8BF7\u8F93\u5165Region", "region", false);
          addField("\u5B58\u50A8\u6876\u540D\u79F0", "\u4F60\u7684\u5B58\u50A8\u6876\u540D\u79F0", "\u8BF7\u8F93\u5165BucketName", "bucketName", false);
        } else if (store === "ALIYUN_OSS") {
          addField("\u533A\u57DF", "\u60A8\u7684\u533A\u57DF\u4EE3\u7801", "\u8BF7\u8F93\u5165Region", "region", false);
          addField("\u5BC6\u94A5ID", "\u60A8\u7684\u5BC6\u94A5ID", "\u8BF7\u8F93\u5165AccessKeyId", "accessKeyId", false);
          addField("\u8BBF\u95EE\u5BC6\u94A5", "\u60A8\u7684\u8BBF\u95EE\u5BC6\u94A5", "\u8BF7\u8F93\u5165AccessKeySecret", "accessKeySecret", true);
          addField("\u5B58\u50A8\u6876\u540D\u79F0", "\u60A8\u7684\u5B58\u50A8\u6876\u540D\u79F0", "\u8BF7\u8F93\u5165Bucket", "bucket", false);
        } else if (store === "TENCENTCLOUD_COS") {
          addField("\u533A\u57DF", "\u60A8\u7684\u533A\u57DF\u4EE3\u7801", "\u8BF7\u8F93\u5165Region", "region", false);
          addField("\u5BC6\u94A5ID", "\u60A8\u7684\u5BC6\u94A5ID", "\u8BF7\u8F93\u5165SecretId", "secretId", false);
          addField("\u8BBF\u95EE\u5BC6\u94A5", "\u60A8\u7684\u8BBF\u95EE\u5BC6\u94A5", "\u8BF7\u8F93\u5165SecretKey", "secretKey", true);
          addField("\u5B58\u50A8\u6876\u540D\u79F0", "\u60A8\u7684\u5B58\u50A8\u6876\u540D\u79F0", "\u8BF7\u8F93\u5165Bucket", "bucket", false);
        }
        addField("\u76EE\u6807\u8DEF\u5F84", "\u652F\u6301 {repo-section}\u3001{mapped-section}\u3001{folder}\u3001{filename}\u3001{year}\u3001{mon}\u3001{day}\u3001{random}", "\u8BF7\u8F93\u5165\u56FE\u7247\u5B58\u50A8\u8DEF\u5F84", "path", false);
        addField("\u81EA\u5B9A\u4E49\u57DF\u540D", "\u516C\u5F00\u8BBF\u95EE\u57DF\u540D\uFF1B\u4F1A\u901A\u8FC7\u586B\u5199\u7684\u57DF\u540D\u6765\u5BF9\u56FE\u7247\u8FDB\u884C\u8BBF\u95EE", "\u8BF7\u8F93\u5165\u516C\u5F00\u8BBF\u95EE\u57DF\u540D", "customDomainName", false);
        return fields;
      }
      renderRepositoryPath(setting) {
        const self = this;
        let repoInput = null;
        setting.addText(function(text) {
          repoInput = text.inputEl;
          text.setPlaceholder("D:/Storage/Firefly").setValue(self.plugin.settings.blogRepositoryPath).onChange(async function(value) {
            self.plugin.settings.blogRepositoryPath = value.trim();
            await self.plugin.saveSettings();
            void self.refreshRemoteOptions();
            void self.refreshBranchOptions();
            if (self.envElements) window.setTimeout(function() {
              void self.updateEnvironmentStatus(false);
            }, 350);
          });
        }).addButton(function(button) {
          button.setButtonText("\u6D4F\u89C8\u2026").onClick(async function() {
            const selected = await pickDirectory(self.plugin.settings.blogRepositoryPath);
            if (!selected) return;
            self.plugin.settings.blogRepositoryPath = selected;
            if (repoInput) repoInput.value = selected;
            await self.plugin.saveSettings();
            void self.refreshRemoteOptions();
            void self.refreshBranchOptions();
            if (self.envElements) void self.updateEnvironmentStatus(false);
          });
        });
      }
      renderEnvironmentStatus(setting) {
        const self = this;
        setting.settingEl.addClass("firefly-settings-env-item");
        setting.descEl.empty();
        setting.controlEl.empty();
        const envChecks = setting.descEl.createDiv({ cls: "firefly-env-checks" });
        const makePill = function(label) {
          const pill = envChecks.createSpan({ cls: "firefly-env-pill is-checking" });
          pill.createSpan({ cls: "firefly-env-pill-dot" });
          const textEl = pill.createSpan({ cls: "firefly-env-pill-text", text: label });
          return { pill, textEl };
        };
        const gitPill = makePill("Git CLI");
        const projectPill = makePill("Firefly \u9879\u76EE");
        const remotePill = makePill("Git \u63A8\u9001");
        const refreshButton = setting.controlEl.createEl("button", { text: "\u91CD\u65B0\u68C0\u6D4B" });
        const linkButton = setting.controlEl.createEl("button", { text: "\u68C0\u6D4B\u4E2D\u2026" });
        linkButton.disabled = true;
        const envMessage = setting.descEl.createDiv({ cls: "firefly-env-message", attr: { role: "status" } });
        const setPill = function(target, state, text, title) {
          target.pill.classList.remove("is-good", "is-bad", "is-checking", "is-idle");
          target.pill.classList.add("is-" + state);
          target.textEl.textContent = text;
          if (title) target.pill.setAttribute("title", title);
          else target.pill.removeAttribute("title");
        };
        const setMessage = function(state, text) {
          envMessage.classList.toggle("is-bad", state === "bad");
          envMessage.textContent = text;
          envMessage.hidden = !text;
        };
        this.envElements = {
          gitPill,
          projectPill,
          remotePill,
          refreshButton,
          linkButton,
          envMessage,
          setPill,
          setMessage
        };
        refreshButton.addEventListener("click", function() {
          void self.updateEnvironmentStatus(true);
        });
        linkButton.addEventListener("click", async function() {
          if (linkButton.disabled) return;
          if (!self.lastEnvironment) {
            await self.updateEnvironmentStatus();
            return;
          }
          linkButton.disabled = true;
          try {
            if (self.lastMappingMode === "remove") await self.plugin.removeDirectoryLinksWithNotice();
            else await self.plugin.saveAndEnsureLinks();
          } finally {
            await self.updateEnvironmentStatus();
          }
        });
        void this.updateEnvironmentStatus();
      }
      async updateEnvironmentStatus(forceRemote) {
        const self = this;
        const elements = this.envElements;
        if (!elements) return;
        const requestId = ++this.envRequestId;
        elements.linkButton.disabled = true;
        elements.linkButton.textContent = "\u68C0\u6D4B\u4E2D\u2026";
        elements.linkButton.classList.remove("mod-cta", "mod-warning");
        elements.setPill(elements.gitPill, "checking", "Git CLI", "\u6B63\u5728\u68C0\u6D4B\u2026");
        elements.setPill(elements.projectPill, "checking", "Firefly \u9879\u76EE", "\u6B63\u5728\u68C0\u6D4B\u2026");
        elements.setPill(elements.remotePill, "checking", "Git \u63A8\u9001", "\u6B63\u5728\u68C0\u6D4B\u2026");
        elements.setMessage("checking", "\u6B63\u5728\u68C0\u6D4B\u73AF\u5883\u2026");
        try {
          const status = await this.plugin.getEnvironmentStatus({ refreshRemote: Boolean(forceRemote) });
          if (requestId !== this.envRequestId) return;
          this.lastEnvironment = status;
          const mappingKey = this.plugin.getMappingConfigKey();
          const mappingSignature = this.plugin.settings.mappingSignature || "";
          const mappingChanged = Boolean(mappingSignature && mappingSignature !== mappingKey);
          this.lastMappingMode = mappingChanged ? "rebuild" : status.links.ready ? "remove" : "create";
          const gitVersion = String(status.git.version || "").replace(/^git version\s*/i, "").trim();
          elements.setPill(elements.gitPill, status.git.ok ? "good" : "bad", "Git CLI", status.git.ok ? gitVersion : status.git.error);
          elements.setPill(elements.projectPill, status.project.ok ? "good" : "bad", "Firefly \u9879\u76EE", status.project.ok ? "" : status.project.message);
          const remoteChecked = status.remote && status.remote.checked;
          const remoteState = !status.project.ok ? "idle" : !remoteChecked ? "checking" : status.remote.ok ? "good" : "bad";
          elements.setPill(elements.remotePill, remoteState, "Git \u63A8\u9001", !status.project.ok ? "\u9879\u76EE\u65E0\u6548\uFF0C\u672A\u68C0\u6D4B Git \u63A8\u9001" : !remoteChecked ? "\u6B63\u5728\u68C0\u6D4B\u2026" : status.remote.ok ? status.remote.remote + " \xB7 " + status.remote.branch + " \xB7 \u53EF\u63A8\u9001" : self.firstLine(status.remote.message));
          if (!status.project.ok) {
            elements.setMessage("bad", "\u535A\u5BA2\u4ED3\u5E93\u65E0\u6548\uFF1A" + status.project.message);
          } else if (!status.git.ok) {
            elements.setMessage("bad", "\u672A\u68C0\u6D4B\u5230 Git CLI\uFF0C\u8BF7\u5148\u5B89\u88C5 Git \u5E76\u786E\u4FDD\u547D\u4EE4\u884C\u53EF\u7528\u3002" + (status.links.ready ? "\u76EE\u5F55\u94FE\u63A5\u5DF2\u5C31\u7EEA\u3002" : "\u76EE\u5F55\u94FE\u63A5\u4ECD\u53EF\u521B\u5EFA\u3002"));
          } else if (!status.remote.ok) {
            elements.setMessage("info", "Git\u63A8\u9001\u5F02\u5E38\uFF1A" + self.firstLine(status.remote.message) + (status.links.ready ? "\u3002\u76EE\u5F55\u94FE\u63A5\u5DF2\u5C31\u7EEA\uFF0C\u4E0D\u5F71\u54CD\u672C\u5730\u5199\u4F5C\u3002" : "\u3002\u4ECD\u53EF\u70B9\u51FB\u53F3\u4FA7\u6309\u94AE\u5B8C\u6210\u6587\u7AE0\u6620\u5C04\u3002"));
          } else if (!status.links.ready) {
            elements.setMessage("info", "\u8BF7\u70B9\u51FB\u53F3\u4FA7\u6309\u94AE\u5B8C\u6210Firefly\u6587\u7AE0\u6620\u5C04");
          } else {
            elements.setMessage("hidden", "");
          }
          elements.linkButton.textContent = this.lastMappingMode === "remove" ? "\u5220\u9664\u6620\u5C04" : this.lastMappingMode === "rebuild" ? "\u91CD\u5EFA\u6620\u5C04" : "\u5EFA\u7ACB\u6620\u5C04";
          elements.linkButton.classList.add(this.lastMappingMode === "remove" ? "mod-warning" : "mod-cta");
          elements.linkButton.disabled = !status.project.ok;
        } catch (error) {
          if (requestId !== this.envRequestId) return;
          elements.setPill(elements.gitPill, "bad", "Git CLI", String(error));
          elements.setPill(elements.projectPill, "bad", "Firefly \u9879\u76EE", String(error));
          elements.setPill(elements.remotePill, "bad", "Git \u63A8\u9001", String(error));
          elements.setMessage("bad", "\u73AF\u5883\u68C0\u6D4B\u5931\u8D25\uFF1A" + self.firstLine(error));
          this.lastMappingMode = "create";
          elements.linkButton.textContent = "\u5EFA\u7ACB\u6620\u5C04";
          elements.linkButton.disabled = true;
        }
      }
      firstLine(value) {
        return String(value || "").split(/\r?\n/).filter(Boolean)[0] || "";
      }
      async refreshRemoteOptions() {
        const dropdown = this.remoteDropdown;
        if (!dropdown) return;
        const repositoryPath = this.plugin.settings.blogRepositoryPath.trim();
        const current = String(this.plugin.settings.remote || "origin").trim() || "origin";
        const remotes = repositoryPath ? await listGitRemotes(repositoryPath) : [];
        const options = [];
        for (const remote of remotes) {
          const shortLabel = shortenRemoteLabel(remote.url);
          options.push({ value: remote.name, label: remote.name + (shortLabel ? " - " + shortLabel : "") });
        }
        if (!options.some(function(option) {
          return option.value === current;
        })) {
          options.push({ value: current, label: current + " \xB7 \u8FDC\u7AEF\u4E0D\u5B58\u5728" });
        }
        dropdown.selectEl.empty();
        for (const option of options) dropdown.addOption(option.value, option.label);
        dropdown.setValue(current);
      }
      async refreshBranchOptions() {
        const dropdown = this.branchDropdown;
        if (!dropdown) return;
        const repositoryPath = this.plugin.settings.blogRepositoryPath.trim();
        const remote = String(this.plugin.settings.remote || "origin").trim() || "origin";
        const info = repositoryPath ? await listGitBranches(repositoryPath, remote) : { current: "", local: [], remote: [] };
        const current = String(this.plugin.settings.branch || "").trim();
        dropdown.selectEl.empty();
        dropdown.addOption("", "\u81EA\u52A8");
        const seen = /* @__PURE__ */ new Set([""]);
        for (const branch of info.local) {
          if (seen.has(branch)) continue;
          seen.add(branch);
          dropdown.addOption(branch, branch);
        }
        if (current && !seen.has(current)) dropdown.addOption(current, current + " \xB7 \u5F53\u524D\u8BBE\u7F6E");
        dropdown.setValue(current);
      }
    };
    module2.exports = FireflyGitSettingTab2;
  }
});

// src/file-explorer.cjs
var require_file_explorer = __commonJS({
  "src/file-explorer.cjs"(exports2, module2) {
    "use strict";
    function installRootSort2(view, vaultRoot, getPinnedPath) {
      const original = view.getSortedFolderItems;
      if (typeof original !== "function" || typeof view.requestSort !== "function") return;
      const sort = function(folder, ...args) {
        const items = original.call(this, folder, ...args);
        const pinnedPath = folder === vaultRoot ? getPinnedPath() : null;
        if (!pinnedPath) return items;
        const index = items.findIndex((item) => item.file?.path === pinnedPath);
        if (index <= 0) return items;
        return [items[index], ...items.slice(0, index), ...items.slice(index + 1)];
      };
      view.getSortedFolderItems = sort;
      return () => {
        if (view.getSortedFolderItems !== sort) return;
        view.getSortedFolderItems = original;
        if (getPinnedPath()) view.requestSort();
      };
    }
    module2.exports = { installRootSort: installRootSort2 };
  }
});

// src/image-store.cjs
var require_image_store = __commonJS({
  "src/image-store.cjs"(exports2, module2) {
    "use strict";
    var { requestUrl: requestUrl2 } = require("obsidian");
    var crypto = require("crypto");
    var { DEFAULT_IMAGE_OBJECT_PATH: DEFAULT_IMAGE_OBJECT_PATH2, normalizeImageStore: normalizeImageStore2, getImageConfig: getImageConfig2, trimSetting: trimSetting2 } = require_settings_model();
    var IMAGE_FILE_EXTENSION_PATTERN2 = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;
    var IMAGE_MIME_TYPES2 = {
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      gif: "image/gif",
      svg: "image/svg+xml",
      webp: "image/webp",
      bmp: "image/bmp",
      avif: "image/avif"
    };
    function normalizeEndpoint(value) {
      return trimSetting2(value).replace(/\/+$/, "");
    }
    function getImageStoreConfigError2(settings, target) {
      const store = normalizeImageStore2(target);
      const config = getImageConfig2(settings, store);
      const missing = [];
      const required = function(value, label) {
        if (!trimSetting2(value)) missing.push(label);
      };
      if (store === "CLOUDFLARE_R2") {
        required(config.accessKeyId, "\u8BBF\u95EE\u5BC6\u94A5 ID");
        required(config.secretAccessKey, "\u79D8\u5BC6\u8BBF\u95EE\u5BC6\u94A5");
        required(config.endpoint, "Endpoint");
        required(config.bucketName, "\u5B58\u50A8\u6876\u540D\u79F0");
      } else if (store === "AWS_S3") {
        required(config.accessKeyId, "\u8BBF\u95EE\u5BC6\u94A5 ID");
        required(config.secretAccessKey, "\u79D8\u5BC6\u8BBF\u95EE\u5BC6\u94A5");
        required(config.region, "\u533A\u57DF");
        required(config.bucketName, "\u5B58\u50A8\u6876\u540D\u79F0");
      } else if (store === "ALIYUN_OSS") {
        required(config.region, "\u533A\u57DF");
        required(config.accessKeyId, "\u8BBF\u95EE\u5BC6\u94A5 ID");
        required(config.accessKeySecret, "\u8BBF\u95EE\u5BC6\u94A5 Secret");
        required(config.bucket, "\u5B58\u50A8\u6876\u540D\u79F0");
      } else if (store === "TENCENTCLOUD_COS") {
        required(config.region, "\u533A\u57DF");
        required(config.bucket, "\u5B58\u50A8\u6876\u540D\u79F0");
        required(config.secretId, "SecretId");
        required(config.secretKey, "SecretKey");
      }
      return missing.length ? "\u8BF7\u586B\u5199 " + missing.join("\u3001") : "";
    }
    function pad2(value) {
      return value < 10 ? "0" + value : String(value);
    }
    function randomSegment() {
      const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
      let out = "";
      for (let index = 0; index < 20; index += 1) out += chars.charAt(Math.floor(Math.random() * chars.length));
      return out;
    }
    var IMAGE_PATH_VARIABLES = /(\{(?:year|mon|day|random|filename|repo-section|mapped-section|folder)\})/g;
    function createImageObjectKey(pathTemplate, fileName, context) {
      const now = /* @__PURE__ */ new Date();
      const sourceName = String(fileName || "image").trim() || "image";
      const vars = context || {};
      const folderName = String(vars.folder || "").trim().replace(/^\/+|\/+$/g, "");
      let template = String(pathTemplate || "").trim() || DEFAULT_IMAGE_OBJECT_PATH2;
      if (template.indexOf("{filename}") === -1 && template.indexOf("{random}") === -1) {
        template = template.replace(/\/+$/, "") + "/{filename}";
      }
      const replacements = {
        "{year}": String(now.getFullYear()),
        "{mon}": pad2(now.getMonth() + 1),
        "{day}": pad2(now.getDate()),
        "{random}": randomSegment(),
        "{filename}": sourceName,
        "{repo-section}": String(vars.repoSection || "").trim(),
        "{mapped-section}": String(vars.mappedSection || "").trim(),
        "{folder}": folderName
      };
      return template.replace(IMAGE_PATH_VARIABLES, function(match) {
        return replacements[match];
      }).replace(/\/{2,}/g, "/").replace(/^\/+/, "");
    }
    function encodeImageKeyPath(key) {
      return String(key || "").split("/").map(function(segment) {
        return encodeURIComponent(segment);
      }).join("/");
    }
    function buildCustomImageUrl(customDomainName, key) {
      const host = String(customDomainName || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
      if (!host) return "";
      return "https://" + host + "/" + encodeImageKeyPath(key);
    }
    function resolveImagePublicUrl(uploadUrl, customDomainName, key) {
      return buildCustomImageUrl(customDomainName, key) || uploadUrl;
    }
    function buildImageObjectPublicUrl2(target, config, key) {
      let uploadUrl = "";
      if (target === "CLOUDFLARE_R2") {
        const endpoint = normalizeEndpoint(config.endpoint);
        uploadUrl = endpoint + "/" + config.bucketName + "/" + encodeImageKeyPath(key);
      } else if (target === "AWS_S3") {
        uploadUrl = "https://" + config.bucketName + ".s3." + config.region + ".amazonaws.com/" + encodeImageKeyPath(key);
      } else if (target === "ALIYUN_OSS") {
        uploadUrl = "https://" + config.bucket + "." + config.region + ".aliyuncs.com/" + encodeURI(key).replace(/#/g, "%23");
      } else if (target === "TENCENTCLOUD_COS") {
        uploadUrl = "https://" + config.bucket + ".cos." + config.region + ".myqcloud.com/" + encodeImageKeyPath(key);
      }
      return resolveImagePublicUrl(uploadUrl, config.customDomainName, key);
    }
    function getImageContentType2(file) {
      const type = String(file && file.type || "").toLowerCase();
      if (type.indexOf("image/") === 0) return type;
      const extension = String(file && file.name || "").split(".").pop().toLowerCase();
      return IMAGE_MIME_TYPES2[extension] || "application/octet-stream";
    }
    function sha256Hex(data) {
      return crypto.createHash("sha256").update(data).digest("hex");
    }
    function hmacSha256(key, data) {
      return crypto.createHmac("sha256", key).update(data).digest();
    }
    function signAwsV4Request(options) {
      const method = String(options.method || "PUT").toUpperCase();
      const url = new URL(options.url);
      const payloadHash = sha256Hex(options.body);
      const amzDate = (/* @__PURE__ */ new Date()).toISOString().replace(/[:-]|\.\d{3}/g, "");
      const dateStamp = amzDate.slice(0, 8);
      const normalized = {};
      Object.keys(options.headers || {}).forEach(function(name) {
        const value = options.headers[name];
        if (value === void 0 || value === null || String(value) === "") return;
        normalized[String(name).toLowerCase()] = String(value).trim().replace(/\s+/g, " ");
      });
      normalized.host = url.host;
      normalized["x-amz-content-sha256"] = payloadHash;
      normalized["x-amz-date"] = amzDate;
      const sortedNames = Object.keys(normalized).sort();
      const canonicalHeaders = sortedNames.map(function(name) {
        return name + ":" + normalized[name] + "\n";
      }).join("");
      const canonicalRequest = [
        method,
        url.pathname || "/",
        url.search ? url.search.slice(1) : "",
        canonicalHeaders,
        sortedNames.join(";"),
        payloadHash
      ].join("\n");
      const scope = dateStamp + "/" + options.region + "/" + options.service + "/aws4_request";
      const stringToSign = "AWS4-HMAC-SHA256\n" + amzDate + "\n" + scope + "\n" + sha256Hex(canonicalRequest);
      const kDate = hmacSha256("AWS4" + options.secretAccessKey, dateStamp);
      const kRegion = hmacSha256(kDate, options.region);
      const kService = hmacSha256(kRegion, options.service);
      const kSigning = hmacSha256(kService, "aws4_request");
      const signature = crypto.createHmac("sha256", kSigning).update(stringToSign).digest("hex");
      return Object.assign({}, options.headers || {}, {
        "x-amz-content-sha256": payloadHash,
        "x-amz-date": amzDate,
        "Authorization": "AWS4-HMAC-SHA256 Credential=" + options.accessKeyId + "/" + scope + ", SignedHeaders=" + sortedNames.join(";") + ", Signature=" + signature
      });
    }
    async function uploadImageToS3Compatible(target, config, file, key, arrayBuffer, buffer) {
      const { accessKeyId, secretAccessKey, region, baseUrl } = resolveS3CompatibleConfig(target, config);
      const url = baseUrl + "/" + encodeImageKeyPath(key);
      const headers = signAwsV4Request({
        method: "PUT",
        url,
        region,
        service: "s3",
        accessKeyId,
        secretAccessKey,
        headers: { "Content-Type": getImageContentType2(file) },
        body: buffer
      });
      const response = await requestUrl2({ url, method: "PUT", headers, body: arrayBuffer, throw: false });
      if (response.status < 200 || response.status >= 300) {
        throw new Error("\u56FE\u5E8A\u4E0A\u4F20\u5931\u8D25 (" + response.status + "): " + (response.text || "no response body"));
      }
      return resolveImagePublicUrl(url, config.customDomainName, key);
    }
    async function uploadImageToAliyunOss(config, file, key, arrayBuffer, buffer) {
      const region = trimSetting2(config.region);
      const accessKeyId = trimSetting2(config.accessKeyId);
      const accessKeySecret = trimSetting2(config.accessKeySecret);
      const bucket = trimSetting2(config.bucket);
      if (!region || !accessKeyId || !accessKeySecret || !bucket) throw new Error("\u963F\u91CC\u4E91 OSS \u53C2\u6570\u4E0D\u5B8C\u6574");
      const contentType = getImageContentType2(file);
      const contentMd5 = crypto.createHash("md5").update(buffer).digest("base64");
      const date = (/* @__PURE__ */ new Date()).toUTCString();
      const stringToSign = ["PUT", contentMd5, contentType, date, "/" + bucket + "/" + key].join("\n");
      const signature = crypto.createHmac("sha1", accessKeySecret).update(stringToSign).digest("base64");
      const url = "https://" + bucket + "." + region + ".aliyuncs.com/" + encodeURI(key).replace(/#/g, "%23");
      const response = await requestUrl2({
        url,
        method: "PUT",
        headers: {
          "Authorization": "OSS " + accessKeyId + ":" + signature,
          "Content-Type": contentType,
          "Content-MD5": contentMd5,
          "Date": date
        },
        body: arrayBuffer,
        throw: false
      });
      if (response.status < 200 || response.status >= 300) {
        throw new Error("\u56FE\u5E8A\u4E0A\u4F20\u5931\u8D25 (" + response.status + "): " + (response.text || "no response body"));
      }
      return resolveImagePublicUrl(url, config.customDomainName, key);
    }
    function buildCosAuthorization(secretId, secretKey, host, key, method) {
      const now = Math.floor(Date.now() / 1e3);
      const keyTime = now + ";" + (now + 600);
      const signKey = crypto.createHmac("sha1", secretKey).update(keyTime).digest("hex");
      const headerList = "host";
      const hostLine = "host=" + encodeURIComponent(host).toLowerCase();
      const verb = String(method || "put").toLowerCase();
      const canonicalKey = "/" + String(key || "").replace(/^\/+/, "");
      const httpString = verb + "\n" + canonicalKey + "\n\n" + hostLine + "\n";
      const stringToSign = "sha1\n" + keyTime + "\n" + crypto.createHash("sha1").update(httpString).digest("hex") + "\n";
      const signature = crypto.createHmac("sha1", signKey).update(stringToSign).digest("hex");
      return "q-sign-algorithm=sha1&q-ak=" + secretId + "&q-sign-time=" + keyTime + "&q-key-time=" + keyTime + "&q-header-list=" + headerList + "&q-url-param-list=&q-signature=" + signature;
    }
    async function uploadImageToTencentCos(config, file, key, arrayBuffer, buffer) {
      const region = trimSetting2(config.region);
      const bucket = trimSetting2(config.bucket);
      const secretId = trimSetting2(config.secretId);
      const secretKey = trimSetting2(config.secretKey);
      if (!region || !bucket || !secretId || !secretKey) throw new Error("\u817E\u8BAF\u4E91 COS \u53C2\u6570\u4E0D\u5B8C\u6574");
      const host = bucket + ".cos." + region + ".myqcloud.com";
      const url = "https://" + host + "/" + encodeImageKeyPath(key);
      const authorization = buildCosAuthorization(secretId, secretKey, host, key);
      const response = await requestUrl2({
        url,
        method: "PUT",
        headers: { "Authorization": authorization, "Content-Type": getImageContentType2(file) },
        body: arrayBuffer,
        throw: false
      });
      if (response.status < 200 || response.status >= 300) {
        throw new Error("\u56FE\u5E8A\u4E0A\u4F20\u5931\u8D25 (" + response.status + "): " + (response.text || "no response body"));
      }
      return resolveImagePublicUrl(url, config.customDomainName, key);
    }
    function decodeXmlEntities(value) {
      return String(value || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-fA-F]+);/g, function(match, hex) {
        return String.fromCharCode(parseInt(hex, 16));
      }).replace(/&#(\d+);/g, function(match, dec) {
        return String.fromCharCode(parseInt(dec, 10));
      }).replace(/&amp;/g, "&");
    }
    function parseXmlTagValues(xml, tag) {
      const values = [];
      const pattern = new RegExp("<" + tag + ">([\\s\\S]*?)</" + tag + ">", "g");
      let match;
      const text = String(xml || "");
      while (match = pattern.exec(text)) values.push(decodeXmlEntities(match[1]));
      return values;
    }
    function parseXmlTagValue(xml, tag) {
      const values = parseXmlTagValues(xml, tag);
      return values.length ? values[0] : "";
    }
    function escapeRegex(value) {
      const special = "\\^$.*+?()[]{}|";
      return String(value || "").split("").map(function(ch) {
        return special.indexOf(ch) === -1 ? ch : "\\" + ch;
      }).join("");
    }
    function getImagePathStaticPrefix(pathTemplate) {
      const template = String(pathTemplate || DEFAULT_IMAGE_OBJECT_PATH2).replace(/\\/g, "/").replace(/^\/+/, "");
      const firstVariable = template.search(/\{/);
      if (firstVariable === -1) return template.replace(/\/[^/]*$/, "").replace(/\/+$/, "");
      return template.slice(0, firstVariable).replace(/\/+$/, "");
    }
    function buildImagePathMatcher(pathTemplate) {
      let template = String(pathTemplate || DEFAULT_IMAGE_OBJECT_PATH2).replace(/\\/g, "/").replace(/^\/+/, "");
      if (template.indexOf("{filename}") === -1 && template.indexOf("{random}") === -1) {
        template = template.replace(/\/+$/, "") + "/{filename}";
      }
      const parts = template.split(IMAGE_PATH_VARIABLES);
      let pattern = "";
      parts.forEach(function(part) {
        if (!part) return;
        if (part === "{filename}") pattern += "[^/]+";
        else if (part === "{folder}") pattern += ".*?";
        else if (part === "{repo-section}" || part === "{mapped-section}") pattern += "[^/]+";
        else if (part === "{year}" || part === "{mon}" || part === "{day}") pattern += "\\d+";
        else if (part === "{random}") pattern += "[A-Za-z0-9]+";
        else pattern += escapeRegex(part);
      });
      pattern = pattern.replace(/\/\.\*\?\//g, "/(?:.*?/)?");
      return new RegExp("^" + pattern + "$");
    }
    function resolveS3CompatibleConfig(target, config) {
      const bucket = trimSetting2(config.bucketName);
      const accessKeyId = trimSetting2(config.accessKeyId);
      const secretAccessKey = trimSetting2(config.secretAccessKey);
      if (!bucket || !accessKeyId || !secretAccessKey) throw new Error("\u5BF9\u8C61\u5B58\u50A8\u53C2\u6570\u4E0D\u5B8C\u6574");
      if (target === "CLOUDFLARE_R2") {
        const endpoint = normalizeEndpoint(config.endpoint);
        if (!endpoint) throw new Error("R2 Endpoint \u672A\u914D\u7F6E");
        return { bucket, accessKeyId, secretAccessKey, region: "auto", baseUrl: endpoint + "/" + bucket };
      }
      const region = trimSetting2(config.region) || "us-east-1";
      return { bucket, accessKeyId, secretAccessKey, region, baseUrl: "https://" + bucket + ".s3." + region + ".amazonaws.com" };
    }
    function buildListPrefix(config) {
      const prefix = getImagePathStaticPrefix(config && config.path);
      return prefix ? prefix.replace(/\/+$/, "") + "/" : "";
    }
    async function listS3CompatibleImageObjects(target, config) {
      const resolved = resolveS3CompatibleConfig(target, config);
      const matcher = buildImagePathMatcher(config && config.path);
      const prefix = buildListPrefix(config);
      const keys = [];
      let continuationToken = "";
      for (let page = 0; page < 500; page += 1) {
        const params = ["list-type=2", "max-keys=1000"];
        if (prefix) params.push("prefix=" + encodeURIComponent(prefix));
        if (continuationToken) params.push("continuation-token=" + encodeURIComponent(continuationToken));
        params.sort();
        const url = resolved.baseUrl.replace(/\/+$/, "") + "/?" + params.join("&");
        const headers = signAwsV4Request({
          method: "GET",
          url,
          region: resolved.region,
          service: "s3",
          accessKeyId: resolved.accessKeyId,
          secretAccessKey: resolved.secretAccessKey,
          headers: {},
          body: Buffer.alloc(0)
        });
        const response = await requestUrl2({ url, method: "GET", headers, throw: false });
        if (response.status < 200 || response.status >= 300) {
          throw new Error("\u5217\u4E3E\u56FE\u5E8A\u5BF9\u8C61\u5931\u8D25 (" + response.status + "): " + String(response.text || "no response body").slice(0, 220));
        }
        const text = response.text || "";
        parseXmlTagValues(text, "Key").forEach(function(key) {
          if (IMAGE_FILE_EXTENSION_PATTERN2.test(key) && matcher.test(key)) keys.push(key);
        });
        const truncated = parseXmlTagValue(text, "IsTruncated").toLowerCase() === "true";
        continuationToken = parseXmlTagValue(text, "NextContinuationToken");
        if (!truncated || !continuationToken) break;
      }
      return Array.from(new Set(keys));
    }
    async function listOssImageObjects(config) {
      const region = trimSetting2(config.region);
      const bucket = trimSetting2(config.bucket);
      const accessKeyId = trimSetting2(config.accessKeyId);
      const accessKeySecret = trimSetting2(config.accessKeySecret);
      if (!region || !bucket || !accessKeyId || !accessKeySecret) throw new Error("\u963F\u91CC\u4E91 OSS \u53C2\u6570\u4E0D\u5B8C\u6574");
      const matcher = buildImagePathMatcher(config && config.path);
      const prefix = buildListPrefix(config);
      const keys = [];
      let marker = "";
      for (let page = 0; page < 500; page += 1) {
        const params = ["max-keys=1000"];
        if (prefix) params.push("prefix=" + encodeURIComponent(prefix));
        if (marker) params.push("marker=" + encodeURIComponent(marker));
        const url = "https://" + bucket + "." + region + ".aliyuncs.com/?" + params.join("&");
        const date = (/* @__PURE__ */ new Date()).toUTCString();
        const stringToSign = ["GET", "", "", date, "/" + bucket + "/"].join("\n");
        const signature = crypto.createHmac("sha1", accessKeySecret).update(stringToSign).digest("base64");
        const response = await requestUrl2({
          url,
          method: "GET",
          headers: { "Authorization": "OSS " + accessKeyId + ":" + signature, "Date": date },
          throw: false
        });
        if (response.status < 200 || response.status >= 300) {
          throw new Error("\u5217\u4E3E OSS \u5BF9\u8C61\u5931\u8D25 (" + response.status + "): " + String(response.text || "no response body").slice(0, 220));
        }
        const text = response.text || "";
        const pageKeys = parseXmlTagValues(text, "Key");
        pageKeys.forEach(function(key) {
          if (IMAGE_FILE_EXTENSION_PATTERN2.test(key) && matcher.test(key)) keys.push(key);
        });
        const truncated = parseXmlTagValue(text, "IsTruncated").toLowerCase() === "true";
        marker = parseXmlTagValue(text, "NextMarker") || (pageKeys.length ? pageKeys[pageKeys.length - 1] : "");
        if (!truncated || !marker) break;
      }
      return Array.from(new Set(keys));
    }
    async function listCosImageObjects(config) {
      const region = trimSetting2(config.region);
      const bucket = trimSetting2(config.bucket);
      const secretId = trimSetting2(config.secretId);
      const secretKey = trimSetting2(config.secretKey);
      if (!region || !bucket || !secretId || !secretKey) throw new Error("\u817E\u8BAF\u4E91 COS \u53C2\u6570\u4E0D\u5B8C\u6574");
      const host = bucket + ".cos." + region + ".myqcloud.com";
      const matcher = buildImagePathMatcher(config && config.path);
      const prefix = buildListPrefix(config);
      const keys = [];
      let marker = "";
      for (let page = 0; page < 500; page += 1) {
        const params = ["max-keys=1000"];
        if (prefix) params.push("prefix=" + encodeURIComponent(prefix));
        if (marker) params.push("marker=" + encodeURIComponent(marker));
        const url = "https://" + host + "/?" + params.join("&");
        const authorization = buildCosAuthorization(secretId, secretKey, host, "", "get");
        const response = await requestUrl2({ url, method: "GET", headers: { "Authorization": authorization }, throw: false });
        if (response.status < 200 || response.status >= 300) {
          throw new Error("\u5217\u4E3E COS \u5BF9\u8C61\u5931\u8D25 (" + response.status + "): " + String(response.text || "no response body").slice(0, 220));
        }
        const text = response.text || "";
        const pageKeys = parseXmlTagValues(text, "Key");
        pageKeys.forEach(function(key) {
          if (IMAGE_FILE_EXTENSION_PATTERN2.test(key) && matcher.test(key)) keys.push(key);
        });
        const truncated = parseXmlTagValue(text, "IsTruncated").toLowerCase() === "true";
        marker = parseXmlTagValue(text, "NextMarker") || (pageKeys.length ? pageKeys[pageKeys.length - 1] : "");
        if (!truncated || !marker) break;
      }
      return Array.from(new Set(keys));
    }
    async function listRemoteImageObjects2(target, config) {
      if (target === "CLOUDFLARE_R2" || target === "AWS_S3") return listS3CompatibleImageObjects(target, config);
      if (target === "ALIYUN_OSS") return listOssImageObjects(config);
      if (target === "TENCENTCLOUD_COS") return listCosImageObjects(config);
      throw new Error("\u5F53\u524D\u76EE\u6807\u5B58\u50A8\u4E0D\u652F\u6301\u810F\u56FE\u7247\u68C0\u67E5");
    }
    async function deleteS3CompatibleImageObject(target, config, key) {
      const resolved = resolveS3CompatibleConfig(target, config);
      const url = resolved.baseUrl.replace(/\/+$/, "") + "/" + encodeImageKeyPath(key);
      const headers = signAwsV4Request({
        method: "DELETE",
        url,
        region: resolved.region,
        service: "s3",
        accessKeyId: resolved.accessKeyId,
        secretAccessKey: resolved.secretAccessKey,
        headers: {},
        body: Buffer.alloc(0)
      });
      const response = await requestUrl2({ url, method: "DELETE", headers, throw: false });
      if (response.status < 200 || response.status >= 300) throw new Error("\u5220\u9664\u5BF9\u8C61\u5931\u8D25 (" + response.status + ")");
    }
    async function deleteOssImageObject(config, key) {
      const region = trimSetting2(config.region);
      const bucket = trimSetting2(config.bucket);
      const accessKeyId = trimSetting2(config.accessKeyId);
      const accessKeySecret = trimSetting2(config.accessKeySecret);
      if (!region || !bucket || !accessKeyId || !accessKeySecret) throw new Error("\u963F\u91CC\u4E91 OSS \u53C2\u6570\u4E0D\u5B8C\u6574");
      const url = "https://" + bucket + "." + region + ".aliyuncs.com/" + encodeImageKeyPath(key);
      const date = (/* @__PURE__ */ new Date()).toUTCString();
      const stringToSign = ["DELETE", "", "", date, "/" + bucket + "/" + key].join("\n");
      const signature = crypto.createHmac("sha1", accessKeySecret).update(stringToSign).digest("base64");
      const response = await requestUrl2({
        url,
        method: "DELETE",
        headers: { "Authorization": "OSS " + accessKeyId + ":" + signature, "Date": date },
        throw: false
      });
      if (response.status < 200 || response.status >= 300) throw new Error("\u5220\u9664 OSS \u5BF9\u8C61\u5931\u8D25 (" + response.status + ")");
    }
    async function deleteCosImageObject(config, key) {
      const region = trimSetting2(config.region);
      const bucket = trimSetting2(config.bucket);
      const secretId = trimSetting2(config.secretId);
      const secretKey = trimSetting2(config.secretKey);
      if (!region || !bucket || !secretId || !secretKey) throw new Error("\u817E\u8BAF\u4E91 COS \u53C2\u6570\u4E0D\u5B8C\u6574");
      const host = bucket + ".cos." + region + ".myqcloud.com";
      const url = "https://" + host + "/" + encodeImageKeyPath(key);
      const authorization = buildCosAuthorization(secretId, secretKey, host, key, "delete");
      const response = await requestUrl2({ url, method: "DELETE", headers: { "Authorization": authorization }, throw: false });
      if (response.status < 200 || response.status >= 300) throw new Error("\u5220\u9664 COS \u5BF9\u8C61\u5931\u8D25 (" + response.status + ")");
    }
    async function deleteRemoteImageObject2(target, config, key) {
      if (target === "CLOUDFLARE_R2" || target === "AWS_S3") return deleteS3CompatibleImageObject(target, config, key);
      if (target === "ALIYUN_OSS") return deleteOssImageObject(config, key);
      if (target === "TENCENTCLOUD_COS") return deleteCosImageObject(config, key);
      throw new Error("\u5F53\u524D\u76EE\u6807\u5B58\u50A8\u4E0D\u652F\u6301\u5220\u9664\u56FE\u7247");
    }
    async function uploadImage2(file, target, config, pathContext) {
      const key = createImageObjectKey(config.path, file && file.name ? file.name : "image", pathContext);
      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (target === "CLOUDFLARE_R2" || target === "AWS_S3") {
        return uploadImageToS3Compatible(target, config, file, key, arrayBuffer, buffer);
      }
      if (target === "ALIYUN_OSS") return uploadImageToAliyunOss(config, file, key, arrayBuffer, buffer);
      if (target === "TENCENTCLOUD_COS") return uploadImageToTencentCos(config, file, key, arrayBuffer, buffer);
      throw new Error("\u672A\u77E5\u7684\u76EE\u6807\u5B58\u50A8");
    }
    module2.exports = {
      IMAGE_FILE_EXTENSION_PATTERN: IMAGE_FILE_EXTENSION_PATTERN2,
      IMAGE_MIME_TYPES: IMAGE_MIME_TYPES2,
      getImageStoreConfigError: getImageStoreConfigError2,
      buildImageObjectPublicUrl: buildImageObjectPublicUrl2,
      getImageContentType: getImageContentType2,
      listRemoteImageObjects: listRemoteImageObjects2,
      deleteRemoteImageObject: deleteRemoteImageObject2,
      uploadImage: uploadImage2
    };
  }
});

// src/plugin.cjs
var {
  Plugin,
  ItemView,
  Modal,
  Notice,
  setIcon,
  addIcon,
  requestUrl
} = require("obsidian");
var { execFile } = require("child_process");
var { promisify } = require("util");
var {
  runGit,
  gitErrorMessage,
  detectGitCli,
  detectRemotePush,
  assertGitRepository,
  getPathDiff,
  getGitStatuses,
  commitAndPush,
  pathExists
} = require_git_core();
var FireflyGitSettingTab = require_settings_tab();
var { installRootSort } = require_file_explorer();
var {
  DEFAULT_IMAGE_OBJECT_PATH,
  DEFAULT_SETTINGS,
  DEFAULT_FIREFLY_VAULT_ROOT,
  normalizeImageStore,
  getImageConfig,
  trimSetting,
  sanitizeFolderName
} = require_settings_model();
var {
  IMAGE_FILE_EXTENSION_PATTERN,
  IMAGE_MIME_TYPES,
  getImageStoreConfigError,
  buildImageObjectPublicUrl,
  getImageContentType,
  listRemoteImageObjects,
  deleteRemoteImageObject,
  uploadImage
} = require_image_store();
var path = require("path");
var fs = require("fs").promises;
var fsNative = require("fs");
var { StateField, StateEffect } = require("@codemirror/state");
var trackImageRange = StateEffect.define();
var imageRanges = StateField.define({
  create: () => /* @__PURE__ */ new Map(),
  update(ranges, transaction) {
    if (!ranges.size && !transaction.effects.length) return ranges;
    const next = /* @__PURE__ */ new Map();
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
  }
});
var execFileAsync = promisify(execFile);
var VIEW_TYPE = "firefly-git-view";
var MAX_LOG_BYTES = 256 * 1024;
var MAX_LOG_BACKUPS = 2;
var CUSTOM_ICON_FILENAME = "firefly-obsidian-gray.svg";
function normalizeImagePathForCompare(value) {
  let raw = String(value || "").trim();
  if (!raw) return "";
  if (/^\/\//.test(raw)) raw = "https:" + raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      raw = new URL(raw).pathname;
    } catch (error) {
      raw = raw.replace(/^https?:\/\/[^/]+/i, "");
    }
  } else {
    raw = raw.split(/[?#]/)[0];
  }
  try {
    raw = decodeURIComponent(raw);
  } catch (error) {
  }
  return raw.replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/^\/+|\/+$/g, "");
}
function collectMarkdownFiles(dir) {
  const files = [];
  if (!fsNative.existsSync(dir)) return files;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fsNative.readdirSync(current, { withFileTypes: true });
    } catch (error) {
      continue;
    }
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
  if (!fsNative.existsSync(contentRoot)) throw new Error("\u672A\u627E\u5230\u535A\u5BA2\u5185\u5BB9\u76EE\u5F55\uFF1Asrc/content");
  const references = /* @__PURE__ */ new Set();
  const addReference = function(value) {
    const normalized = normalizeImagePathForCompare(value);
    if (!normalized) return;
    references.add(normalized);
    const segments = normalized.split("/");
    for (let index = 1; index < segments.length; index += 1) references.add(segments.slice(index).join("/"));
  };
  const urlPattern = /https?:\/\/[^\s)"'<>\]]+/gi;
  for (const file of collectMarkdownFiles(contentRoot)) {
    let text = "";
    try {
      text = fsNative.readFileSync(file, "utf8");
    } catch (error) {
      continue;
    }
    let match;
    urlPattern.lastIndex = 0;
    while (match = urlPattern.exec(text)) addReference(match[0]);
  }
  return references;
}
function makeWebImageFile(url, arrayBuffer) {
  const parsed = new URL(url);
  let name = decodeURIComponent((parsed.pathname.split("/").pop() || "image").replace(/\+/g, " "));
  if (!/\.[a-zA-Z0-9]+$/.test(name)) name += ".png";
  return {
    name,
    type: IMAGE_MIME_TYPES[name.split(".").pop().toLowerCase()] || "image/png",
    size: arrayBuffer.byteLength,
    arrayBuffer: async function() {
      return arrayBuffer;
    }
  };
}
function collectWebImageUrls(dataTransfer) {
  const urls = [];
  const add = function(value) {
    const raw = String(value || "").trim();
    if (!/^https?:\/\//i.test(raw)) return;
    if (urls.indexOf(raw) === -1) urls.push(raw);
  };
  try {
    const html = dataTransfer && dataTransfer.getData ? dataTransfer.getData("text/html") : "";
    const imageRegex = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
    let match;
    while (match = imageRegex.exec(html)) add(match[1]);
  } catch (error) {
  }
  try {
    const text = dataTransfer && dataTransfer.getData ? dataTransfer.getData("text/plain") : "";
    const urlRegex = /https?:\/\/[^\s<>"']+\.(?:png|jpe?g|gif|webp|svg|avif|bmp)(?:\?[^\s<>"']*)?/gi;
    let match;
    while (match = urlRegex.exec(text)) add(match[0]);
  } catch (error) {
  }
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
  const seen = /* @__PURE__ */ new Set();
  const add = function(file) {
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
  if (!error) return "\u672A\u77E5\u9519\u8BEF";
  return String(error.message || error);
}
var FIREFLY_SECTIONS = [
  { key: "posts", folder: "Posts", label: "\u6587\u7AE0", repoSub: "src/content/posts", settingKey: "folderPosts" },
  { key: "dynamic", folder: "Dynamic", label: "\u52A8\u6001", repoSub: "src/content/dynamic", settingKey: "folderDynamic" },
  { key: "projects", folder: "Projects", label: "\u9879\u76EE", repoSub: "src/content/projects", settingKey: "folderProjects" },
  { key: "gallery", folder: "Gallery", label: "\u76F8\u518C", repoSub: "public/gallery", settingKey: "folderGallery" }
];
function buildSections(settings) {
  const used = /* @__PURE__ */ new Set();
  return FIREFLY_SECTIONS.map(function(section) {
    const base = sanitizeFolderName(settings && settings[section.settingKey], section.folder);
    let folder = base;
    let suffix = 2;
    while (used.has(folder.toLowerCase())) {
      folder = base + suffix;
      suffix += 1;
    }
    used.add(folder.toLowerCase());
    return Object.assign({}, section, { folder });
  });
}
function normalizeSlashes(value) {
  return String(value || "").replace(/\\/g, "/");
}
function vaultPathKey(value) {
  const normalized = normalizeSlashes(value);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}
function trimLogFile(file) {
  try {
    const stat = fsNative.statSync(file);
    if (stat.size <= MAX_LOG_BYTES) return;
    const contents = fsNative.readFileSync(file);
    const notice = "[\u65E5\u5FD7\u5DF2\u622A\u65AD\uFF0C\u4EC5\u4FDD\u7559\u6700\u8FD1 " + Math.round(MAX_LOG_BYTES / 1024) + "KB]\n";
    fsNative.writeFileSync(file, notice + contents.slice(contents.length - MAX_LOG_BYTES).toString("utf8"), "utf8");
  } catch (error) {
  }
}
function rotateLogFile(file) {
  for (let index = MAX_LOG_BACKUPS + 1; index <= 10; index += 1) {
    const extra = file + "." + index;
    try {
      if (fsNative.existsSync(extra)) fsNative.unlinkSync(extra);
    } catch (error) {
    }
  }
  try {
    const oldest = file + "." + MAX_LOG_BACKUPS;
    if (fsNative.existsSync(oldest)) fsNative.unlinkSync(oldest);
  } catch (error) {
  }
  for (let index = MAX_LOG_BACKUPS - 1; index >= 1; index -= 1) {
    const from = file + "." + index;
    const to = file + "." + (index + 1);
    try {
      if (fsNative.existsSync(from)) fsNative.renameSync(from, to);
    } catch (error) {
    }
  }
  try {
    fsNative.renameSync(file, file + ".1");
  } catch (error) {
  }
}
function isManagedVaultPath(vaultPath, sections, rootName) {
  const p = vaultPathKey(vaultPath);
  const root = sanitizeFolderName(rootName, DEFAULT_FIREFLY_VAULT_ROOT);
  for (const section of sections || FIREFLY_SECTIONS) {
    if (p.startsWith(vaultPathKey(root + "/" + section.folder + "/"))) return true;
  }
  return false;
}
function sectionForVaultPath(vaultPath, sections, rootName) {
  const p = vaultPathKey(vaultPath);
  const root = sanitizeFolderName(rootName, DEFAULT_FIREFLY_VAULT_ROOT);
  for (const section of sections || FIREFLY_SECTIONS) {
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
    } catch (error) {
    }
    try {
      const variablesText = await fs.readFile(path.join(repositoryPath, "src/styles/variables.styl"), "utf8");
      const primaryValues = Array.from(variablesText.matchAll(/--primary\s*:\s*([^;\n]+)/g)).map(function(item) {
        return item[1].trim();
      });
      if (primaryValues[0]) {
        lightPrimary = primaryValues[0];
        readVariables = true;
      }
      if (primaryValues[1]) darkPrimary = primaryValues[1];
    } catch (error) {
    }
  }
  const fillHue = function(value) {
    return String(value || "").replace(/var\(--hue\)/g, String(hue)).trim();
  };
  return {
    hue,
    lightPrimary: fillHue(lightPrimary),
    darkPrimary: fillHue(darkPrimary),
    readSiteConfig,
    readVariables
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
  if (!repositoryPath) throw new Error("\u535A\u5BA2\u4ED3\u5E93\u8DEF\u5F84\u4E3A\u7A7A");
  let stat = null;
  try {
    stat = await fs.stat(repositoryPath);
  } catch (error) {
    throw new Error("\u8DEF\u5F84\u4E0D\u5B58\u5728\uFF1A" + repositoryPath);
  }
  if (!stat.isDirectory()) throw new Error("\u4E0D\u662F\u6587\u4EF6\u5939\uFF1A" + repositoryPath);
  const missing = [];
  const required = ["package.json", "src/content/posts", "src/content.config.ts"];
  for (const rel of required) {
    if (!await pathExists(path.join(repositoryPath, rel))) missing.push(rel);
  }
  if (missing.length > 0) throw new Error("\u7F3A\u5C11 Firefly \u9879\u76EE\u6807\u5FD7\uFF1A" + missing.join("\u3001"));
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
  if (!stat.isSymbolicLink()) throw new Error("\u4E0D\u662F\u76EE\u5F55\u94FE\u63A5\uFF0C\u62D2\u7EDD\u5220\u9664\uFF1A" + linkPath);
  await fs.unlink(linkPath);
  return true;
}
async function createJunction(linkPath, targetPath, replace = true) {
  await fs.mkdir(path.dirname(linkPath), { recursive: true });
  const stat = await lstatOrNull(linkPath);
  if (stat) {
    if (!stat.isSymbolicLink()) throw new Error("\u76EE\u6807\u5DF2\u5B58\u5728\u4E14\u4E0D\u662F\u76EE\u5F55\u94FE\u63A5\uFF1A" + linkPath);
    const current = await readJunctionTarget(linkPath);
    if (current && current.toLowerCase() === path.resolve(targetPath).toLowerCase()) return "exists";
    if (!replace) throw new Error("\u76EE\u6807\u540D\u79F0\u5DF2\u88AB\u5176\u4ED6\u76EE\u5F55\u94FE\u63A5\u5360\u7528\uFF1A" + linkPath);
    await removeJunction(linkPath);
  }
  await fs.symlink(path.resolve(targetPath), linkPath, "junction");
  return "created";
}
async function cleanupStaleSectionLinks(root, repositoryPath, sections) {
  const wanted = new Set(sections.map(function(section) {
    return section.folder.toLowerCase();
  }));
  const allowedTargets = new Set(sections.map(function(section) {
    return path.resolve(path.join(repositoryPath, section.repoSub)).toLowerCase();
  }));
  let entries = [];
  try {
    entries = await fs.readdir(root);
  } catch (error) {
    return;
  }
  for (const name of entries) {
    if (wanted.has(name.toLowerCase())) continue;
    const linkPath = path.join(root, name);
    const stat = await lstatOrNull(linkPath);
    if (!stat || !stat.isSymbolicLink()) continue;
    const target = (await readJunctionTarget(linkPath)).toLowerCase();
    if (!target || !allowedTargets.has(target)) continue;
    try {
      await removeJunction(linkPath);
    } catch (error) {
    }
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
      results.push({ section: section.folder, action, linkPath, targetPath });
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
      rootMessage = displayRoot + " \u8DEF\u5F84\u4E0D\u662F\u666E\u901A\u6587\u4EF6\u5939\uFF0C\u5DF2\u4FDD\u7559";
    } else {
      try {
        const entries = await fs.readdir(root);
        if (entries.length === 0) {
          await fs.rmdir(root);
          rootRemoved = true;
        } else {
          rootMessage = displayRoot + " \u6587\u4EF6\u5939\u5185\u8FD8\u6709 " + entries.length + " \u9879\uFF0C\u5DF2\u4FDD\u7559";
        }
      } catch (error) {
        rootMessage = "\u65E0\u6CD5\u6E05\u7406 " + displayRoot + " \u6587\u4EF6\u5939\uFF1A" + (error && error.message ? error.message : String(error));
      }
    }
  }
  return { sections: results, rootRemoved, rootMessage };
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
  return { ready: missing.length === 0 && mismatched.length === 0, missing, mismatched };
}
function statusClassForLabel(label) {
  if (label === "\u672A\u8DDF\u8E2A" || label === "\u65B0\u589E") return "firefly-st-added";
  if (label === "\u5220\u9664") return "firefly-st-deleted";
  if (label === "\u91CD\u547D\u540D") return "firefly-st-renamed";
  if (label === "\u51B2\u7A81") return "firefly-st-conflict";
  if (label === "\u4E0A\u4F20\u4E2D") return "firefly-st-uploading";
  return "firefly-st-modified";
}
function formatLogDetail(detail) {
  if (detail === void 0 || detail === null || detail === "") return "";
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
  return status.oldPath ? status.oldPath + " \u2192 " + status.path : status.path;
}
async function showPathDiff(el, repo, status) {
  el.setText("\u6B63\u5728\u8BFB\u53D6\u5DEE\u5F02\u2026");
  try {
    const diff = await getPathDiff(repo, status);
    if (!el.isConnected) return;
    el.empty();
    if (diff) renderDiffLines(el, diff);
    else el.setText("\uFF08\u65E0\u5DEE\u5F02\u6216\u4E8C\u8FDB\u5236\u6587\u4EF6\uFF09");
  } catch (error) {
    if (el.isConnected) el.setText("\u8BFB\u53D6\u5DEE\u5F02\u5931\u8D25\uFF1A" + gitErrorMessage(error));
  }
}
var DiffModal = class extends Modal {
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
};
var CommitModal = class extends Modal {
  constructor(app, repo, statuses, onSubmit) {
    super(app);
    this.statuses = statuses;
    this.onSubmit = onSubmit;
    this.repo = repo;
    this.selected = new Set(statuses.map(function(s) {
      return s.path;
    }));
    this.modalEl.addClass("firefly-sync-modal");
  }
  onOpen() {
    this.setTitle("\u63D0\u4EA4\u5E76\u63A8\u9001\u535A\u5BA2\u6539\u52A8");
    this.build();
  }
  onClose() {
    this.contentEl.empty();
  }
  build() {
    const container = this.contentEl;
    container.empty();
    container.createEl("p", {
      text: "\u9009\u62E9\u8981\u63D0\u4EA4\u7684\u6587\u4EF6\uFF08\u53D6\u6D88\u52FE\u9009\u53EF\u6392\u9664\uFF09\u3002\u70B9\u51FB\u6587\u4EF6\u53F3\u4FA7\u67E5\u770B diff\u3002\u4E0D\u4F1A\u590D\u5236\u4EFB\u4F55\u6587\u4EF6\uFF0C\u76F4\u63A5\u63D0\u4EA4\u4ED3\u5E93\u6539\u52A8\u3002",
      cls: "firefly-sync-setting-note"
    });
    const actions = container.createDiv({ cls: "firefly-sync-selection-actions" });
    this.countEl = actions.createSpan();
    const self = this;
    const selectAll = actions.createEl("button", { text: "\u5168\u9009" });
    selectAll.addEventListener("click", function() {
      for (const s of self.statuses) self.selected.add(s.path);
      self.refreshList();
    });
    const clear = actions.createEl("button", { text: "\u6E05\u7A7A" });
    clear.addEventListener("click", function() {
      self.selected.clear();
      self.refreshList();
    });
    const layout = container.createDiv({ cls: "firefly-sync-diff-layout" });
    this.listEl = layout.createDiv({ cls: "firefly-sync-diff-list" });
    this.diffEl = layout.createDiv({ cls: "firefly-sync-diff" });
    this.refreshList();
    this.diffEl.setText("\u9009\u62E9\u6587\u4EF6\u4EE5\u67E5\u770B\u5DEE\u5F02");
    const buttons = container.createDiv({ cls: "modal-button-container" });
    const cancel = buttons.createEl("button", { text: "\u53D6\u6D88" });
    cancel.addEventListener("click", function() {
      self.close();
    });
    const go = buttons.createEl("button", { text: "\u63D0\u4EA4\u5E76\u63A8\u9001", cls: "mod-cta" });
    go.addEventListener("click", function() {
      const paths = Array.from(self.selected).sort();
      if (paths.length === 0) {
        new Notice("\u81F3\u5C11\u9009\u62E9\u4E00\u4E2A\u6587\u4EF6");
        return;
      }
      self.close();
      void self.onSubmit(self.statuses.filter((status) => self.selected.has(status.path)));
    });
  }
  refreshList() {
    if (!this.listEl) return;
    this.listEl.empty();
    const items = this.statuses.slice().sort(function(a, b) {
      return a.path.localeCompare(b.path);
    });
    const self = this;
    for (const status of items) {
      const row = this.listEl.createDiv({ cls: "firefly-sync-tree-row" });
      if (this.selected.has(status.path)) row.addClass("is-selected");
      const checkbox = row.createEl("input", { type: "checkbox" });
      checkbox.checked = this.selected.has(status.path);
      checkbox.addEventListener("click", function(event) {
        event.stopPropagation();
      });
      checkbox.addEventListener("change", function() {
        if (checkbox.checked) self.selected.add(status.path);
        else self.selected.delete(status.path);
        self.refreshList();
      });
      row.createSpan({ cls: "firefly-sync-file-name", text: statusPathLabel(status) });
      row.createSpan({ cls: "firefly-sync-file-state", text: status.status });
      row.addEventListener("click", function() {
        self.renderDiff(status);
      });
    }
    if (this.countEl) this.countEl.setText("\u5DF2\u9009 " + this.selected.size + " / " + this.statuses.length);
  }
  renderDiff(status) {
    if (!this.diffEl) return;
    this.diffEl.empty();
    this.diffEl.createDiv({ cls: "firefly-sync-diff-title", text: statusPathLabel(status) + "  \xB7  " + status.status });
    const body = this.diffEl.createDiv();
    void showPathDiff(body, this.repo, status);
  }
};
var FireflyGitView = class extends ItemView {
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
    const refresh = toolbar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "\u5237\u65B0" } });
    setIcon(refresh, "refresh-cw");
    refresh.addEventListener("click", function() {
      void self.plugin.refreshStatus();
    });
    const settings = toolbar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "\u8BBE\u7F6E" } });
    setIcon(settings, "settings");
    settings.addEventListener("click", function() {
      const s = self.app.setting;
      if (s) {
        s.open();
        s.openTabById(self.plugin.manifest.id);
      }
    });
    const repo = panel.createDiv({ cls: "firefly-sync-repository" });
    repo.setText(this.plugin.settings.blogRepositoryPath || "\uFF08\u672A\u914D\u7F6E\u535A\u5BA2\u4ED3\u5E93\u8DEF\u5F84\uFF09");
    const actions = panel.createDiv({ cls: "firefly-sync-tabs" });
    const commit = actions.createEl("button", { text: "\u63D0\u4EA4\u5E76\u63A8\u9001\u2026", cls: "mod-cta" });
    commit.addEventListener("click", function() {
      void self.plugin.openCommitModal();
    });
    const all = actions.createEl("button", { text: "\u5168\u90E8\u63D0\u4EA4" });
    all.addEventListener("click", function() {
      void self.plugin.commitAll();
    });
    const heading = panel.createDiv({ cls: "firefly-sync-section-heading" });
    heading.createSpan({ text: "\u535A\u5BA2\u4ED3\u5E93\u6539\u52A8" });
    heading.createSpan({ cls: "firefly-sync-count", text: String(this.plugin.statuses.length) });
    const tree = panel.createDiv({ cls: "firefly-sync-tree" });
    this.renderStatusTree(tree);
    const status = panel.createDiv({ cls: "firefly-sync-status" });
    status.createDiv({ cls: "firefly-sync-status-line", text: "\u70B9\u51FB\u6587\u4EF6\u67E5\u770B diff\uFF1B\u4E0D\u590D\u5236\u4EFB\u4F55\u6587\u4EF6\uFF0C\u76F4\u63A5\u63D0\u4EA4\u4ED3\u5E93\u6539\u52A8\u3002" });
  }
  renderStatusTree(parent) {
    if (!this.plugin.settings.blogRepositoryPath) {
      parent.createDiv({ cls: "firefly-sync-tree-empty", text: "\u8BF7\u5148\u5728\u8BBE\u7F6E\u4E2D\u586B\u5199\u535A\u5BA2\u4ED3\u5E93\u8DEF\u5F84" });
      return;
    }
    const repo = this.plugin.statusRepository;
    const statuses = this.plugin.statuses.slice().sort(function(a, b) {
      return a.path.localeCompare(b.path);
    });
    if (statuses.length === 0) {
      parent.createDiv({ cls: "firefly-sync-tree-empty", text: "\u4ED3\u5E93\u5E72\u51C0\uFF0C\u6CA1\u6709\u672A\u63D0\u4EA4\u6539\u52A8" });
      return;
    }
    const self = this;
    for (const status of statuses) {
      const row = parent.createDiv({ cls: "firefly-sync-tree-row" });
      row.createSpan({ cls: "firefly-sync-file-icon", text: "\u25A4" });
      row.createSpan({ cls: "firefly-sync-file-name", text: statusPathLabel(status) });
      row.createSpan({ cls: "firefly-sync-file-state", text: status.status });
      row.addEventListener("click", function() {
        new DiffModal(self.app, status, repo).open();
      });
    }
  }
};
var ImageUploadProgressModal = class extends Modal {
  constructor(app, total, title, busyLabel) {
    super(app);
    this.total = total;
    this.rows = [];
    this.modalTitle = title || "\u56FE\u7247\u4E0A\u4F20";
    this.busyLabel = busyLabel || "\u4E0A\u4F20\u4E2D\u2026";
  }
  onOpen() {
    this.titleEl.setText(this.modalTitle);
    this.modalEl.style.maxWidth = "520px";
    this.summaryEl = this.contentEl.createDiv({ text: "\u51C6\u5907\u5904\u7406 " + this.total + " \u5F20\u56FE\u7247" });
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
      const nameEl = head.createDiv({ text: "\u56FE\u7247 " + (index + 1) });
      nameEl.style.fontWeight = "600";
      nameEl.style.overflow = "hidden";
      nameEl.style.textOverflow = "ellipsis";
      nameEl.style.whiteSpace = "nowrap";
      const statusEl = head.createDiv({ text: "\u7B49\u5F85\u4E2D" });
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
      this.rows.push({ name: nameEl, status: statusEl, bar });
    }
  }
  setName(index, name) {
    if (this.rows[index] && name) this.rows[index].name.setText(String(name));
  }
  update(index, state, message) {
    const row = this.rows[index];
    if (!row) return;
    const labels = { waiting: "\u7B49\u5F85\u4E2D", uploading: this.busyLabel, success: "\u5B8C\u6210", error: "\u5931\u8D25" };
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
};
var FireflyGitPlugin = class extends Plugin {
  constructor(app, manifest) {
    super(app, manifest);
    this.settings = Object.assign({}, DEFAULT_SETTINGS);
    this.statuses = [];
    this.vaultStatusMap = /* @__PURE__ */ new Map();
    this.fileExplorerObserver = null;
    this.fileExplorerContainer = null;
    this.decoratePending = false;
    this.statusRefreshTimer = null;
    this.themePalette = null;
    this.themeWatchers = [];
    this.themeRefreshTimer = null;
    this.autoPublishTimer = null;
    this.pendingAutoPublishPaths = /* @__PURE__ */ new Set();
    this.noteAttachments = /* @__PURE__ */ new Map();
    this.publishQueue = Promise.resolve();
    this.uploadingVaultPaths = /* @__PURE__ */ new Set();
    this.explorerSortHooks = /* @__PURE__ */ new Map();
    this.remoteStatusCache = null;
    this.remoteStatusCacheKey = "";
    this.remoteChecks = /* @__PURE__ */ new Map();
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
    this.appendRuntimeLog("INFO", "Firefly Git \u63D2\u4EF6\u542F\u52A8", { version: this.manifest.version, repository: this.settings.blogRepositoryPath });
    await this.reloadThemePalette();
    this.settingTab = new FireflyGitSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
    const self = this;
    this.addCommand({
      id: "open-panel",
      name: "\u6253\u5F00 Firefly Git \u9762\u677F",
      callback: function() {
        void self.activateView();
      }
    });
    this.addCommand({
      id: "commit-all",
      name: "\u63D0\u4EA4\u5E76\u63A8\u9001\u5168\u90E8\u535A\u5BA2\u6539\u52A8",
      callback: function() {
        void self.commitAll();
      }
    });
    this.addCommand({
      id: "ensure-links",
      name: "\u521B\u5EFA/\u4FEE\u590D Firefly \u76EE\u5F55\u94FE\u63A5",
      callback: function() {
        void self.saveAndEnsureLinks();
      }
    });
    this.addCommand({
      id: "remove-links",
      name: "\u79FB\u9664 Firefly \u76EE\u5F55\u94FE\u63A5",
      callback: function() {
        void self.removeDirectoryLinksWithNotice();
      }
    });
    this.addCommand({
      id: "reload-app",
      name: "\u91CD\u65B0\u52A0\u8F7D Obsidian \u7A97\u53E3",
      callback: function() {
        self.app.commands.executeCommandById("app:reload");
      }
    });
    await this.refreshRibbonIcon();
    this.registerView(VIEW_TYPE, function(leaf) {
      return new FireflyGitView(leaf, self);
    });
    this.startFileExplorerDecorator();
    window.setTimeout(function() {
      void self.refreshStatus(false);
    }, 1500);
    this.registerEvent(this.app.vault.on("modify", function(file) {
      if (!isManagedVaultPath(file.path, self.getSections(), self.getRootFolderName())) return;
      self.scheduleStatusRefresh();
      if (self.settings.autoPublishOnSave) self.scheduleAutoPublish(file.path);
    }));
    const refreshOnFileChange = function(file) {
      if (isManagedVaultPath(file.path, self.getSections(), self.getRootFolderName())) self.scheduleStatusRefresh();
    };
    this.registerEvent(this.app.vault.on("create", refreshOnFileChange));
    this.registerEvent(this.app.vault.on("delete", refreshOnFileChange));
    this.registerEvent(this.app.vault.on("rename", function(file, oldPath) {
      if (isManagedVaultPath(file.path, self.getSections(), self.getRootFolderName()) || isManagedVaultPath(oldPath, self.getSections(), self.getRootFolderName())) self.scheduleStatusRefresh();
    }));
    this.registerEvent(this.app.workspace.on("editor-paste", function(evt, editor, view) {
      self.handleImagePaste(evt, editor, view);
    }));
    this.registerEvent(this.app.workspace.on("editor-drop", function(evt, editor, view) {
      self.handleImageDrop(evt, editor, view);
    }));
  }
  onunload() {
    this.appendRuntimeLog("INFO", "Firefly Git \u63D2\u4EF6\u5378\u8F7D");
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
      const postsSection = this.getSections().find(function(section) {
        return section.key === "posts";
      });
      const postsFolder = postsSection ? postsSection.folder : this.settings.folderPosts || "Posts";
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
      folder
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
    if (!normalized) throw new Error("\u8BF7\u5148\u8BBE\u7F6E\u672C\u5730\u56FE\u7247\u5B58\u653E\u4F4D\u7F6E");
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
    return relative.split("/").map(function(segment) {
      return encodeURIComponent(segment);
    }).join("/");
  }
  async saveImageToLocalFolder(file, sourcePath) {
    const folderPath = await this.ensureVaultFolder(this.getLocalImageFolder(sourcePath));
    const targetPath = await this.getUniqueVaultPath(folderPath, file && file.name);
    const arrayBuffer = await file.arrayBuffer();
    await this.app.vault.createBinary(targetPath, arrayBuffer);
    const link = this.buildVaultRelativeLink(sourcePath, targetPath);
    this.appendRuntimeLog("INFO", "\u56FE\u7247\u4FDD\u5B58\u5230\u672C\u5730", { file: file && file.name, targetPath });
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
    return (items || []).map(function(item) {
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
        new Notice("\u56FE\u7247\u5B58\u50A8\u672A\u914D\u7F6E\uFF1A" + configError, 8e3);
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
    const id = /* @__PURE__ */ Symbol();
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
          const existing = this.noteAttachments.get(noteKey) || /* @__PURE__ */ new Set();
          attachments.forEach((path2) => existing.add(path2));
          this.noteAttachments.set(noteKey, existing);
        }
        cm.dispatch({ changes: { from: at.from, to: at.to, insert: text }, effects: trackImageRange.of({ id }) });
      } else {
        if (at) cm.dispatch({ effects: trackImageRange.of({ id }) });
        if (text) new Notice("\u539F\u63D2\u5165\u4F4D\u7F6E\u5DF2\u66F4\u6539\uFF0C\u56FE\u7247\u94FE\u63A5\u672A\u5199\u5165\u3002", 8e3);
      }
    });
  }
  async uploadAndInsertImages(files, webUrls, sourcePath, insert) {
    const target = this.getImageTarget();
    const embedInline = this.settings.imageEmbedInline === true && target === "LOCAL";
    const mode = embedInline ? "inline" : target === "LOCAL" ? "local" : "upload";
    const total = files.length + webUrls.length;
    const progressTitle = mode === "inline" ? "\u56FE\u7247\u5185\u5D4C" : mode === "local" ? "\u4FDD\u5B58\u56FE\u7247" : "\u56FE\u7247\u4E0A\u4F20";
    const progress = this.settings.showProgressModal ? new ImageUploadProgressModal(this.app, total, progressTitle, mode === "upload" ? "\u4E0A\u4F20\u4E2D\u2026" : "\u5904\u7406\u4E2D\u2026") : null;
    if (progress) progress.open();
    const notice = progress ? null : new Notice("\u6B63\u5728\u5904\u7406 " + total + " \u5F20\u56FE\u7247\u2026", 0);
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
          if (progress) progress.update(current, "error", "\u4E0B\u8F7D\u5931\u8D25");
          this.appendRuntimeLog("ERROR", "\u7F51\u7EDC\u56FE\u7247\u4E0B\u8F7D\u5931\u8D25", { url: webUrl, error: uploadErrorMessage(error) });
          new Notice("\u7F51\u7EDC\u56FE\u7247\u4E0B\u8F7D\u5931\u8D25\uFF1A" + uploadErrorMessage(error), 8e3);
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
      new Notice((mode === "upload" ? "\u5DF2\u4E0A\u4F20 " : "\u5DF2\u5904\u7406 ") + links.length + " \u5F20\u56FE\u7247", 5e3);
    }
  }
  async processSingleImage(file, mode, target, progress, index, sourcePath, links, attachments) {
    if (progress) progress.update(index, "uploading");
    try {
      const value = mode === "inline" ? await this.buildInlineImageUrl(file) : mode === "local" ? await this.saveImageToLocalFolder(file, sourcePath) : await this.uploadImageToStore(file, target, sourcePath);
      if (!value) throw new Error("\u672A\u80FD\u83B7\u53D6\u56FE\u7247\u5730\u5740");
      if (progress) progress.update(index, "success");
      this.appendRuntimeLog("INFO", "\u56FE\u7247\u5904\u7406\u6210\u529F", { file: file && file.name, mode, target });
      if (mode === "local") attachments.push(value.targetPath);
      links.push(buildImageMarkdown(mode === "local" ? value.link : value, file && file.name, this.settings.imageUploadAltText !== false));
    } catch (error) {
      if (progress) progress.update(index, "error", uploadErrorMessage(error));
      this.appendRuntimeLog("ERROR", "\u56FE\u7247\u5904\u7406\u5931\u8D25", { file: file && file.name, mode, target, error: uploadErrorMessage(error) });
      new Notice("\u56FE\u7247\u5904\u7406\u5931\u8D25\uFF1A" + uploadErrorMessage(error), 8e3);
    }
  }
  async uploadSingleImage(file, target, progress, index) {
    if (progress) progress.update(index, "uploading");
    try {
      const url = await this.uploadImageToStore(file, target);
      if (!url) throw new Error("\u56FE\u5E8A\u672A\u8FD4\u56DE\u56FE\u7247\u5730\u5740");
      if (progress) progress.update(index, "success");
      this.appendRuntimeLog("INFO", "\u56FE\u7247\u4E0A\u4F20\u6210\u529F", { file: file && file.name, target, url });
      return url;
    } catch (error) {
      if (progress) progress.update(index, "error", uploadErrorMessage(error));
      this.appendRuntimeLog("ERROR", "\u56FE\u7247\u4E0A\u4F20\u5931\u8D25", { file: file && file.name, target, error: uploadErrorMessage(error) });
      new Notice("\u56FE\u7247\u4E0A\u4F20\u5931\u8D25\uFF1A" + uploadErrorMessage(error), 8e3);
      return "";
    }
  }
  async uploadImageToStore(file, target, sourcePath) {
    const config = getImageConfig(this.settings, target);
    const pathContext = this.getImageUploadPathContext(sourcePath);
    return uploadImage(file, target, config, pathContext);
  }
  async downloadWebImage(url) {
    const response = await requestUrl({ url, method: "GET", throw: false });
    if (response.status < 200 || response.status >= 300) {
      throw new Error("\u4E0B\u8F7D\u7F51\u7EDC\u56FE\u7247\u5931\u8D25 (" + response.status + ")");
    }
    return makeWebImageFile(url, response.arrayBuffer);
  }
  async scanDirtyImages() {
    const target = this.getImageTarget();
    if (target === "LOCAL") throw new Error("\u810F\u56FE\u7247\u68C0\u67E5\u4EC5\u652F\u6301\u8FDC\u7A0B\u56FE\u5E8A");
    const configError = getImageStoreConfigError(this.settings, target);
    if (configError) throw new Error("\u56FE\u7247\u5B58\u50A8\u672A\u914D\u7F6E\uFF1A" + configError);
    const repoPath = trimSetting(this.settings.blogRepositoryPath);
    if (!repoPath) throw new Error("\u8BF7\u5148\u8BBE\u7F6E\u535A\u5BA2\u4ED3\u5E93\u8DEF\u5F84");
    if (!fsNative.existsSync(path.join(repoPath, "src", "content"))) throw new Error("\u672A\u627E\u5230\u535A\u5BA2\u5185\u5BB9\u76EE\u5F55\uFF1Asrc/content");
    const config = getImageConfig(this.settings, target);
    const referenced = collectReferencedImagePaths(repoPath);
    const keys = await listRemoteImageObjects(target, config);
    const dirty = keys.filter(function(key) {
      return !referenced.has(normalizeImagePathForCompare(key));
    });
    return dirty.map(function(key) {
      return { key };
    });
  }
  async manualCheckDirtyImages() {
    if (this.settings.imageCleanupEnabled !== true) {
      new Notice("\u56FE\u7247\u6E05\u7406\u672A\u542F\u7528\uFF0C\u8BF7\u5148\u5728\u56FE\u7247\u7BA1\u7406\u9875\u5F00\u542F\u201C\u542F\u7528\u56FE\u7247\u6E05\u7406\u201D\u3002", 6e3);
      return;
    }
    if (this.dirtyImageCheckRunning) {
      new Notice("\u6B63\u5728\u68C0\u67E5\u4E2D\uFF0C\u8BF7\u7A0D\u5019\u2026", 4e3);
      return;
    }
    this.dirtyImageCheckRunning = true;
    const notice = new Notice("\u6B63\u5728\u68C0\u67E5\u76EE\u6807\u5B58\u50A8\u4E2D\u7684\u810F\u56FE\u7247\u2026", 0);
    try {
      const items = await this.scanDirtyImages();
      this.dirtyImageItems = this.buildDirtyImagePreviewItems(items);
      this.settings.imageCleanupLastCheck = Date.now();
      await this.saveSettings();
      if (typeof notice.hide === "function") notice.hide();
      if (this.settingTab) this.settingTab.refreshSettingsPage();
      if (items.length) new Notice("\u68C0\u67E5\u5B8C\u6210\uFF1A\u53D1\u73B0 " + items.length + " \u5F20\u672A\u88AB\u6587\u7AE0\u5F15\u7528\u7684\u56FE\u7247\u3002", 8e3);
      else new Notice("\u68C0\u67E5\u5B8C\u6210\uFF1A\u672A\u53D1\u73B0\u672A\u88AB\u6587\u7AE0\u5F15\u7528\u7684\u56FE\u7247\u3002", 6e3);
    } catch (error) {
      if (typeof notice.hide === "function") notice.hide();
      this.appendRuntimeLog("ERROR", "\u810F\u56FE\u7247\u68C0\u67E5\u5931\u8D25", { target: this.getImageTarget(), error: uploadErrorMessage(error) });
      new Notice("\u810F\u56FE\u7247\u68C0\u67E5\u5931\u8D25\uFF1A" + uploadErrorMessage(error), 8e3);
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
    if (lastCheck && Date.now() - lastCheck < intervalDays * 24 * 60 * 60 * 1e3) return;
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
      if (items.length) new Notice("\u56FE\u7247\u6E05\u7406\uFF1A\u53D1\u73B0 " + items.length + " \u5F20\u672A\u88AB\u6587\u7AE0\u5F15\u7528\u7684\u56FE\u7247\uFF0C\u8BF7\u5728\u56FE\u7247\u7BA1\u7406\u9875\u67E5\u770B\u5E76\u6E05\u7406\u3002", 1e4);
    } catch (error) {
      this.appendRuntimeLog("WARN", "\u81EA\u52A8\u810F\u56FE\u7247\u68C0\u67E5\u5931\u8D25", { target, error: uploadErrorMessage(error) });
    } finally {
      this.dirtyImageCheckRunning = false;
    }
  }
  async deleteDirtyImageObjects(items) {
    if (this.settings.imageCleanupEnabled !== true) {
      new Notice("\u56FE\u7247\u6E05\u7406\u672A\u542F\u7528\uFF0C\u5DF2\u53D6\u6D88\u5220\u9664\u64CD\u4F5C\u3002", 6e3);
      return;
    }
    const target = this.getImageTarget();
    const config = getImageConfig(this.settings, target);
    let success = 0;
    let failed = 0;
    const deletedKeys = /* @__PURE__ */ new Set();
    for (const item of items || []) {
      try {
        await deleteRemoteImageObject(target, config, item.key);
        success += 1;
        deletedKeys.add(item.key);
        this.appendRuntimeLog("INFO", "\u5DF2\u5220\u9664\u810F\u56FE\u7247", { key: item.key });
      } catch (error) {
        failed += 1;
        this.appendRuntimeLog("ERROR", "\u5220\u9664\u810F\u56FE\u7247\u5931\u8D25", { key: item.key, error: uploadErrorMessage(error) });
      }
    }
    if (deletedKeys.size) {
      this.dirtyImageItems = (this.dirtyImageItems || []).filter(function(item) {
        return !deletedKeys.has(item.key);
      });
      if (this.settingTab) this.settingTab.refreshSettingsPage();
    }
    new Notice("\u810F\u56FE\u7247\u6E05\u7406\u5B8C\u6210\uFF1A\u6210\u529F " + success + " \u9879" + (failed ? "\uFF0C\u5931\u8D25 " + failed + " \u9879\uFF08\u8BE6\u89C1\u8FD0\u884C\u65E5\u5FD7\uFF09" : ""), 8e3);
  }
  pruneRuntimeLogs() {
    const file = this.getLogFilePath();
    try {
      fsNative.mkdirSync(path.dirname(file), { recursive: true });
    } catch (error) {
    }
    for (let index = MAX_LOG_BACKUPS + 1; index <= 10; index += 1) {
      const extra = file + "." + index;
      try {
        if (fsNative.existsSync(extra)) fsNative.unlinkSync(extra);
      } catch (error) {
      }
    }
    for (let index = 1; index <= MAX_LOG_BACKUPS; index += 1) {
      const backup = file + "." + index;
      try {
        if (fsNative.existsSync(backup) && fsNative.statSync(backup).size > MAX_LOG_BYTES) fsNative.unlinkSync(backup);
      } catch (error) {
      }
    }
    trimLogFile(file);
  }
  getLogFilePath() {
    return path.join(this.getPluginDir(), "firefly-git.log");
  }
  appendRuntimeLog(level, message, detail) {
    const line = "[" + (/* @__PURE__ */ new Date()).toISOString() + "] [" + String(level || "INFO").toUpperCase() + "] " + String(message || "") + (formatLogDetail(detail) ? " | " + formatLogDetail(detail) : "");
    const lineBytes = Buffer.byteLength(line + "\n", "utf8");
    try {
      const file = this.getLogFilePath();
      fsNative.mkdirSync(path.dirname(file), { recursive: true });
      try {
        const stat = fsNative.statSync(file);
        if (stat.size + lineBytes > MAX_LOG_BYTES) rotateLogFile(file);
      } catch (error) {
      }
      fsNative.appendFileSync(file, line + "\n", "utf8");
    } catch (error) {
      console.debug("Firefly Git \u65E5\u5FD7\u5199\u5165\u5931\u8D25", error);
    }
  }
  async openLogFile() {
    const file = this.getLogFilePath();
    this.appendRuntimeLog("INFO", "\u6253\u5F00\u8FD0\u884C\u65E5\u5FD7", { file });
    try {
      if (!fsNative.existsSync(file)) fsNative.writeFileSync(file, "", "utf8");
    } catch (error) {
      new Notice("\u65E0\u6CD5\u521B\u5EFA\u65E5\u5FD7\u6587\u4EF6\uFF1A" + file);
      return;
    }
    try {
      const win = window;
      const electron = win && win.require ? win.require("electron") : require("electron");
      if (electron && electron.shell && typeof electron.shell.openPath === "function") {
        const openError = await electron.shell.openPath(file);
        if (!openError) return;
      }
    } catch (error) {
    }
    try {
      await execFileAsync("cmd", ["/c", "start", "", file], { windowsHide: true });
    } catch (error) {
      new Notice("\u65E0\u6CD5\u6253\u5F00\u65E5\u5FD7\uFF0C\u6587\u4EF6\u4F4D\u7F6E\uFF1A" + file, 1e4);
    }
  }
  getSections() {
    return buildSections(this.settings);
  }
  getRootFolderName() {
    return sanitizeFolderName(this.settings.folderRoot, DEFAULT_FIREFLY_VAULT_ROOT);
  }
  getMappingConfigKey() {
    const folders = this.getSections().map(function(section) {
      return section.folder;
    });
    return [this.getRootFolderName()].concat(folders).join("|");
  }
  getRemoteConfigKey() {
    return [
      this.settings.blogRepositoryPath.trim(),
      String(this.settings.remote || "origin").trim() || "origin",
      String(this.settings.branch || "").trim(),
      String(this.settings.proxyUrl || "").trim()
    ].join("|");
  }
  getEnvironmentCacheKey() {
    return ["v2", this.manifest.version, this.getRemoteConfigKey(), this.getRootFolderName(), this.getSections().map(function(section) {
      return section.folder;
    }).join(",")].join("|");
  }
  getPluginDir() {
    let pluginDir = this.manifest && this.manifest.dir ? this.manifest.dir : "";
    if (!pluginDir) {
      const configDir = this.app && this.app.vault ? this.app.vault.configDir || ".obsidian" : ".obsidian";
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
      this.appendRuntimeLog("ERROR", "\u4FDD\u5B58\u72B6\u6001\u7F13\u5B58\u5931\u8D25", { error: error && error.message ? error.message : String(error) });
    }
  }
  clearEnvironmentCache() {
    this.environmentCache = null;
    try {
      const cachePath = this.getEnvironmentCachePath();
      if (fsNative.existsSync(cachePath)) fsNative.unlinkSync(cachePath);
    } catch (error) {
    }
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
      this.appendRuntimeLog("ERROR", "\u8BFB\u53D6\u63D2\u4EF6\u56FE\u6807\u5931\u8D25", { icon: iconPath, error: error && error.message ? error.message : String(error) });
      return "git-pull-request";
    }
  }
  async refreshRibbonIcon() {
    this.activeRibbonIconId = await this.resolveRibbonIconId();
    if (!this.ribbonIconEl) {
      const self = this;
      this.ribbonIconEl = this.addRibbonIcon(this.activeRibbonIconId, "Firefly Git", function() {
        void self.activateView();
      });
    } else {
      setIcon(this.ribbonIconEl, this.activeRibbonIconId);
    }
    try {
      await this.refreshView();
    } catch (error) {
    }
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
    const project = { ok: false, message: "\u8BF7\u5148\u586B\u5199\u535A\u5BA2\u4ED3\u5E93\u8DEF\u5F84" };
    if (repositoryPath) {
      try {
        await validateFireflyRepository(repositoryPath);
        project.ok = true;
        project.message = "\u6709\u6548";
      } catch (error) {
        project.message = error && error.message ? error.message : String(error);
      }
    }
    let links = { ready: false, missing: [], mismatched: [] };
    let remote = { ok: false, checked: false, remote: String(config.remote || "origin"), url: "", branch: "", message: "\u672A\u68C0\u6D4B" };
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
    const result = { git, project, links, remote };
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
        this.settings[key].path = template === "{section}/assets/images/{folder}/{filename}" ? DEFAULT_IMAGE_OBJECT_PATH : template.replaceAll("{section}", "{mapped-section}");
        migratedImagePath = true;
      }
    });
    if (migratedImagePath) {
      try {
        await this.saveData(this.settings);
      } catch (error) {
        this.appendRuntimeLog("WARN", "\u4FDD\u5B58\u56FE\u5E8A\u8DEF\u5F84\u6A21\u677F\u8FC1\u79FB\u5931\u8D25", gitErrorMessage(error));
      }
    }
    this.environmentCache = this.readEnvironmentCache();
    this.lastRootFolderName = this.getRootFolderName();
    if (!this.settings.mappingSignature) {
      const vaultBase = this.getVaultBasePath();
      const repository = this.settings.blogRepositoryPath.trim();
      const root = this.getRootFolderName();
      const legacySections = this.getSections().filter((section) => section.key !== "gallery");
      if (vaultBase && repository && (await inspectDirectoryLinks(repository, vaultBase, legacySections, root)).ready) {
        this.settings.mappingSignature = [root, ...legacySections.map((section) => section.folder)].join("|");
      }
    }
  }
  async upgradeGalleryMapping() {
    const root = this.getRootFolderName();
    const sections = this.getSections();
    const legacySections = sections.filter((section) => section.key !== "gallery");
    const legacySignature = [root, ...legacySections.map((section) => section.folder)].join("|");
    if (this.settings.mappingSignature !== legacySignature) return;
    const vault = this.getVaultBasePath();
    const repo = this.settings.blogRepositoryPath.trim();
    const rootPath = vault && path.join(vault, root);
    const gallery = sections.find((section) => section.key === "gallery");
    if (!rootPath || !repo) return;
    const rootStat = await lstatOrNull(rootPath);
    if (!rootStat?.isDirectory() || rootStat.isSymbolicLink()) return;
    if (!(await inspectDirectoryLinks(repo, vault, legacySections, root)).ready) return;
    const target = path.join(repo, gallery.repoSub);
    if (!(await lstatOrNull(target))?.isDirectory()) return;
    try {
      await createJunction(path.join(rootPath, gallery.folder), target, false);
      this.settings.mappingSignature = this.getMappingConfigKey();
      try {
        await this.saveData(this.settings);
      } catch (error) {
        this.settings.mappingSignature = legacySignature;
        throw error;
      }
      this.clearEnvironmentCache();
      await this.refreshMappingIndex([], [root + "/" + gallery.folder]);
    } catch (error) {
      this.appendRuntimeLog("WARN", "\u81EA\u52A8\u6DFB\u52A0\u76F8\u518C\u6620\u5C04\u5931\u8D25", gitErrorMessage(error));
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
    bodyStyle.setProperty("--firefly-root-bg-light", colorWithAlpha(light, 0.1));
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
      path.join(repositoryPath, "src/styles/variables.styl")
    ];
    for (const file of files) {
      try {
        const watcher = fsNative.watch(file, { persistent: false }, function() {
          self.scheduleThemeRefresh(200);
        });
        watcher.on("error", function() {
        });
        this.themeWatchers.push(watcher);
      } catch (error) {
      }
    }
  }
  stopThemeWatcher() {
    for (const watcher of this.themeWatchers) {
      try {
        watcher.close();
      } catch (error) {
      }
    }
    this.themeWatchers = [];
  }
  scheduleThemeRefresh(delay) {
    if (this.themeRefreshTimer) window.clearTimeout(this.themeRefreshTimer);
    const self = this;
    const wait = typeof delay === "number" ? delay : 400;
    this.themeRefreshTimer = window.setTimeout(function() {
      self.themeRefreshTimer = null;
      void self.reloadThemePalette().then(function() {
        self.decorateFileExplorer();
      });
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
    this.mappingQueue = result.catch(() => {
    });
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
    const nextSignature = [nextRoot, ...nextSections.map((section) => section.folder)].join("|");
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
    const fold = (value2) => process.platform === "win32" ? value2.toLowerCase() : value2;
    try {
      if (!vault || !oldRoot || oldNames.length !== nextSections.length && oldNames.length !== nextSections.length - 1) throw new Error("\u65E0\u6CD5\u786E\u8BA4\u73B0\u6709\u6620\u5C04\u7684\u4F4D\u7F6E");
      if ([oldRoot, ...oldNames].some((name) => !name || sanitizeFolderName(name, "") !== name)) throw new Error("\u5DF2\u6709\u6620\u5C04\u540D\u79F0\u65E0\u6548");
      if (process.platform === "win32" && [nextRoot, ...nextSections.map((section) => section.folder)].some((name) => /\.$/.test(name) || /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name))) {
        throw new Error("\u6620\u5C04\u540D\u79F0\u4E0D\u80FD\u4EE5\u53E5\u70B9\u7ED3\u5C3E\uFF0C\u4E5F\u4E0D\u80FD\u4F7F\u7528 Windows \u4FDD\u7559\u540D\u79F0");
      }
      await validateFireflyRepository(repo);
      newRoot = path.join(vault, nextRoot);
      const rootStat2 = await lstatOrNull(newRoot);
      rootExisted = Boolean(rootStat2);
      if (rootStat2 && (!rootStat2.isDirectory() || rootStat2.isSymbolicLink())) throw new Error("\u5DE5\u4F5C\u76EE\u5F55\u540D\u79F0\u5DF2\u88AB\u5360\u7528\uFF1A" + nextRoot);
      const oldPath = path.join(vault, oldRoot);
      if (nextRoot !== oldRoot && fold(nextRoot) === fold(oldRoot)) throw new Error("\u4EC5\u4FEE\u6539\u5927\u5C0F\u5199\u65F6\uFF0C\u8BF7\u5148\u6539\u4E3A\u4E34\u65F6\u540D\u79F0\uFF0C\u518D\u6539\u4E3A\u76EE\u6807\u540D\u79F0");
      for (const [index, section] of nextSections.entries()) {
        const destination = path.join(newRoot, section.folder);
        const source = path.join(oldPath, oldNames[index] || section.folder);
        if (destination !== source && fold(destination) === fold(source)) throw new Error("\u4EC5\u4FEE\u6539\u5927\u5C0F\u5199\u65F6\uFF0C\u8BF7\u5148\u6539\u4E3A\u4E34\u65F6\u540D\u79F0\uFF0C\u518D\u6539\u4E3A\u76EE\u6807\u540D\u79F0");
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
        try {
          await removeJunction(destination);
        } catch (cleanupError) {
          this.appendRuntimeLog("WARN", "\u56DE\u6EDA\u65B0\u6620\u5C04\u5931\u8D25", gitErrorMessage(cleanupError));
        }
      }
      if (newRoot && !rootExisted) {
        try {
          await fs.rmdir(newRoot);
        } catch (cleanupError) {
        }
      }
      new Notice("\u6620\u5C04\u540D\u79F0\u4FEE\u6539\u5931\u8D25\uFF1A" + gitErrorMessage(error), 1e4);
      return false;
    }
    const previousRoot = path.join(vault, oldRoot);
    const rootStat = await lstatOrNull(previousRoot);
    const removedPaths = [];
    if (rootStat?.isDirectory() && !rootStat.isSymbolicLink()) {
      const retained = new Set(nextSections.map((section) => fold(path.join(newRoot, section.folder))));
      for (const [index, section] of nextSections.entries()) {
        if (!oldNames[index]) continue;
        const source = path.join(previousRoot, oldNames[index]);
        if (retained.has(fold(source))) continue;
        const target = await readJunctionTarget(source);
        if (!target || fold(target) !== fold(path.resolve(repo, section.repoSub))) continue;
        try {
          if (await removeJunction(source)) removedPaths.push(oldRoot + "/" + oldNames[index]);
        } catch (error) {
          new Notice("\u65B0\u6620\u5C04\u5DF2\u751F\u6548\uFF0C\u65E7\u94FE\u63A5\u6E05\u7406\u5931\u8D25\uFF1A" + gitErrorMessage(error), 8e3);
        }
      }
      if (fold(previousRoot) !== fold(newRoot)) {
        try {
          await fs.rmdir(previousRoot);
          removedPaths.push(oldRoot);
        } catch (error) {
        }
      }
    }
    try {
      await this.refreshMappingIndex(removedPaths, nextSections.map((section) => nextRoot + "/" + section.folder));
    } catch (error) {
      this.appendRuntimeLog("WARN", "\u5237\u65B0\u6620\u5C04\u6587\u4EF6\u6811\u5931\u8D25", gitErrorMessage(error));
      new Notice("\u76EE\u5F55\u94FE\u63A5\u5DF2\u66F4\u65B0\u3002\u8BF7\u91CD\u65B0\u6253\u5F00 Obsidian \u5237\u65B0\u6587\u4EF6\u6811\u3002", 1e4);
      return true;
    } finally {
      this.pendingPreviousRootFolderName = "";
      this.clearEnvironmentCache();
      this.updateVaultStatusMap();
      this.decorateFileExplorer();
    }
    new Notice("\u76EE\u5F55\u6620\u5C04\u5DF2\u66F4\u65B0\uFF1A" + value);
    return true;
  }
  async refreshMappingIndex(removedPaths, mappedPaths) {
    const adapter = this.app?.vault.adapter;
    if (!adapter) return;
    if (typeof adapter.queue !== "function" || typeof adapter.reconcileInternalFile !== "function") {
      throw new Error("\u5F53\u524D Obsidian \u7248\u672C\u65E0\u6CD5\u4E3B\u52A8\u5237\u65B0\u76EE\u5F55\u94FE\u63A5");
    }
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
    this.appendRuntimeLog("INFO", "\u5F00\u59CB\u521B\u5EFA/\u4FEE\u590D\u76EE\u5F55\u94FE\u63A5", { repository: repositoryPath });
    if (!repositoryPath) {
      this.appendRuntimeLog("ERROR", "\u521B\u5EFA\u76EE\u5F55\u94FE\u63A5\u5931\u8D25\uFF1A\u4ED3\u5E93\u8DEF\u5F84\u4E3A\u7A7A");
      new Notice("\u8BF7\u5148\u586B\u5199\u535A\u5BA2\u4ED3\u5E93\u8DEF\u5F84");
      return false;
    }
    try {
      await validateFireflyRepository(repositoryPath);
    } catch (error) {
      this.appendRuntimeLog("ERROR", "\u521B\u5EFA\u76EE\u5F55\u94FE\u63A5\u5931\u8D25\uFF1A\u4ED3\u5E93\u8DEF\u5F84\u65E0\u6548", { repository: repositoryPath, error: error && error.message ? error.message : String(error) });
      new Notice("\u4ED3\u5E93\u8DEF\u5F84\u4E0D\u662F\u6709\u6548\u7684 Firefly \u9879\u76EE\uFF1A" + (error && error.message ? error.message : String(error)), 1e4);
      return false;
    }
    const vaultBase = this.getVaultBasePath();
    if (!vaultBase) {
      new Notice("\u65E0\u6CD5\u83B7\u53D6 vault \u8DEF\u5F84\uFF08\u4EC5\u652F\u6301\u684C\u9762\u7AEF\uFF09");
      return false;
    }
    await this.saveSettings();
    const sections = this.getSections();
    const rootName = this.getRootFolderName();
    const results = await ensureDirectoryLinks(repositoryPath, vaultBase, sections, rootName);
    const created = results.filter(function(item) {
      return item.action === "created";
    }).length;
    const exists = results.filter(function(item) {
      return item.action === "exists";
    }).length;
    const failed = results.filter(function(item) {
      return item.action === "error";
    });
    if (failed.length > 0) {
      this.appendRuntimeLog("ERROR", "\u76EE\u5F55\u94FE\u63A5\u90E8\u5206\u5931\u8D25", { created, exists, failed });
      new Notice("\u76EE\u5F55\u94FE\u63A5\u90E8\u5206\u5931\u8D25\uFF1A" + failed.map(function(item) {
        return item.section + "\uFF1A" + item.message;
      }).join("\uFF1B"), 15e3);
    } else {
      this.appendRuntimeLog("INFO", "\u76EE\u5F55\u94FE\u63A5\u5DF2\u5C31\u7EEA", { created, exists });
      new Notice("\u76EE\u5F55\u94FE\u63A5\u5DF2\u5C31\u7EEA\uFF08\u65B0\u5EFA " + created + "\uFF0C\u5DF2\u5B58\u5728 " + exists + "\uFF09\u3002\u82E5\u5DE6\u4FA7\u6587\u4EF6\u6811\u672A\u663E\u793A\uFF0C\u8BF7\u6309 Ctrl+R \u91CD\u65B0\u52A0\u8F7D\u7A97\u53E3\u3002", 12e3);
    }
    if (failed.length === 0) {
      this.settings.mappingSignature = this.getMappingConfigKey();
      await this.saveData(this.settings);
    }
    const previousRoot = this.pendingPreviousRootFolderName;
    if (previousRoot && previousRoot !== rootName) {
      try {
        const migration = await removeDirectoryLinks(vaultBase, sections, repositoryPath, previousRoot);
        this.appendRuntimeLog("INFO", "\u5DF2\u6E05\u7406\u65E7\u6839\u76EE\u5F55", { root: previousRoot, removed: migration.sections.filter(function(item) {
          return item.removed;
        }).length, rootRemoved: migration.rootRemoved });
      } catch (error) {
        this.appendRuntimeLog("ERROR", "\u6E05\u7406\u65E7\u6839\u76EE\u5F55\u5931\u8D25", { root: previousRoot, error: error && error.message ? error.message : String(error) });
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
    this.appendRuntimeLog("INFO", "\u5F00\u59CB\u79FB\u9664\u76EE\u5F55\u94FE\u63A5");
    if (!vaultBase) {
      this.appendRuntimeLog("ERROR", "\u79FB\u9664\u76EE\u5F55\u94FE\u63A5\u5931\u8D25\uFF1A\u65E0\u6CD5\u83B7\u53D6 vault \u8DEF\u5F84");
      new Notice("\u65E0\u6CD5\u83B7\u53D6 vault \u8DEF\u5F84\uFF08\u4EC5\u652F\u6301\u684C\u9762\u7AEF\uFF09");
      return;
    }
    const sections = this.getSections();
    const repositoryPath = this.settings.blogRepositoryPath.trim();
    const rootName = this.getRootFolderName();
    const removal = await removeDirectoryLinks(vaultBase, sections, repositoryPath, rootName);
    const results = removal.sections;
    const removed = results.filter(function(item) {
      return item.removed;
    }).length;
    const failed = results.filter(function(item) {
      return item.message;
    });
    const rootDetail = removal.rootRemoved ? "\uFF0C\u5E76\u6E05\u7406\u4E86 " + rootName + " \u6587\u4EF6\u5939" : removal.rootMessage ? "\uFF1B" + removal.rootMessage : "";
    if (failed.length > 0) {
      this.appendRuntimeLog("ERROR", "\u79FB\u9664\u76EE\u5F55\u94FE\u63A5\u90E8\u5206\u5931\u8D25", { removed, failed, rootRemoved: removal.rootRemoved, rootMessage: removal.rootMessage });
      new Notice("\u79FB\u9664\u94FE\u63A5\u90E8\u5206\u5931\u8D25\uFF1A" + failed.map(function(item) {
        return item.section + "\uFF1A" + item.message;
      }).join("\uFF1B") + rootDetail, 12e3);
    } else {
      this.appendRuntimeLog("INFO", "\u76EE\u5F55\u94FE\u63A5\u5DF2\u79FB\u9664", { removed, rootRemoved: removal.rootRemoved, rootMessage: removal.rootMessage });
      new Notice("\u5DF2\u79FB\u9664 " + removed + " \u4E2A\u76EE\u5F55\u94FE\u63A5" + rootDetail + "\u3002\u8BF7\u6309 Ctrl+R \u91CD\u65B0\u52A0\u8F7D\u7A97\u53E3\u3002", 9e3);
    }
    if (failed.length === 0) {
      this.settings.mappingSignature = "";
      await this.saveData(this.settings);
    }
    this.vaultStatusMap = /* @__PURE__ */ new Map();
    this.clearEnvironmentCache();
    this.decorateFileExplorer();
  }
  async activateView() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false);
      if (!leaf) {
        new Notice("\u65E0\u6CD5\u6253\u5F00\u53F3\u4FA7\u9762\u677F");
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
    if (!configured) throw new Error("\u8BF7\u5148\u5728\u8BBE\u7F6E\u91CC\u586B\u5199\u535A\u5BA2\u4ED3\u5E93\u8DEF\u5F84");
    await assertGitRepository(configured);
    return (await runGit(configured, ["rev-parse", "--show-toplevel"])).trim();
  }
  async refreshStatus(showError) {
    if (!this.settings.blogRepositoryPath.trim()) {
      this.statuses = [];
      this.vaultStatusMap = /* @__PURE__ */ new Map();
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
      this.appendRuntimeLog("ERROR", "\u8BFB\u53D6 Git \u72B6\u6001\u5931\u8D25", { repository: this.settings.blogRepositoryPath, error: gitErrorMessage(error) });
      if (showError !== false) new Notice("\u8BFB\u53D6 Git \u72B6\u6001\u5931\u8D25\uFF1A" + gitErrorMessage(error));
    }
  }
  scheduleStatusRefresh() {
    if (this.statusRefreshTimer) window.clearTimeout(this.statusRefreshTimer);
    const self = this;
    this.statusRefreshTimer = window.setTimeout(function() {
      self.statusRefreshTimer = null;
      void self.refreshStatus(false);
    }, 1200);
  }
  scheduleAutoPublish(vaultPath) {
    if (!this.settings.autoPublishOnSave || !vaultPath) return;
    this.pendingAutoPublishPaths.add(vaultPathKey(vaultPath));
    if (this.autoPublishTimer) window.clearTimeout(this.autoPublishTimer);
    const self = this;
    this.autoPublishTimer = window.setTimeout(function() {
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
      const batches = pending.map((note) => [note, [...this.noteAttachments.get(note) || []]]);
      for (const [, attachments] of batches) for (const path2 of attachments) wanted.add(vaultPathKey(path2));
      const repo = await this.getRepoRoot();
      const statuses = (await getGitStatuses(repo)).filter((status) => wanted.has(vaultPathKey(this.getVaultRelativeForStatus(status.path))));
      if (!statuses.length || !await this.commitPaths(statuses, repo)) return;
      for (const [note, attachments] of batches) {
        const remaining = this.noteAttachments.get(note);
        if (!remaining) continue;
        attachments.forEach((path2) => remaining.delete(path2));
        if (!remaining.size) this.noteAttachments.delete(note);
      }
    } catch (error) {
      this.appendRuntimeLog("ERROR", "\u81EA\u52A8\u53D1\u5E03\u5931\u8D25", { files: pending, error: gitErrorMessage(error) });
      new Notice("\u81EA\u52A8\u53D1\u5E03\u5931\u8D25\uFF1A" + gitErrorMessage(error), 1e4);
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
    const map = /* @__PURE__ */ new Map();
    const sections = this.getSections();
    try {
      const files = this.app.vault.getMarkdownFiles();
      const rootName = this.getRootFolderName();
      for (const file of files) {
        if (isManagedVaultPath(file.path, sections, rootName)) {
          map.set(vaultPathKey(file.path), { label: "\u6B63\u5E38", cls: "firefly-st-clean" });
        }
      }
    } catch (error) {
      console.debug("\u65E0\u6CD5\u679A\u4E3E vault \u6587\u4EF6", error);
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
    const map = this.vaultStatusMap || /* @__PURE__ */ new Map();
    const sections = this.getSections();
    const rootName = this.getRootFolderName();
    const pinEnabled = this.settings.pinFolderToTop !== false;
    const statusClasses = ["firefly-st-clean", "firefly-st-added", "firefly-st-modified", "firefly-st-deleted", "firefly-st-renamed", "firefly-st-conflict", "firefly-st-uploading"];
    const uploading = this.uploadingVaultPaths || /* @__PURE__ */ new Set();
    container.querySelectorAll(".nav-file-title").forEach(function(el) {
      const vaultPath = vaultPathKey(el.getAttribute("data-path"));
      const info = uploading.has(vaultPath) ? { cls: "firefly-st-uploading", label: "\u4E0A\u4F20\u4E2D" } : map.get(vaultPath);
      el.classList.toggle("firefly-file-managed", Boolean(info));
      for (const cls of statusClasses) el.classList.toggle(cls, cls === info?.cls);
      if (info && el.getAttribute("data-firefly-state") !== info.label) {
        el.setAttribute("data-firefly-state", info.label);
      } else if (!info && el.hasAttribute("data-firefly-state")) {
        el.removeAttribute("data-firefly-state");
      }
    });
    container.querySelectorAll(".nav-folder-title").forEach(function(el) {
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
          icon.setAttribute("aria-label", "\u5DF2\u7F6E\u9876");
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
    const views = new Set(this.app.workspace.getLeavesOfType("file-explorer").map((leaf) => leaf.view));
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
    const attach = function() {
      const container = document.querySelector('.workspace-leaf-content[data-type="file-explorer"] .nav-files-container');
      if (!container) return;
      if (self.fileExplorerContainer === container) {
        self.decorateFileExplorer();
        return;
      }
      if (self.fileExplorerObserver) self.fileExplorerObserver.disconnect();
      self.fileExplorerContainer = container;
      self.fileExplorerObserver = new MutationObserver(function() {
        if (self.decoratePending) return;
        self.decoratePending = true;
        window.requestAnimationFrame(function() {
          self.decoratePending = false;
          self.decorateFileExplorer();
        });
      });
      self.fileExplorerObserver.observe(container, { childList: true, subtree: true });
      self.decorateFileExplorer();
    };
    this.registerEvent(this.app.workspace.on("layout-change", attach));
    this.registerEvent(this.app.workspace.on("file-open", function() {
      self.decorateFileExplorer();
    }));
    this.app.workspace.onLayoutReady(function() {
      attach();
      window.setTimeout(attach, 800);
    });
    this.register(function() {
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
      new CommitModal(this.app, repo, statuses, async function(statuses2) {
        await self.commitPaths(statuses2, repo);
      }).open();
    } catch (error) {
      new Notice("\u6253\u5F00\u5931\u8D25\uFF1A" + gitErrorMessage(error));
    }
  }
  commitPaths(statuses, repo) {
    const run = this.publishQueue.then(() => this.publishStatuses(statuses, repo));
    this.publishQueue = run.catch(() => {
    });
    return run;
  }
  async publishStatuses(statuses, repo) {
    const paths = statuses.map((status) => status.path);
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
      if (repo !== await this.getRepoRoot()) throw new Error("\u4ED3\u5E93\u8DEF\u5F84\u5DF2\u66F4\u6539\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5");
      const branch = this.settings.branch;
      this.appendRuntimeLog("INFO", "\u5F00\u59CB\u63D0\u4EA4\u5E76\u63A8\u9001", { repository: repo, remote: this.settings.remote || "origin", branch, files: paths });
      const self = this;
      const message = await commitAndPush(repo, statuses, this.settings.commitMessage, this.settings.remote, branch, this.settings.proxyUrl, function(level, text, detail) {
        self.appendRuntimeLog(level, text, detail);
      });
      this.appendRuntimeLog("INFO", "\u63D0\u4EA4\u5E76\u63A8\u9001\u5B8C\u6210", { message, files: paths });
      new Notice(message, 8e3);
      return true;
    } catch (error) {
      this.appendRuntimeLog("ERROR", "\u63D0\u4EA4\u6216\u63A8\u9001\u5931\u8D25", { files: paths, error: gitErrorMessage(error) });
      new Notice(gitErrorMessage(error), 1e4);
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
      new Notice(gitErrorMessage(error), 1e4);
    }
  }
};
module.exports = FireflyGitPlugin;
