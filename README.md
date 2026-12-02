# Firefly Git

Firefly Git 是一个面向 Firefly 博客的 Obsidian 桌面插件。它把博客仓库的内容目录映射到笔记库，让你在 Obsidian 中写文章、查看 Git 改动，并选择要提交和推送的文件。

## 功能

- 映射文章、动态、项目和相册目录，在文件树中显示 Git 状态。相册映射到博客仓库的 `public/gallery`。
- 查看单个文件的差异，按文件提交并推送，也可开启保存后自动发布。
- 粘贴或拖入图片时，可保存为本地附件、内嵌到文章，或上传到 Cloudflare R2、AWS S3、阿里云 OSS 和腾讯云 COS。

## 界面截图

映射后的 Firefly 工作目录。文件树会标出动态、文章和项目目录，并用状态圆点标记文件的 Git 状态。

![Firefly 工作目录展开后，显示目录标签与文章状态圆点](docs/screenshots/file-explorer.png)

## 安装

需要 Obsidian 桌面版 1.13.0 或更新版本。目录映射使用 Windows junction。使用 Git 发布功能前，请安装 Git 并配置好博客仓库的远端。

将 `manifest.json`、`main.js`、`styles.css` 和 `firefly-obsidian-gray.svg` 放入笔记库的 `.obsidian/plugins/firefly-git/`，在 Obsidian 的第三方插件设置中启用 Firefly Git。然后在插件设置中选择本地 Firefly 博客仓库，并建立目录映射。

## 模板变量

在「图片管理 → 图片存储 → 目标路径」中可以使用模板变量。

| 变量 | 取值 | 示例 |
|---|---|---|
| `{repo-section}` | 博客仓库中实际的分区目录名 | `posts` |
| `{mapped-section}` | 插件映射的分区目录名 | `Posts` |
| `{folder}` | 当前笔记相对于分区根目录的子目录。笔记位于分区根目录时为空 | `folder/sub-folder` |
| `{filename}` | 图片原始文件名，含扩展名 | `cover.png` |
| `{year}` | 图片上传当天的年份 | `2026` |
| `{mon}` | 图片上传当天的月份 | `05` |
| `{day}` | 图片上传当天的日期 | `08` |
| `{random}` | 20 位随机字母和数字 | `aB3dE5fG7hJ9kL2mN4pQ` |

例如，博客仓库中的 `src/content/posts/folder/example.md` 映射为 `Firefly/Posts/folder/example.md` 时，上传 `cover.png` 会生成以下路径。

- `assets/images/{repo-section}/{folder}/{filename}` → `assets/images/posts/folder/cover.png`
- `assets/images/{mapped-section}/{folder}/{filename}` → `assets/images/Posts/folder/cover.png`

## 开发

```sh
npm ci
npm test
npm run build
```

构建命令会从 `src/` 生成 Obsidian 加载的 `main.js`。

## 致谢

- 本插件在 Firefly Sync 的基础上修改，感谢 Deanyu148 和贡献者。[Firefly Sync](https://github.com/Deanyu148/firefly_sync) · [上游 MIT 许可](THIRD-PARTY-NOTICES.txt)
- Git 工作流和交互也借鉴了 Obsidian-Git 等插件。[Obsidian-Git](https://github.com/Vinzent03/obsidian-git)
- 本插件的大部分开发工作由 **GPT-6.2 Astra** 完成。
