"use strict";

const { requestUrl } = require("obsidian");
const crypto = require("crypto");
const { DEFAULT_IMAGE_OBJECT_PATH, normalizeImageStore, getImageConfig, trimSetting } = require("./settings-model.cjs");

const IMAGE_FILE_EXTENSION_PATTERN = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

const IMAGE_MIME_TYPES = {
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	png: "image/png",
	gif: "image/gif",
	svg: "image/svg+xml",
	webp: "image/webp",
	bmp: "image/bmp",
	avif: "image/avif",
};

function normalizeEndpoint(value) {
	return trimSetting(value).replace(/\/+$/, "");
}

function getImageStoreConfigError(settings, target) {
	const store = normalizeImageStore(target);
	const config = getImageConfig(settings, store);
	const missing = [];
	const required = function (value, label) {
		if (!trimSetting(value)) missing.push(label);
	};
	if (store === "CLOUDFLARE_R2") {
		required(config.accessKeyId, "访问密钥 ID");
		required(config.secretAccessKey, "秘密访问密钥");
		required(config.endpoint, "Endpoint");
		required(config.bucketName, "存储桶名称");
	} else if (store === "AWS_S3") {
		required(config.accessKeyId, "访问密钥 ID");
		required(config.secretAccessKey, "秘密访问密钥");
		required(config.region, "区域");
		required(config.bucketName, "存储桶名称");
	} else if (store === "ALIYUN_OSS") {
		required(config.region, "区域");
		required(config.accessKeyId, "访问密钥 ID");
		required(config.accessKeySecret, "访问密钥 Secret");
		required(config.bucket, "存储桶名称");
	} else if (store === "TENCENTCLOUD_COS") {
		required(config.region, "区域");
		required(config.bucket, "存储桶名称");
		required(config.secretId, "SecretId");
		required(config.secretKey, "SecretKey");
	}
	return missing.length ? "请填写 " + missing.join("、") : "";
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

const IMAGE_PATH_VARIABLES = /(\{(?:year|mon|day|random|filename|repo-section|mapped-section|folder)\})/g;

function createImageObjectKey(pathTemplate, fileName, context) {
	const now = new Date();
	const sourceName = String(fileName || "image").trim() || "image";
	const vars = context || {};
	const folderName = String(vars.folder || "").trim().replace(/^\/+|\/+$/g, "");
	let template = String(pathTemplate || "").trim() || DEFAULT_IMAGE_OBJECT_PATH;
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
		"{folder}": folderName,
	};
	return template.replace(IMAGE_PATH_VARIABLES, function (match) {
		return replacements[match];
	}).replace(/\/{2,}/g, "/").replace(/^\/+/, "");
}

