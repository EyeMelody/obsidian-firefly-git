"use strict";

function installRootSort(view, vaultRoot, getPinnedPath) {
	const original = view.getSortedFolderItems;
	if (typeof original !== "function" || typeof view.requestSort !== "function") return;

	const sort = function (folder, ...args) {
		const items = original.call(this, folder, ...args);
		const pinnedPath = folder === vaultRoot ? getPinnedPath() : null;
		if (!pinnedPath) return items;
		const index = items.findIndex(item => item.file?.path === pinnedPath);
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

module.exports = { installRootSort };
