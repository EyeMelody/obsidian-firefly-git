"use strict";

const { Modal, Notice, Setting, PluginSettingTab } = require("obsidian");
const { listGitRemotes, listGitBranches } = require("./git-core.cjs");
const { IMAGE_TARGET_LABELS, normalizeImageStore, getImageConfig, sanitizeFolderName } = require("./settings-model.cjs");

const IMAGE_PATH_VARIABLES_URL = "https://github.com/EyeMelody/obsidian-firefly-git/blob/main/README.md#模板变量";

function shortenRemoteLabel(url) {
	const raw = String(url || "").trim();
	if (!raw) return "";
	let cleaned = raw
		.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
		.replace(/^git@([^:]+):/i, "$1/")
		.replace(/^git@/i, "")
		.replace(/^www\./i, "")
		.replace(/\.git$/i, "")
		.replace(/\/+$/, "");
	const parts = cleaned.split("/").filter(Boolean);
	if (parts.length >= 3) return parts.slice(-2).join("/");
	if (parts.length === 2) return parts.join("/");
	return cleaned || raw;
}

async function showSystemDialog(options) {
	try {
		const win = window;
		const electron = win.require ? win.require("electron") : win.electron;
		const dialog = electron && electron.remote ? electron.remote.dialog : (electron ? electron.dialog : null);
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
		dialog: { defaultPath: defaultPath || undefined, properties: ["openDirectory", "dontAddToRecent"] },
		prompt: "请输入博客仓库的绝对路径",
		defaultPath: defaultPath,
	});
}

class DirtyImageCleanupModal extends Modal {
	constructor(app, plugin, items) {
		super(app);
		this.plugin = plugin;
		this.items = Array.isArray(items) ? items : [];
	}
	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("h2", { text: "确认清理图片" });
		if (!this.items.length) {
			contentEl.createEl("p", { text: "未发现未被任何文章引用的图片。" });
			new Setting(contentEl).addButton(function (button) {
				button.setButtonText("关闭").setCta().onClick(function () { this.close(); }.bind(this));
			}.bind(this));
			return;
		}
		contentEl.createEl("p", { text: "即将从目标存储中永久删除以下 " + this.items.length + " 张图片：" });
		const listEl = contentEl.createDiv({ cls: "firefly-dirty-image-list" });
		this.items.forEach(function (item) {
			listEl.createDiv({ cls: "firefly-dirty-image-item", text: item.key });
		});
		contentEl.createEl("p", { text: "清理会从目标存储中永久删除这些图片，无法撤销。", cls: "firefly-dirty-image-warning" });
		new Setting(contentEl)
			.addButton(function (button) { button.setButtonText("取消").onClick(function () { this.close(); }.bind(this)); }.bind(this))
			.addButton(function (button) {
				button.setButtonText("清理 " + this.items.length + " 项").setClass("mod-warning").onClick(function () {
					const items = this.items.slice();
					this.close();
					void this.plugin.deleteDirtyImageObjects(items);
				}.bind(this));
			}.bind(this));
	}
	onClose() {
		this.contentEl.empty();
	}
}