function encodeImageKeyPath(key) {
	return String(key || "").split("/").map(function (segment) {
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

function buildImageObjectPublicUrl(target, config, key) {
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

function getImageContentType(file) {
	const type = String(file && file.type || "").toLowerCase();
	if (type.indexOf("image/") === 0) return type;
	const extension = String(file && file.name || "").split(".").pop().toLowerCase();
	return IMAGE_MIME_TYPES[extension] || "application/octet-stream";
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
	const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
	const dateStamp = amzDate.slice(0, 8);
	const normalized = {};
	Object.keys(options.headers || {}).forEach(function (name) {
		const value = options.headers[name];
		if (value === undefined || value === null || String(value) === "") return;
		normalized[String(name).toLowerCase()] = String(value).trim().replace(/\s+/g, " ");
	});
	normalized.host = url.host;
	normalized["x-amz-content-sha256"] = payloadHash;
	normalized["x-amz-date"] = amzDate;
	const sortedNames = Object.keys(normalized).sort();
	const canonicalHeaders = sortedNames.map(function (name) {
		return name + ":" + normalized[name] + "\n";
	}).join("");
	const canonicalRequest = [
		method,
		url.pathname || "/",
		url.search ? url.search.slice(1) : "",
		canonicalHeaders,
		sortedNames.join(";"),
		payloadHash,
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
		"Authorization": "AWS4-HMAC-SHA256 Credential=" + options.accessKeyId + "/" + scope + ", SignedHeaders=" + sortedNames.join(";") + ", Signature=" + signature,
	});
}

async function uploadImageToS3Compatible(target, config, file, key, arrayBuffer, buffer) {
	const { accessKeyId, secretAccessKey, region, baseUrl } = resolveS3CompatibleConfig(target, config);
	const url = baseUrl + "/" + encodeImageKeyPath(key);
	const headers = signAwsV4Request({
		method: "PUT",
		url: url,
		region: region,
		service: "s3",
		accessKeyId: accessKeyId,
		secretAccessKey: secretAccessKey,
		headers: { "Content-Type": getImageContentType(file) },
		body: buffer,
	});
	const response = await requestUrl({ url: url, method: "PUT", headers: headers, body: arrayBuffer, throw: false });
	if (response.status < 200 || response.status >= 300) {
		throw new Error("图床上传失败 (" + response.status + "): " + (response.text || "no response body"));
	}
	return resolveImagePublicUrl(url, config.customDomainName, key);
}

async function uploadImageToAliyunOss(config, file, key, arrayBuffer, buffer) {
	const region = trimSetting(config.region);
	const accessKeyId = trimSetting(config.accessKeyId);
	const accessKeySecret = trimSetting(config.accessKeySecret);
	const bucket = trimSetting(config.bucket);
	if (!region || !accessKeyId || !accessKeySecret || !bucket) throw new Error("阿里云 OSS 参数不完整");
	const contentType = getImageContentType(file);
	const contentMd5 = crypto.createHash("md5").update(buffer).digest("base64");
	const date = new Date().toUTCString();
	const stringToSign = ["PUT", contentMd5, contentType, date, "/" + bucket + "/" + key].join("\n");
	const signature = crypto.createHmac("sha1", accessKeySecret).update(stringToSign).digest("base64");
	const url = "https://" + bucket + "." + region + ".aliyuncs.com/" + encodeURI(key).replace(/#/g, "%23");
	const response = await requestUrl({
		url: url,
		method: "PUT",
		headers: {
			"Authorization": "OSS " + accessKeyId + ":" + signature,
			"Content-Type": contentType,
			"Content-MD5": contentMd5,
			"Date": date,
		},
		body: arrayBuffer,
		throw: false,
	});
	if (response.status < 200 || response.status >= 300) {
		throw new Error("图床上传失败 (" + response.status + "): " + (response.text || "no response body"));
	}
	return resolveImagePublicUrl(url, config.customDomainName, key);
}

function buildCosAuthorization(secretId, secretKey, host, key, method) {
	const now = Math.floor(Date.now() / 1000);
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
	const region = trimSetting(config.region);
	const bucket = trimSetting(config.bucket);
	const secretId = trimSetting(config.secretId);
	const secretKey = trimSetting(config.secretKey);
	if (!region || !bucket || !secretId || !secretKey) throw new Error("腾讯云 COS 参数不完整");
	const host = bucket + ".cos." + region + ".myqcloud.com";
	const url = "https://" + host + "/" + encodeImageKeyPath(key);
	const authorization = buildCosAuthorization(secretId, secretKey, host, key);
	const response = await requestUrl({
		url: url,
		method: "PUT",
		headers: { "Authorization": authorization, "Content-Type": getImageContentType(file) },
		body: arrayBuffer,
		throw: false,
	});
	if (response.status < 200 || response.status >= 300) {
		throw new Error("图床上传失败 (" + response.status + "): " + (response.text || "no response body"));
	}
	return resolveImagePublicUrl(url, config.customDomainName, key);
}

function decodeXmlEntities(value) {
	return String(value || "")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#x([0-9a-fA-F]+);/g, function (match, hex) { return String.fromCharCode(parseInt(hex, 16)); })
		.replace(/&#(\d+);/g, function (match, dec) { return String.fromCharCode(parseInt(dec, 10)); })
		.replace(/&amp;/g, "&");
}

function parseXmlTagValues(xml, tag) {
	const values = [];
	const pattern = new RegExp("<" + tag + ">([\\s\\S]*?)</" + tag + ">", "g");
	let match;
	const text = String(xml || "");
	while ((match = pattern.exec(text))) values.push(decodeXmlEntities(match[1]));
	return values;
}

function parseXmlTagValue(xml, tag) {
	const values = parseXmlTagValues(xml, tag);
	return values.length ? values[0] : "";
}

function escapeRegex(value) {
	const special = "\\^$.*+?()[]{}|";
	return String(value || "").split("").map(function (ch) { return special.indexOf(ch) === -1 ? ch : "\\" + ch; }).join("");
}

function getImagePathStaticPrefix(pathTemplate) {
	const template = String(pathTemplate || DEFAULT_IMAGE_OBJECT_PATH).replace(/\\/g, "/").replace(/^\/+/, "");
	const firstVariable = template.search(/\{/);
	if (firstVariable === -1) return template.replace(/\/[^/]*$/, "").replace(/\/+$/, "");
	return template.slice(0, firstVariable).replace(/\/+$/, "");
}

function buildImagePathMatcher(pathTemplate) {
	let template = String(pathTemplate || DEFAULT_IMAGE_OBJECT_PATH).replace(/\\/g, "/").replace(/^\/+/, "");
	if (template.indexOf("{filename}") === -1 && template.indexOf("{random}") === -1) {
		template = template.replace(/\/+$/, "") + "/{filename}";
	}
	const parts = template.split(IMAGE_PATH_VARIABLES);
	let pattern = "";
	parts.forEach(function (part) {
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
	const bucket = trimSetting(config.bucketName);
	const accessKeyId = trimSetting(config.accessKeyId);
	const secretAccessKey = trimSetting(config.secretAccessKey);
	if (!bucket || !accessKeyId || !secretAccessKey) throw new Error("对象存储参数不完整");
	if (target === "CLOUDFLARE_R2") {
		const endpoint = normalizeEndpoint(config.endpoint);
		if (!endpoint) throw new Error("R2 Endpoint 未配置");
		return { bucket: bucket, accessKeyId: accessKeyId, secretAccessKey: secretAccessKey, region: "auto", baseUrl: endpoint + "/" + bucket };
	}
	const region = trimSetting(config.region) || "us-east-1";
	return { bucket: bucket, accessKeyId: accessKeyId, secretAccessKey: secretAccessKey, region: region, baseUrl: "https://" + bucket + ".s3." + region + ".amazonaws.com" };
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
			url: url,
			region: resolved.region,
			service: "s3",
			accessKeyId: resolved.accessKeyId,
			secretAccessKey: resolved.secretAccessKey,
			headers: {},
			body: Buffer.alloc(0),
		});
		const response = await requestUrl({ url: url, method: "GET", headers: headers, throw: false });
		if (response.status < 200 || response.status >= 300) {
			throw new Error("列举图床对象失败 (" + response.status + "): " + String(response.text || "no response body").slice(0, 220));
		}
		const text = response.text || "";
		parseXmlTagValues(text, "Key").forEach(function (key) {
			if (IMAGE_FILE_EXTENSION_PATTERN.test(key) && matcher.test(key)) keys.push(key);
		});
		const truncated = parseXmlTagValue(text, "IsTruncated").toLowerCase() === "true";
		continuationToken = parseXmlTagValue(text, "NextContinuationToken");
		if (!truncated || !continuationToken) break;
	}
	return Array.from(new Set(keys));
}

async function listOssImageObjects(config) {
	const region = trimSetting(config.region);
	const bucket = trimSetting(config.bucket);
	const accessKeyId = trimSetting(config.accessKeyId);
	const accessKeySecret = trimSetting(config.accessKeySecret);
	if (!region || !bucket || !accessKeyId || !accessKeySecret) throw new Error("阿里云 OSS 参数不完整");
	const matcher = buildImagePathMatcher(config && config.path);
	const prefix = buildListPrefix(config);
	const keys = [];
	let marker = "";
	for (let page = 0; page < 500; page += 1) {
		const params = ["max-keys=1000"];
		if (prefix) params.push("prefix=" + encodeURIComponent(prefix));
		if (marker) params.push("marker=" + encodeURIComponent(marker));
		const url = "https://" + bucket + "." + region + ".aliyuncs.com/?" + params.join("&");
		const date = new Date().toUTCString();
		const stringToSign = ["GET", "", "", date, "/" + bucket + "/"].join("\n");
		const signature = crypto.createHmac("sha1", accessKeySecret).update(stringToSign).digest("base64");
		const response = await requestUrl({
			url: url,
			method: "GET",
			headers: { "Authorization": "OSS " + accessKeyId + ":" + signature, "Date": date },
			throw: false,
		});
		if (response.status < 200 || response.status >= 300) {
			throw new Error("列举 OSS 对象失败 (" + response.status + "): " + String(response.text || "no response body").slice(0, 220));
		}
		const text = response.text || "";
		const pageKeys = parseXmlTagValues(text, "Key");
		pageKeys.forEach(function (key) {
			if (IMAGE_FILE_EXTENSION_PATTERN.test(key) && matcher.test(key)) keys.push(key);
		});
		const truncated = parseXmlTagValue(text, "IsTruncated").toLowerCase() === "true";
		marker = parseXmlTagValue(text, "NextMarker") || (pageKeys.length ? pageKeys[pageKeys.length - 1] : "");
		if (!truncated || !marker) break;
	}
	return Array.from(new Set(keys));
}

async function listCosImageObjects(config) {
	const region = trimSetting(config.region);
	const bucket = trimSetting(config.bucket);
	const secretId = trimSetting(config.secretId);
	const secretKey = trimSetting(config.secretKey);
	if (!region || !bucket || !secretId || !secretKey) throw new Error("腾讯云 COS 参数不完整");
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
		const response = await requestUrl({ url: url, method: "GET", headers: { "Authorization": authorization }, throw: false });
		if (response.status < 200 || response.status >= 300) {
			throw new Error("列举 COS 对象失败 (" + response.status + "): " + String(response.text || "no response body").slice(0, 220));
		}
		const text = response.text || "";
		const pageKeys = parseXmlTagValues(text, "Key");
		pageKeys.forEach(function (key) {
			if (IMAGE_FILE_EXTENSION_PATTERN.test(key) && matcher.test(key)) keys.push(key);
		});
		const truncated = parseXmlTagValue(text, "IsTruncated").toLowerCase() === "true";
		marker = parseXmlTagValue(text, "NextMarker") || (pageKeys.length ? pageKeys[pageKeys.length - 1] : "");
		if (!truncated || !marker) break;
	}
	return Array.from(new Set(keys));
}

async function listRemoteImageObjects(target, config) {
	if (target === "CLOUDFLARE_R2" || target === "AWS_S3") return listS3CompatibleImageObjects(target, config);
	if (target === "ALIYUN_OSS") return listOssImageObjects(config);
	if (target === "TENCENTCLOUD_COS") return listCosImageObjects(config);
	throw new Error("当前目标存储不支持脏图片检查");
}

async function deleteS3CompatibleImageObject(target, config, key) {
	const resolved = resolveS3CompatibleConfig(target, config);
	const url = resolved.baseUrl.replace(/\/+$/, "") + "/" + encodeImageKeyPath(key);
	const headers = signAwsV4Request({
		method: "DELETE",
		url: url,
		region: resolved.region,
		service: "s3",
		accessKeyId: resolved.accessKeyId,
		secretAccessKey: resolved.secretAccessKey,
		headers: {},
		body: Buffer.alloc(0),
	});
	const response = await requestUrl({ url: url, method: "DELETE", headers: headers, throw: false });
	if (response.status < 200 || response.status >= 300) throw new Error("删除对象失败 (" + response.status + ")");
}

async function deleteOssImageObject(config, key) {
	const region = trimSetting(config.region);
	const bucket = trimSetting(config.bucket);
	const accessKeyId = trimSetting(config.accessKeyId);
	const accessKeySecret = trimSetting(config.accessKeySecret);
	if (!region || !bucket || !accessKeyId || !accessKeySecret) throw new Error("阿里云 OSS 参数不完整");
	const url = "https://" + bucket + "." + region + ".aliyuncs.com/" + encodeImageKeyPath(key);
	const date = new Date().toUTCString();
	const stringToSign = ["DELETE", "", "", date, "/" + bucket + "/" + key].join("\n");
	const signature = crypto.createHmac("sha1", accessKeySecret).update(stringToSign).digest("base64");
	const response = await requestUrl({
		url: url,
		method: "DELETE",
		headers: { "Authorization": "OSS " + accessKeyId + ":" + signature, "Date": date },
		throw: false,
	});
	if (response.status < 200 || response.status >= 300) throw new Error("删除 OSS 对象失败 (" + response.status + ")");
}

async function deleteCosImageObject(config, key) {
	const region = trimSetting(config.region);
	const bucket = trimSetting(config.bucket);
	const secretId = trimSetting(config.secretId);
	const secretKey = trimSetting(config.secretKey);
	if (!region || !bucket || !secretId || !secretKey) throw new Error("腾讯云 COS 参数不完整");
	const host = bucket + ".cos." + region + ".myqcloud.com";
	const url = "https://" + host + "/" + encodeImageKeyPath(key);
	const authorization = buildCosAuthorization(secretId, secretKey, host, key, "delete");
	const response = await requestUrl({ url: url, method: "DELETE", headers: { "Authorization": authorization }, throw: false });
	if (response.status < 200 || response.status >= 300) throw new Error("删除 COS 对象失败 (" + response.status + ")");
}

async function deleteRemoteImageObject(target, config, key) {
	if (target === "CLOUDFLARE_R2" || target === "AWS_S3") return deleteS3CompatibleImageObject(target, config, key);
	if (target === "ALIYUN_OSS") return deleteOssImageObject(config, key);
	if (target === "TENCENTCLOUD_COS") return deleteCosImageObject(config, key);
	throw new Error("当前目标存储不支持删除图片");
}

async function uploadImage(file, target, config, pathContext) {
	const key = createImageObjectKey(config.path, file && file.name ? file.name : "image", pathContext);
	const arrayBuffer = await file.arrayBuffer();
	const buffer = Buffer.from(arrayBuffer);
	if (target === "CLOUDFLARE_R2" || target === "AWS_S3") {
		return uploadImageToS3Compatible(target, config, file, key, arrayBuffer, buffer);
	}
	if (target === "ALIYUN_OSS") return uploadImageToAliyunOss(config, file, key, arrayBuffer, buffer);
	if (target === "TENCENTCLOUD_COS") return uploadImageToTencentCos(config, file, key, arrayBuffer, buffer);
	throw new Error("未知的目标存储");
}

module.exports = {
	IMAGE_FILE_EXTENSION_PATTERN,
	IMAGE_MIME_TYPES,
	getImageStoreConfigError,
	buildImageObjectPublicUrl,
	getImageContentType,
	listRemoteImageObjects,
	deleteRemoteImageObject,
	uploadImage,
};
