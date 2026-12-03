import { abstractSource, effectGroups, height, palettes, previewSeed, renderCover, width } from "./cover-art.mjs";

const fileTypes = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
};
const folderPermission = { mode: "readwrite" };

async function coverFolder(handle) {
    const database = await new Promise((resolve, reject) => {
        const request = indexedDB.open("midnight-fugue-cover-editor", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("settings");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        return await new Promise((resolve, reject) => {
            const transaction = database.transaction("settings", handle ? "readwrite" : "readonly");
            const settings = transaction.objectStore("settings");
            const request = handle ? settings.put(handle, "blogFolder") : settings.get("blogFolder");
            transaction.oncomplete = () => resolve(request.result);
            transaction.onabort = () => reject(transaction.error);
            transaction.onerror = () => reject(transaction.error);
        });
    } finally {
        database.close();
    }
}

async function fingerprint(blob) {
    const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return Array.from(new Uint8Array(digest).subarray(0, 6), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function writeFile(directory, name, contents) {
    const handle = await directory.getFileHandle(name, { create: true });
    const stream = await handle.createWritable();
    try {
        await stream.write(contents);
        await stream.close();
    } catch (error) {
        await stream.abort().catch(() => {});
        throw error;
    }
}

async function prunePostCovers(directory, key, posts) {
    const used = new Set(Object.values(posts).map(post => post.image));
    const prefix = key + "-";
    for await (const [name, entry] of directory.entries()) {
        if (entry.kind !== "file" || !name.startsWith(prefix) || !/^[a-f0-9]{12}\.webp$/.test(name.slice(prefix.length))) continue;
        if (!used.has("covers/" + name)) await directory.removeEntry(name);
    }
}

async function readImage(blob) {
    const image = await createImageBitmap(blob);
    try {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        const scale = Math.max(width / image.width, height / image.height);
        const w = image.width * scale;
        const h = image.height * scale;
        context.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
        return context.getImageData(0, 0, width, height).data;
    } finally {
        image.close();
    }
}

function encodeCover(canvas) {
    return new Promise((resolve, reject) => {
        canvas.toBlob(blob => {
            if (blob?.type === "image/webp") resolve(blob);
            else reject(new Error("This browser could not encode the cover as WebP."));
        }, "image/webp", 0.86);
    });
}

function setup(editor) {
    const post = editor.closest(".post-with-cover");
    const imageFrame = post.querySelector(".post-cover-image");
    const status = editor.querySelector("[role=status]");
    const effect = editor.querySelector("[name=effect]");
    const palette = editor.querySelector("[name=palette]");
    const swatches = ["ink", "midtone", "paper"].map(name => editor.querySelector(`[name=${name}]`));
    const variation = editor.querySelector("[name=variation]");
    const variationValue = editor.querySelector(".cover-variation-value");
    const file = editor.querySelector("[name=file]");
    const alt = editor.querySelector("[name=alt]");
    const save = editor.querySelector("[data-action=save]");
    const connect = editor.querySelector("[data-action=connect]");
    const abstract = editor.querySelector("[data-action=abstract]");
    const { key, source, post: postPath } = editor.dataset;
    const recipe = JSON.parse(editor.dataset.recipe);
    let sourcePath = recipe.source || "";
    let pendingFile;
    let pixels;
    let request = 0;
    let root;
    let rendered;
    let previewRequested = false;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.setAttribute("aria-hidden", "true");
    const context = canvas.getContext("2d");
    for (const [label, group] of Object.entries(effectGroups)) {
        const options = document.createElement("optgroup");
        options.label = label;
        for (const [value, name] of Object.entries(group)) options.append(new Option(name, value));
        effect.append(options);
    }
    for (const name of Object.keys(palettes)) palette.add(new Option(name));
    palette.add(new Option("Custom"));
    const baseSeed = Number.parseInt(editor.dataset.seed.slice(0, 8), 16);
    effect.value = recipe.effect || "bayer";
    palette.value = recipe.palette || Object.keys(palettes)[baseSeed % Object.keys(palettes).length];
    function setSwatches(colors) {
        swatches.forEach((swatch, index) => { swatch.value = colors[index]; });
    }
    setSwatches(recipe.colors || palettes[palette.value]);
    let savedSeed = recipe.seed ?? previewSeed(baseSeed);
    let previewFrame;
    editor.hidden = false;

    function render() {
        previewRequested = true;
        if (sourcePath && !pixels) return;
        const seedValue = previewSeed(savedSeed, Number(variation.value) - 1);
        const colors = swatches.map(swatch => swatch.value);
        const frame = renderCover(pixels || abstractSource(seedValue), effect.value, colors, seedValue);
        context.putImageData(new ImageData(frame, width, height), 0, 0);
        if (!canvas.isConnected) imageFrame.append(canvas);
        const [ink, midtone, paper] = colors;
        post.style.setProperty("--cover-ink", ink);
        post.style.setProperty("--cover-midtone", midtone);
        post.style.setProperty("--cover-paper", paper);
        post.dataset.effect = effect.value;
        post.dataset.palette = palette.value;
        rendered = { effect: effect.value, palette: palette.value, seed: seedValue, colors };
    }

    async function loadSource(blob, revision) {
        const decoded = await readImage(blob);
        if (revision !== request) return false;
        pixels = decoded;
        return true;
    }

    function schedulePreview() {
        cancelAnimationFrame(previewFrame);
        previewFrame = requestAnimationFrame(render);
    }

    effect.addEventListener("change", render);
    palette.addEventListener("change", () => {
        if (palettes[palette.value]) setSwatches(palettes[palette.value]);
        render();
    });
    for (const swatch of swatches) {
        swatch.addEventListener("input", () => {
            palette.value = "Custom";
            schedulePreview();
        });
    }
    variation.addEventListener("input", () => {
        variationValue.textContent = `${variation.value} / ${variation.max}`;
        schedulePreview();
    });
    file.addEventListener("change", async () => {
        const selected = file.files[0];
        if (!selected) return;
        if (!fileTypes[selected.type]) {
            status.textContent = "Choose a JPEG, PNG, WebP, GIF, or AVIF image.";
            file.value = "";
            return;
        }
        try {
            if (!await loadSource(selected, ++request)) return;
            pendingFile = selected;
            render();
            status.textContent = "Source image ready.";
        } catch {
            status.textContent = "This source image could not be opened.";
        }
    });

    abstract.addEventListener("click", () => {
        request++;
        pixels = pendingFile = undefined;
        sourcePath = alt.value = file.value = "";
        render();
        status.textContent = "Using procedural artwork.";
    });

    function showFolderConnection(connected) {
        connect.hidden = connected;
        connect.textContent = root ? "Reconnect blog folder" : "Connect blog folder";
    }

    async function connectFolder() {
        connect.disabled = true;
        try {
            const folder = root || await window.showDirectoryPicker({
                id: "midnight-fugue",
                ...folderPermission,
            });
            if (root && await folder.requestPermission(folderPermission) !== "granted") {
                status.textContent = "Allow access to the blog folder to keep your cover.";
                return;
            }
            await folder.getFileHandle("hugo.toml");
            const data = await folder.getDirectoryHandle("data");
            await data.getFileHandle("covers.json");
            root = folder;
            showFolderConnection(true);
            status.textContent = "Blog folder connected. Click Keep for publishing to save your choice.";
            await coverFolder(root).catch(() => {
                status.textContent = "Blog folder connected for this page. Click Keep for publishing to save your choice.";
            });
        } catch (error) {
            if (error.name !== "AbortError") {
                root = undefined;
                showFolderConnection(false);
                status.textContent = error.name === "NotFoundError"
                    ? "Choose the blog folder that contains hugo.toml and data/covers.json."
                    : "Could not connect the blog folder. " + error.message;
            }
        } finally {
            connect.disabled = false;
        }
    }

    async function saveCover() {
        if (typeof window.showDirectoryPicker !== "function") {
            status.textContent = "Open this localhost page in Chrome or Edge to keep the cover.";
            return;
        }
        if (!root) {
            status.textContent = "Click Connect blog folder first, then Keep for publishing.";
            return;
        }
        save.disabled = true;
        try {
            if (await root.queryPermission(folderPermission) !== "granted") {
                showFolderConnection(false);
                status.textContent = "Reconnect the blog folder, then click Keep for publishing.";
                return;
            }
            const data = await root.getDirectoryHandle("data");
            const registryFile = await data.getFileHandle("covers.json");
            const segments = postPath.split("/");
            const postFilename = segments.pop();
            let directory = await root.getDirectoryHandle("content");
            for (const segment of segments) directory = await directory.getDirectoryHandle(segment);
            await directory.getFileHandle(postFilename);
            if (sourcePath && !pixels) throw new Error("Choose a source image or use abstract art.");
            render();
            const editedSource = pendingFile;
            const nextRecipe = { source: sourcePath, alt: alt.value.trim(), ...rendered };
            const image = await encodeCover(canvas);
            const imageName = key + "-" + await fingerprint(image) + ".webp";
            nextRecipe.image = "covers/" + imageName;
            const assets = await root.getDirectoryHandle("assets");
            const covers = await assets.getDirectoryHandle("covers", { create: true });

            const cleaned = await navigator.locks.request("midnight-fugue-cover-save", async () => {
                const registry = JSON.parse(await (await registryFile.getFile()).text());
                if (registry.version !== 1 || !registry.posts) {
                    throw new Error("Select the midnight fugue blog folder.");
                }
                if (editedSource) {
                    const sources = await assets.getDirectoryHandle("cover-sources", { create: true });
                    const name = key + "-" + await fingerprint(editedSource) + "." + fileTypes[editedSource.type];
                    await writeFile(sources, name, editedSource);
                    nextRecipe.source = "assets/cover-sources/" + name;
                }
                const alreadyUsed = Object.values(registry.posts).some(post => post.image === nextRecipe.image);
                await writeFile(covers, imageName, image);
                registry.posts[key] = nextRecipe;
                try {
                    await writeFile(data, registryFile.name, JSON.stringify(registry, null, 2) + "\n");
                } catch (error) {
                    if (!alreadyUsed) await covers.removeEntry(imageName).catch(() => {});
                    throw error;
                }
                return prunePostCovers(covers, key, registry.posts).then(() => true, () => false);
            });
            sourcePath = nextRecipe.source;
            if (pendingFile === editedSource) pendingFile = undefined;
            savedSeed = nextRecipe.seed;
            variation.value = "1";
            variationValue.textContent = `1 / ${variation.max}`;
            status.textContent = cleaned
                ? "Cover kept for publishing. Hugo will use it on the next build."
                : "Cover kept for publishing. An older cover could not be removed.";
        } catch (error) {
            if (error.name !== "AbortError") {
                if (error.name === "NotFoundError") {
                    root = undefined;
                    showFolderConnection(false);
                } else if (error.name === "NotAllowedError") {
                    showFolderConnection(false);
                }
                status.textContent = error.name === "NotFoundError"
                    ? "Reconnect the blog folder that contains this post."
                    : "Cover could not be saved. " + error.message;
            }
        } finally {
            save.disabled = false;
        }
    }
    save.addEventListener("click", saveCover);

    if (typeof window.showDirectoryPicker === "function") {
        connect.addEventListener("click", connectFolder);
        coverFolder().then(async folder => {
            root = folder;
            showFolderConnection(Boolean(root) && await root.queryPermission(folderPermission) === "granted");
        }).catch(() => {
            root = undefined;
            showFolderConnection(false);
        }).finally(() => { connect.disabled = false; });
    } else {
        connect.hidden = true;
    }

    if (source) {
        const revision = request;
        save.disabled = true;
        fetch(source)
            .then(response => {
                if (!response.ok) throw new Error("Source image unavailable");
                return response.blob();
            })
            .then(blob => loadSource(blob, revision))
            .then(loaded => { if (loaded && previewRequested) render(); })
            .catch(() => {
                if (revision === request) status.textContent = "Source image unavailable. Choose a new source or use abstract art.";
            })
            .finally(() => { save.disabled = false; });
    } else if (!recipe.image) {
        render();
    }
}

const editor = document.querySelector(".cover-editor");
if (editor && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) setup(editor);