class FireFlyGitSettingTab extends PluginSettingTab {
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
				name: "博客仓库尚未设置",
				desc: "先填写 FireFly 仓库路径，环境检测、目录映射和 Git 设置才会生效。",
				status: "warning",
				visible: function () { return !String(self.plugin.settings.blogRepositoryPath || "").trim(); }
			},
{
                name: "博客仓库路径",
                desc: "本地 FireFly 仓库的根目录路径，例如 D:\\FireFly",
                render: function (setting) { self.renderRepositoryPath(setting); }
            },
            {
                name: "环境状态",
                render: function (setting) { self.renderEnvironmentStatus(setting); }
            },
            {
                type: "page",
                name: "目录映射",
                desc: "将本地 FireFly 仓库的文章目录映射到当前工作区中",
                items: [
                    self.createFolderNameDefinition("工作目录名称", "folderRoot", "FireFly", "存放 FireFly 仓库中的父文件夹名称"),
                    self.createFolderNameDefinition("文章目录名称", "folderPosts", "Posts", "Posts 目录的映射名称"),
                    self.createFolderNameDefinition("动态目录名称", "folderDynamic", "Dynamic", "Dynamic 目录的映射名称"),
                    self.createFolderNameDefinition("项目目录名称", "folderProjects", "Projects", "Projects 目录的映射名称"),
                    self.createFolderNameDefinition("相册目录名称", "folderGallery", "Gallery", "博客中 public/gallery 的映射名称")
                ]
            },
			{
				type: "page",
				name: "Git管理",
				desc: "控制 Git 的远程仓库、推送分支、提交信息与网络代理",
				items: [
					{
						name: "远程仓库",
						desc: "选择 FireFly 的远程仓库",
						render: function (setting) {
							setting.addDropdown(function (dropdown) {
								self.remoteDropdown = dropdown;
								dropdown.addOption("origin", "origin");
								dropdown.setValue(String(self.plugin.settings.remote || "origin").trim() || "origin");
								dropdown.onChange(async function (value) {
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
						name: "分支",
						desc: "选择推送的分支；自动模式会使用上次提交时选择的分支",
						render: function (setting) {
							setting.addDropdown(function (dropdown) {
								self.branchDropdown = dropdown;
								dropdown.addOption("", "自动");
								dropdown.setValue(String(self.plugin.settings.branch || "").trim());
								dropdown.onChange(async function (value) {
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
						name: "提交信息",
						desc: "提交 Git 时的备注信息",
						render: function (setting) {
							setting.addText(function (text) {
								text.setValue(self.plugin.settings.commitMessage).onChange(async function (value) {
									self.plugin.settings.commitMessage = value.trim() || "chore: sync blog";
									await self.plugin.saveSettings();
								});
							});
						}
					},
					{
						name: "Git 代理",
						desc: "提交 Git 时使用的代理地址，例如 http://127.0.0.1:7890",
						render: function (setting) {
							setting.addText(function (text) {
								text.setValue(self.plugin.settings.proxyUrl || "").onChange(async function (value) {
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
                name: "图片管理",
                desc: "控制图片的上传方式",
                items: [
                    {
                        type: "group",
                        heading: "通用",
                        items: [
                            {
                                name: "图片替代文本",
                                desc: "使用图片名作为alt属性，作为图片无法显示时的替代文本",
                                render: function (setting) {
                                    setting.addToggle(function (toggle) {
                                        toggle.setValue(self.plugin.settings.imageUploadAltText !== false).onChange(async function (value) {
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
                        heading: "图片上传",
                        items: [
                            {
                                name: "显示上传进度弹窗",
                                desc: "上传图片时会显示包含详细进度的对话框。关闭时则会使用更加简洁的状态指示器",
                                render: function (setting) {
                                    setting.addToggle(function (toggle) {
                                        toggle.setValue(self.plugin.settings.showProgressModal !== false).onChange(async function (value) {
                                            self.plugin.settings.showProgressModal = value;
                                            await self.plugin.saveSettings();
                                        });
                                    });
                                }
                            },
                            {
                                name: "上传网络图片",
                                desc: "在粘贴网络图片时，会将其上传到当前配置的图片存储中",
                                render: function (setting) {
                                    setting.addToggle(function (toggle) {
                                        toggle.setValue(self.plugin.settings.uploadWebImages === true).onChange(async function (value) {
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
                        heading: "图片存储",
                        items: [
                            {
                                name: "目标存储",
                                desc: "选择上传图片时使用的远程存储服务",
                                render: function (setting) {
                                    setting.addDropdown(function (dropdown) {
                                        Object.keys(IMAGE_TARGET_LABELS).forEach(function (key) {
                                            dropdown.addOption(key, IMAGE_TARGET_LABELS[key]);
                                        });
                                        dropdown.setValue(normalizeImageStore(self.plugin.settings.imageStore)).onChange(async function (value) {
                                            const nextStore = normalizeImageStore(value);
                                            self.plugin.settings.imageStore = nextStore;
                                            if (nextStore !== "LOCAL") self.plugin.settings.imageEmbedInline = false;
                                            await self.plugin.saveSettings();
                                            self.refreshSettingsPage();
                                        });
                                    });
                                }
                            },
                            ...(normalizeImageStore(self.plugin.settings.imageStore) === "LOCAL" ? [
                                {
                                    name: "将图片内嵌到笔记",
                                    desc: "开启后，图片会以Base64的形式内嵌到该文章中",
                                    render: function (setting) {
                                        setting.addToggle(function (toggle) {
                                            toggle.setValue(self.plugin.settings.imageEmbedInline === true).onChange(async function (value) {
                                                self.plugin.settings.imageEmbedInline = value;
                                                await self.plugin.saveSettings();
                                                self.refreshSettingsPage();
                                            });
                                        });
                                    }
                                }
                            ] : []),
                            ...self.createImageStoreDefinitions()
                        ]
                    },
                    /* 图片清理功能暂时停用
                    {
                        type: "group",
                        heading: "图片清理",
                        items: [
                            {
                                name: "启用图片清理",
                                render: function (setting) {
                                    setting.descEl.empty();
                                    setting.descEl.appendText("除非开启此选项，否则FireFly Git不会删除任何图片。");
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
				name: "通用设置",
				desc: "管理文章的自动发布与工作目录置顶",
				items: [
					{
						name: "保存后自动发布",
						desc: "在 FireFly 的工作目录内保存文章后，会自动提交并推送该文章。",
						render: function (setting) {
							setting.addToggle(function (toggle) {
								toggle.setValue(Boolean(self.plugin.settings.autoPublishOnSave)).onChange(async function (value) {
									self.plugin.settings.autoPublishOnSave = value;
									await self.plugin.saveSettings();
								});
							});
						}
					},
					{
						name: "文件夹置顶",
						desc: "将 FireFly 的工作目录固定到文件列表的顶部。",
						render: function (setting) {
							setting.addToggle(function (toggle) {
								toggle.setValue(self.plugin.settings.pinFolderToTop !== false).onChange(async function (value) {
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
				name: "问题排查",
				desc: "查看插件运行日志",
				items: [
					{
						name: "运行日志",
						desc: "记录插件运行时的信息，用于排查错误原因。",
						render: function (setting) {
							setting.addButton(function (button) {
								button.setButtonText("打开日志").onClick(function () { void self.plugin.openLogFile(); });
							});
						}
					},
					{
						name: "插件目录",
						desc: "打开 FireFly Git 插件所在的本地目录。",
						render: function (setting) {
							setting.addButton(function (button) {
								button.setButtonText("打开目录").onClick(async function () {
									try {
										const electron = require("electron");
										if (electron && electron.shell && typeof electron.shell.openPath === "function") {
											const openError = await electron.shell.openPath(self.plugin.getPluginDir());
											if (openError) new Notice(openError);
										} else {
											new Notice("当前环境无法打开插件目录。");
										}
									} catch (error) {
										new Notice("打开插件目录失败：" + String(error));
									}
								});
							});
						}
					}
				]
			}
		];
		const pageOrder = ["通用设置", "目录映射", "Git管理", "图片管理", "问题排查"];
		const fixedItems = definitions.filter(function (item) { return item.type !== "page"; });
		const pageItems = definitions.filter(function (item) { return item.type === "page"; });
		pageItems.sort(function (a, b) { return pageOrder.indexOf(a.name) - pageOrder.indexOf(b.name); });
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
		header.createDiv({ text: "待清理图片" });
		header.createDiv({ cls: "firefly-settings-muted", text: "勾选需要清理的图片；预览图来自目标存储。" });
		if (!items.length) {
			wrap.createDiv({ cls: "firefly-dirty-gallery-empty", text: "未发现可清理的图片。" });
			return;
		}
		const gallery = wrap.createDiv({ cls: "firefly-dirty-gallery" });
		const footer = wrap.createDiv({ cls: "firefly-dirty-gallery-footer" });
		const cleanupButton = footer.createEl("button", { cls: "mod-warning", text: "清理 0 项" });
		cleanupButton.type = "button";
		cleanupButton.disabled = true;
		const updateButton = function () {
			const selected = items.filter(function (item) { return item.selected !== false; });
			cleanupButton.textContent = "清理 " + selected.length + " 项";
			cleanupButton.disabled = selected.length === 0;
		};
		items.forEach(function (item) {
			const cell = gallery.createDiv({ cls: "firefly-dirty-thumb" + (item.selected !== false ? " is-selected" : "") });
			cell.title = item.key;
			const checkbox = cell.createEl("input", { attr: { type: "checkbox" } });
			checkbox.checked = item.selected !== false;
			const img = cell.createEl("img", { attr: { src: item.url || "", alt: item.key || "图片预览", loading: "lazy" } });
			img.addEventListener("error", function () {
				img.remove();
				cell.createDiv({ cls: "firefly-dirty-gallery-empty", text: "无法预览" });
			});
			cell.createDiv({ cls: "firefly-dirty-thumb-name", text: item.key });
			checkbox.addEventListener("change", function (event) {
				event.stopPropagation();
				item.selected = checkbox.checked;
				cell.classList.toggle("is-selected", checkbox.checked);
				updateButton();
			});
			cell.addEventListener("click", function (event) {
				if (event.target === checkbox) return;
				item.selected = item.selected === false;
				checkbox.checked = item.selected !== false;
				cell.classList.toggle("is-selected", item.selected !== false);
				updateButton();
			});
		});
		updateButton();
		cleanupButton.addEventListener("click", function () {
			const selected = items.filter(function (item) { return item.selected !== false; });
			if (!selected.length) return;
			new DirtyImageCleanupModal(self.app, self.plugin, selected).open();
		});
	}

	createFolderNameDefinition(name, key, defaultName, description) {
		const self = this;
		return {
			name: name,
			desc: description || ("FireFly 根目录下的映射文件夹名，默认 " + defaultName),
			render: function (setting) {
				setting.addText(function (text) {
					const input = text.inputEl;
					let dirty = false;
					let revision = 0;
					const commit = async function () {
						if (!dirty) return;
						dirty = false;
						const submitted = ++revision;
						const value = sanitizeFolderName(input.value, defaultName);
						try {
							await self.plugin.saveMappingName(key, value);
						} catch (error) {
							new Notice("保存映射名称失败：" + self.firstLine(error), 8000);
						} finally {
							if (submitted === revision) text.setValue(self.plugin.settings[key] || defaultName);
							if (self.envElements) void self.updateEnvironmentStatus(false);
						}
					};
					text.setPlaceholder(defaultName)
						.setValue(self.plugin.settings[key] || defaultName)
						.onChange(function () {
							++revision;
							dirty = true;
						});
					input.addEventListener("blur", commit);
					input.addEventListener("keydown", function (event) {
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
		const store = normalizeImageStore(this.plugin.settings.imageStore);
if (store === "LOCAL") {
            if (this.plugin.settings.imageEmbedInline === true) return [];
            return [{
                name: "图片存放位置",
                desc: "图片会存放到当前文章所属的内容分区下的子目录名",
                render: function (setting) {
                    setting.addText(function (text) {
                        text.setPlaceholder("images")
                            .setValue(String(self.plugin.settings.imageLocalFolder || "images"))
                            .onChange(async function (value) {
                                self.plugin.settings.imageLocalFolder = String(value || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/");
                                await self.plugin.saveSettings();
                            });
                    });
                }
            }];
        }
		const config = getImageConfig(this.plugin.settings, store);
		const fields = [];
		const addField = function (name, description, placeholder, key, secret) {
			fields.push({
				name: name,
				desc: description,
				render: function (setting) {
					if (key === "path") {
						setting.addExtraButton(function (button) {
							button.setIcon("book-open")
								.setTooltip("查看模板变量说明（GitHub）")
								.onClick(function () {
									window.open(IMAGE_PATH_VARIABLES_URL, "_blank", "noopener,noreferrer");
								});
						});
					}
					setting.addText(function (text) {
						text.setPlaceholder(placeholder).setValue(String(config[key] || ""));
						if (secret) text.inputEl.type = "password";
						text.onChange(async function (value) {
							config[key] = value;
							await self.plugin.saveSettings();
						});
					});
				}
			});
		};
		if (store === "CLOUDFLARE_R2") {
			addField("密钥ID", "您的密钥ID", "请输入AccessKeyId", "accessKeyId", false);
			addField("访问密钥", "您的访问密钥", "请输入SecretAccessKey", "secretAccessKey", true);
			addField("端点", "您的端点URL", "请输入完整的Endpoint URL", "endpoint", false);
			addField("存储桶", "您的存储桶名称", "请输入BucketName", "bucketName", false);
		} else if (store === "AWS_S3") {
			addField("密钥ID", "你的密钥ID", "请输入AccessKeyId", "accessKeyId", false);
			addField("访问密钥", "你的访问密钥", "请输入SecretAccessKey", "secretAccessKey", true);
			addField("区域", "你的区域代码", "请输入Region", "region", false);
			addField("存储桶名称", "你的存储桶名称", "请输入BucketName", "bucketName", false);
		} else if (store === "ALIYUN_OSS") {
			addField("区域", "您的区域代码", "请输入Region", "region", false);
			addField("密钥ID", "您的密钥ID", "请输入AccessKeyId", "accessKeyId", false);
			addField("访问密钥", "您的访问密钥", "请输入AccessKeySecret", "accessKeySecret", true);
			addField("存储桶名称", "您的存储桶名称", "请输入Bucket", "bucket", false);
		} else if (store === "TENCENTCLOUD_COS") {
			addField("区域", "您的区域代码", "请输入Region", "region", false);
			addField("密钥ID", "您的密钥ID", "请输入SecretId", "secretId", false);
			addField("访问密钥", "您的访问密钥", "请输入SecretKey", "secretKey", true);
			addField("存储桶名称", "您的存储桶名称", "请输入Bucket", "bucket", false);
		}
		addField("目标路径", "支持 {repo-section}、{mapped-section}、{folder}、{filename}、{year}、{mon}、{day}、{random}", "请输入图片存储路径", "path", false);
		addField("自定义域名", "公开访问域名；会通过填写的域名来对图片进行访问", "请输入公开访问域名", "customDomainName", false);
		return fields;
	}

	renderRepositoryPath(setting) {
		const self = this;
		let repoInput = null;
		setting.addText(function (text) {
			repoInput = text.inputEl;
			text.setPlaceholder("D:/Storage/FireFly")
				.setValue(self.plugin.settings.blogRepositoryPath)
				.onChange(async function (value) {
					self.plugin.settings.blogRepositoryPath = value.trim();
					await self.plugin.saveSettings();
					void self.refreshRemoteOptions();
					void self.refreshBranchOptions();
					if (self.envElements) window.setTimeout(function () { void self.updateEnvironmentStatus(false); }, 350);
				});
		}).addButton(function (button) {
			button.setButtonText("浏览…").onClick(async function () {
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
		const makePill = function (label) {
			const pill = envChecks.createSpan({ cls: "firefly-env-pill is-checking" });
			pill.createSpan({ cls: "firefly-env-pill-dot" });
			const textEl = pill.createSpan({ cls: "firefly-env-pill-text", text: label });
			return { pill: pill, textEl: textEl };
		};
		const gitPill = makePill("Git CLI");
		const projectPill = makePill("FireFly 项目");
		const remotePill = makePill("Git 推送");
		const refreshButton = setting.controlEl.createEl("button", { text: "重新检测" });
		const linkButton = setting.controlEl.createEl("button", { text: "检测中…" });
		linkButton.disabled = true;
		const envMessage = setting.descEl.createDiv({ cls: "firefly-env-message", attr: { role: "status" } });
		const setPill = function (target, state, text, title) {
			target.pill.classList.remove("is-good", "is-bad", "is-checking", "is-idle");
			target.pill.classList.add("is-" + state);
			target.textEl.textContent = text;
			if (title) target.pill.setAttribute("title", title);
			else target.pill.removeAttribute("title");
		};
		const setMessage = function (state, text) {
			envMessage.classList.toggle("is-bad", state === "bad");
			envMessage.textContent = text;
			envMessage.hidden = !text;
		};
		this.envElements = {
			gitPill: gitPill,
			projectPill: projectPill,
			remotePill: remotePill,
			refreshButton: refreshButton,
			linkButton: linkButton,
			envMessage: envMessage,
			setPill: setPill,
			setMessage: setMessage
		};
		refreshButton.addEventListener("click", function () { void self.updateEnvironmentStatus(true); });
		linkButton.addEventListener("click", async function () {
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
		elements.linkButton.textContent = "检测中…";
		elements.linkButton.classList.remove("mod-cta", "mod-warning");
		elements.setPill(elements.gitPill, "checking", "Git CLI", "正在检测…");
		elements.setPill(elements.projectPill, "checking", "FireFly 项目", "正在检测…");
		elements.setPill(elements.remotePill, "checking", "Git 推送", "正在检测…");
		elements.setMessage("checking", "正在检测环境…");
		try {
			const status = await this.plugin.getEnvironmentStatus({ refreshRemote: Boolean(forceRemote) });
			if (requestId !== this.envRequestId) return;
			this.lastEnvironment = status;
			const mappingKey = this.plugin.getMappingConfigKey();
			const mappingSignature = this.plugin.settings.mappingSignature || "";
			const mappingChanged = Boolean(mappingSignature && mappingSignature !== mappingKey);
			this.lastMappingMode = mappingChanged ? "rebuild" : (status.links.ready ? "remove" : "create");
			const gitVersion = String(status.git.version || "").replace(/^git version\s*/i, "").trim();
			elements.setPill(elements.gitPill, status.git.ok ? "good" : "bad", "Git CLI", status.git.ok ? gitVersion : status.git.error);
			elements.setPill(elements.projectPill, status.project.ok ? "good" : "bad", "FireFly 项目", status.project.ok ? "" : status.project.message);
			const remoteChecked = status.remote && status.remote.checked;
			const remoteState = !status.project.ok ? "idle" : (!remoteChecked ? "checking" : (status.remote.ok ? "good" : "bad"));
			elements.setPill(elements.remotePill, remoteState, "Git 推送", !status.project.ok ? "项目无效，未检测 Git 推送" : (!remoteChecked ? "正在检测…" : (status.remote.ok ? (status.remote.remote + " · " + status.remote.branch + " · 可推送") : self.firstLine(status.remote.message))));
			if (!status.project.ok) {
				elements.setMessage("bad", "博客仓库无效：" + status.project.message);
			} else if (!status.git.ok) {
				elements.setMessage("bad", "未检测到 Git CLI，请先安装 Git 并确保命令行可用。" + (status.links.ready ? "目录链接已就绪。" : "目录链接仍可创建。"));
			} else if (!status.remote.ok) {
				elements.setMessage("info", "Git推送异常：" + self.firstLine(status.remote.message) + (status.links.ready ? "。目录链接已就绪，不影响本地写作。" : "。仍可点击右侧按钮完成文章映射。"));
			} else if (!status.links.ready) {
				elements.setMessage("info", "请点击右侧按钮完成FireFly文章映射");
			} else {
				elements.setMessage("hidden", "");
			}
			elements.linkButton.textContent = this.lastMappingMode === "remove" ? "删除映射" : (this.lastMappingMode === "rebuild" ? "重建映射" : "建立映射");
			elements.linkButton.classList.add(this.lastMappingMode === "remove" ? "mod-warning" : "mod-cta");
			elements.linkButton.disabled = !status.project.ok;
		} catch (error) {
			if (requestId !== this.envRequestId) return;
			elements.setPill(elements.gitPill, "bad", "Git CLI", String(error));
			elements.setPill(elements.projectPill, "bad", "FireFly 项目", String(error));
			elements.setPill(elements.remotePill, "bad", "Git 推送", String(error));
			elements.setMessage("bad", "环境检测失败：" + self.firstLine(error));
			this.lastMappingMode = "create";
			elements.linkButton.textContent = "建立映射";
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
		if (!options.some(function (option) { return option.value === current; })) {
			options.push({ value: current, label: current + " · 远端不存在" });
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
		dropdown.addOption("", "自动");
		const seen = new Set([""]);
		for (const branch of info.local) {
			if (seen.has(branch)) continue;
			seen.add(branch);
			dropdown.addOption(branch, branch);
		}
		if (current && !seen.has(current)) dropdown.addOption(current, current + " · 当前设置");
		dropdown.setValue(current);
	}
}

module.exports = FireFlyGitSettingTab;
