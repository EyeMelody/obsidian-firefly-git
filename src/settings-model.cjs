"use strict";

const DEFAULT_IMAGE_OBJECT_PATH = "assets/images/{mapped-section}/{folder}/{filename}";

const DEFAULT_SETTINGS = {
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
	r2Setting: { accessKeyId: "", secretAccessKey: "", endpoint: "", bucketName: "", path: DEFAULT_IMAGE_OBJECT_PATH, customDomainName: "" },
	awsS3Setting: { accessKeyId: "", secretAccessKey: "", region: "", bucketName: "", path: DEFAULT_IMAGE_OBJECT_PATH, customDomainName: "" },
	ossSetting: { region: "", accessKeyId: "", accessKeySecret: "", bucket: "", endpoint: "", path: DEFAULT_IMAGE_OBJECT_PATH, customDomainName: "" },
	cosSetting: { region: "", bucket: "", secretId: "", secretKey: "", path: DEFAULT_IMAGE_OBJECT_PATH, customDomainName: "" },
};

const DEFAULT_FIREFLY_VAULT_ROOT = "Firefly";

const IMAGE_TARGET_LABELS = {
	LOCAL: "本地",
	CLOUDFLARE_R2: "Cloudflare R2",
	AWS_S3: "AWS S3",
	ALIYUN_OSS: "阿里云OSS",
	TENCENTCLOUD_COS: "腾讯云COS",
};

function normalizeImageStore(value) {
	const normalized = String(value || "").trim().toUpperCase();
	return Object.prototype.hasOwnProperty.call(IMAGE_TARGET_LABELS, normalized) ? normalized : "LOCAL";
}

function trimSetting(value) {
	return String(value || "").trim();
}

function getImageConfig(settings, target) {
	const store = normalizeImageStore(target);
	if (store === "CLOUDFLARE_R2") return (settings && settings.r2Setting) || {};
	if (store === "AWS_S3") return (settings && settings.awsS3Setting) || {};
	if (store === "ALIYUN_OSS") return (settings && settings.ossSetting) || {};
	if (store === "TENCENTCLOUD_COS") return (settings && settings.cosSetting) || {};
	return {};
}

function sanitizeFolderName(value, fallback) {
	const cleaned = String(value || "").trim().replace(/[\\/:*?"<>|]/g, "").replace(/^\.+$/, "");
	return cleaned || fallback;
}

module.exports = {
	DEFAULT_IMAGE_OBJECT_PATH,
	DEFAULT_SETTINGS,
	DEFAULT_FIREFLY_VAULT_ROOT,
	IMAGE_TARGET_LABELS,
	normalizeImageStore,
	getImageConfig,
	trimSetting,
	sanitizeFolderName,
};
