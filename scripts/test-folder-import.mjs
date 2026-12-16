import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";

const appUrl = process.env.TOMTE_TEST_URL ?? "http://127.0.0.1:5187";
const group = process.argv[2] ?? "all";
assert.ok(["all", "scale", "limits", "faults", "exports"].includes(group));
const production = process.env.TOMTE_PRODUCTION === "1";
assert.ok(
  !production || ["scale", "exports"].includes(group),
  "production mode supports the scale and exports suites",
);
const timeout = 120_000;
const mib = 1024 * 1024;
const browser = await chromium.launch({
  ...(process.env.TOMTE_TEST_BROWSER
    ? { executablePath: process.env.TOMTE_TEST_BROWSER }
    : {}),
});
const temp = await realpath(tmpdir());
const fixtureRoot = await mkdtemp(join(temp, "tomte-folder-import-"));

console.log(
  JSON.stringify({ browser: browser.version(), group, appUrl, production }),
);

async function fixture(
  name,
  { count = 0, depth = 1, bytes = 0, segment = "nested" } = {},
) {
  const root = join(fixtureRoot, name);
  await mkdir(root);
  for (let first = 0; first < count; first += 100) {
    const directory =
      depth === 0
        ? root
        : join(root, String(first / 100), ...Array(depth - 1).fill(segment));
    await mkdir(directory, { recursive: true });
    await Promise.all(
      Array.from({ length: Math.min(100, count - first) }, (_, offset) => {
        const index = first + offset;
        return writeFile(
          join(directory, `file-${index}.txt`),
          `fixture-${index}`,
        );
      }),
    );
  }
  if (bytes) {
    await writeFile(join(root, "large.txt"), Buffer.alloc(bytes, 120));
  }
  return root;
}

async function runCase(name, execute, setup) {
  const context = await browser.newContext({ locale: "ru-RU" });
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  const errors = [];
  let phase = "open app";
  let diagnostics;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("crash", () => errors.push("renderer crash"));
  const navigations = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) {
      navigations.push(Math.round(performance.now() - started));
    }
  });
  const started = performance.now();
  try {
    await page.addInitScript((useDirectoryPicker) => {
      localStorage.setItem("tomte:onboarded", "2");
      localStorage.setItem("projectTreeOpen", "true");
      if (!useDirectoryPicker) delete window.showDirectoryPicker;
    }, Boolean(setup));
    if (setup) await page.addInitScript(setup);
    await page.goto(appUrl);
    await page
      .getByRole("button", { name: "Открыть папку", exact: true })
      .waitFor();
    await waitForProject(page);
    phase = "execute case";
    const result = await execute(page, context, (value, details) => {
      phase = value;
      if (details) diagnostics = details;
    });
    console.log(
      JSON.stringify({
        name,
        ...result,
        errors,
        navigations,
        wallMs: Math.round(performance.now() - started),
      }),
    );
  } catch (error) {
    console.log(
      JSON.stringify({
        name,
        failure: error.message,
        phase,
        diagnostics,
        errors,
        navigations,
        wallMs: Math.round(performance.now() - started),
      }),
    );
    process.exitCode = 1;
  } finally {
    await context.close();
  }
}

async function waitForProject(page) {
  if (production) {
    await page.waitForFunction(() =>
      localStorage.getItem("tomte:lastProjectId"),
    );
    return;
  }
  await expect
    .poll(
      async () => {
        return page
          .evaluate(async () => {
            const { activeProject } = await import("/src/stores/index.ts");
            let ready = false;
            activeProject.subscribe((project) => (ready = Boolean(project)))();
            return ready;
          })
          .catch(() => false);
      },
      { timeout },
    )
    .toBe(true);
}

async function openInput(page, path, capturePaths = false) {
  const input = page.locator("input[webkitdirectory]");
  await input.evaluate((element, capturePaths) => {
    window.importedFileCount = null;
    element.addEventListener(
      "change",
      (event) => {
        window.importedFileCount = event.target.files.length;
        if (capturePaths) {
          window.importedPaths = Array.from(
            event.target.files,
            (file) => file.name,
          );
        }
      },
      { capture: true, once: true },
    );
  }, capturePaths);
  await input.setInputFiles(path, { timeout });
  return page.evaluate(() => window.importedFileCount);
}

function waitForTree(page, rootName) {
  return page
    .locator('[data-tour="tree"]')
    .getByText(rootName, { exact: true })
    .waitFor();
}

function waitForImportIdle(page) {
  return page.waitForFunction(() => {
    const button = document.querySelector(
      '[data-tour="tree"] button[aria-label="Открыть папку"]',
    );
    return button && !button.disabled;
  });
}

function toggleCheckbox(page, name) {
  const tree = page.locator('[data-tour="tree"]');
  if (name === "Выбрать все файлы дерева") {
    return tree.locator(`label:has(> input[aria-label="${name}"])`).click();
  }
  return tree
    .getByRole("checkbox", { name, exact: true })
    .locator("xpath=..")
    .click();
}

async function state(page, samplePath) {
  return page.evaluate(
    async ({ samplePath, production }) => {
      let active;
      let selected;
      let stored;
      if (production) {
        const id = localStorage.getItem("tomte:lastProjectId");
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open("tomte-projects-db");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          const tx = db.transaction(["projects", "trees"]);
          const read = (store) =>
            new Promise((resolve, reject) => {
              const request = tx.objectStore(store).get(id);
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
          const [meta, tree] = await Promise.all([
            read("projects"),
            read("trees"),
          ]);
          stored = {
            totalSize: meta?.totalSize,
            projectTreeSource: tree?.source,
          };
        } finally {
          db.close();
        }
      } else {
        const { activeProject, selectedProjectFiles } =
          await import("/src/stores/index.ts");
        const { loadProject } = await import("/src/utils/projectDb.ts");
        activeProject.subscribe((value) => (active = value))();
        selectedProjectFiles.subscribe((value) => (selected = value))();
        stored = await loadProject(active.id);
      }

      async function summarize(source) {
        if (!source) return null;
        let dirs = 0;
        let files = 0;
        let withBytes = 0;
        let bytes = 0;
        let sample;
        const stack = [...source.nodes];
        while (stack.length) {
          const node = stack.pop();
          if (node.type === "directory") {
            dirs++;
            for (const child of node.children) stack.push(child);
          } else {
            files++;
            if (node.fileRef instanceof File) {
              withBytes++;
              bytes += node.fileRef.size;
            }
            if (node.path === samplePath) {
              sample =
                node.fileRef instanceof File
                  ? await node.fileRef.slice(0, 40).text()
                  : null;
            }
          }
        }
        return {
          root: source.rootName,
          declared: source.fileCount,
          files,
          dirs,
          withBytes,
          bytes,
          sample,
        };
      }

      return {
        active: active ? await summarize(active.projectTreeSource) : undefined,
        stored: await summarize(stored?.projectTreeSource),
        projectBytes: stored?.totalSize,
        selected: selected?.length,
        treeElements: document
          .querySelector('[data-tour="tree"]')
          .getElementsByTagName("*").length,
      };
    },
    { samplePath, production },
  );
}

function selectedExportPaths(page) {
  return page.evaluate(async () => {
    const { projectTreeNodes, selectedProjectFiles } =
      await import("/src/stores/index.ts");
    const { getSelectedTreeFilesAsAttachments } =
      await import("/src/utils/projectTree.ts");
    let nodes;
    let selected;
    projectTreeNodes.subscribe((value) => (nodes = value))();
    selectedProjectFiles.subscribe((value) => (selected = value))();
    const files = await getSelectedTreeFilesAsAttachments(nodes, selected);
    return { requested: selected, returned: files.map((file) => file.name) };
  });
}

async function scaleCase(count, depth, extraBytes = 0) {
  const name = `scale-${count}-depth-${depth}${extraBytes ? `-extra-${extraBytes / mib}MiB` : ""}`;
  const path = await fixture(name, { count, depth, bytes: extraBytes });
  const expectedFiles = count + Number(extraBytes > 0);
  await runCase(name, async (page, _context, markPhase) => {
    markPhase("import directory");
    let start = performance.now();
    const browserFiles = await openInput(page, path);
    assert.equal(
      browserFiles,
      expectedFiles,
      "files delivered by the directory input",
    );
    await waitForTree(page, name);
    await waitForImportIdle(page);
    const importMs = Math.round(performance.now() - start);
    const samplePath =
      depth === 0 ? "file-0.txt" : `0/${"nested/".repeat(depth - 1)}file-0.txt`;
    const before = await state(page, samplePath);
    if (!production) assert.equal(before.active.files, expectedFiles);
    assert.equal(before.stored.withBytes, expectedFiles);
    assert.equal(before.stored.sample, "fixture-0");
    markPhase("select all", { browserFiles, importMs, ...before });
    start = performance.now();
    await toggleCheckbox(page, "Выбрать все файлы дерева");
    await expect(
      page.locator('[data-tour="tree"] .tree-section-header'),
    ).toContainText(`${expectedFiles}/${expectedFiles}`, { timeout });
    const selectMs = Math.round(performance.now() - start);
    markPhase("reload and verify", {
      browserFiles,
      importMs,
      selectMs,
      ...before,
    });
    start = performance.now();
    await page.reload();
    await waitForTree(page, name);
    const reloaded = await state(page, samplePath);
    const reloadMs = Math.round(performance.now() - start);
    assert.deepEqual(reloaded.active ?? reloaded.stored, before.stored);
    return { browserFiles, importMs, selectMs, reloadMs, ...before };
  });
}

async function sizeCase(name, bytes, action) {
  const root = await fixture(name, { count: 1, bytes });
  await runCase(name, async (page) => {
    await openInput(page, root);
    let prompt = null;
    if (action) {
      const confirmation = page.getByRole("alertdialog", {
        name: "Превышен лимит проекта",
      });
      await confirmation.waitFor();
      prompt = await confirmation.innerText();
      await confirmation.getByRole("button", { name: action }).click();
    }
    await waitForImportIdle(page);
    const result = await state(page, "large.txt");
    const expected = action === "Отмена" ? null : name;
    assert.equal(result.stored?.root ?? null, expected);
    if (expected) {
      assert.equal(result.stored.files, 2);
      assert.equal(result.stored.withBytes, action ? 0 : 2);
      await page.reload();
      await waitForTree(page, name);
      assert.deepEqual((await state(page, "large.txt")).active, result.stored);
    }
    return { bytes, prompt, ...result };
  });
}

async function chooseExport(page, menuItem) {
  await page.getByRole("button", { name: "Экспорт", exact: true }).click();
  await page.getByRole("menuitem", { name: menuItem, exact: true }).click();
}

async function exportCase(count, bytes) {
  const name = `export-${count}-${bytes / mib}MiB`;
  const root = await fixture(name, { count, depth: 0, bytes });
  const specialFiles = {
    "empty.txt": "",
    "fences.md": "first\n```\nпример\n```\nlast",
  };
  await Promise.all(
    Object.entries(specialFiles).map(([path, value]) =>
      writeFile(join(root, path), value),
    ),
  );
  const expectedFiles =
    count + Object.keys(specialFiles).length + Number(bytes > 0);

  await runCase(name, async (page, _context, markPhase) => {
    markPhase("import directory");
    const start = performance.now();
    assert.equal(await openInput(page, root), expectedFiles);
    await waitForTree(page, name);
    await waitForImportIdle(page);
    const importMs = Math.round(performance.now() - start);
    markPhase("select and export", { importMs, expectedFiles });
    await toggleCheckbox(page, "Выбрать все файлы дерева");
    await expect(
      page.locator('[data-tour="tree"] .tree-section-header'),
    ).toContainText(`${expectedFiles}/${expectedFiles}`, { timeout });
    if (count === 0 || count === 1000) {
      for (const format of [
        "PDF Документ",
        "DOCX Документ",
        "DOCX по ГОСТ 7.32",
        "PNG Изображение",
      ]) {
        await chooseExport(page, format);
        const dialog = page.getByRole("dialog");
        await expect(dialog).toContainText(
          count === 0 ? /Слишком большой объём/ : /Слишком много файлов/,
        );
        await dialog.getByRole("button", { name: "Понятно" }).click();
      }
    }

    const exportStarted = performance.now();
    const downloadPromise = page.waitForEvent("download", { timeout });
    await chooseExport(page, "Markdown");
    const download = await downloadPromise;
    const downloaded = await readFile(await download.path(), "utf8");
    const exportMs = Math.round(performance.now() - exportStarted);
    const matches = [
      ...downloaded.matchAll(/^### 📄 `([^`]+)`\n\n(`{3,})[^\n]*\n/gm),
    ];
    assert.equal(matches.length, expectedFiles);
    const paths = new Set();
    let largeHash;
    for (let index = 0; index < matches.length; index++) {
      const match = matches[index];
      const [, path, fence] = match;
      assert.ok(!paths.has(path), `Duplicate export section: ${path}`);
      paths.add(path);
      const end = matches[index + 1]?.index ?? downloaded.length;
      const suffix = `\n${fence}\n\n`;
      assert.equal(downloaded.slice(end - suffix.length, end), suffix, path);
      const body = downloaded.slice(
        match.index + match[0].length,
        end - suffix.length,
      );
      if (path === "large.txt") {
        const hash = (value) =>
          createHash("sha256").update(value).digest("hex");
        largeHash = hash(body);
        assert.equal(largeHash, hash(await readFile(join(root, path))));
      } else if (Object.hasOwn(specialFiles, path)) {
        assert.equal(body, specialFiles[path], path);
      } else {
        const fileIndex = Number(/^file-(\d+)\.txt$/.exec(path)?.[1]);
        assert.ok(fileIndex >= 0 && fileIndex < count, path);
        assert.equal(body, `fixture-${fileIndex}`, path);
      }
    }
    return {
      selected: expectedFiles,
      verified: paths.size,
      importMs,
      exportMs,
      downloadedBytes: Buffer.byteLength(downloaded),
      largeHash,
    };
  });
}

async function docxExportCase() {
  const root = await fixture("docx-limit", { count: 19, depth: 0 });
  await writeFile(join(root, "empty.txt"), "");
  await runCase("docx-limit", async (page) => {
    await openInput(page, root);
    await waitForTree(page, "docx-limit");
    await waitForImportIdle(page);
    await toggleCheckbox(page, "Выбрать все файлы дерева");
    const formats = [];
    for (const format of ["DOCX Документ", "DOCX по ГОСТ 7.32"]) {
      const received = page.waitForEvent("download", { timeout });
      await chooseExport(page, format);
      const download = await received;
      const xml = strFromU8(
        unzipSync(await readFile(await download.path()))["word/document.xml"],
      );
      assert.match(xml, /empty\.txt/);
      for (let index = 0; index < 19; index++) {
        assert.match(xml, new RegExp(`file-${index}\\.txt`));
        assert.match(xml, new RegExp(`>fixture-${index}<`));
      }
      formats.push(format);
    }
    return { selected: 20, verified: 20, formats };
  });
}

async function binaryExportCase() {
  const root = await fixture("binary-export", { count: 1, depth: 0 });
  await writeFile(join(root, "binary.dat"), Buffer.from([255, 0, 3]));
  await runCase("binary-export", async (page) => {
    let downloadCount = 0;
    page.on("download", () => downloadCount++);
    await openInput(page, root);
    await waitForTree(page, "binary-export");
    await waitForImportIdle(page);
    await toggleCheckbox(page, "Выбрать все файлы дерева");
    await chooseExport(page, "Markdown");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(/binary\.dat.*UTF-8/s);
    assert.equal(downloadCount, 0);
    return { selected: 2, downloadCount, message: await dialog.innerText() };
  });
}

async function run() {
  if (group === "all" || group === "exports") {
    await docxExportCase();
    await binaryExportCase();
    await exportCase(1000, 0);
    await exportCase(0, 49 * mib);
    await exportCase(5000, 45 * mib);
    await exportCase(20000, 0);
  }
  if (group === "all" || group === "scale") {
    const requestedCounts =
      process.env.TOMTE_SCALE_COUNTS?.split(",").map(Number);
    for (const [count, depth] of [
      [1_000, 4],
      [5_000, 2],
      [10_000, 0],
      [20_000, 0],
    ]) {
      if (!requestedCounts || requestedCounts.includes(count)) {
        await scaleCase(count, depth);
      }
    }
  }

  if (group === "all" || group === "limits") {
    await sizeCase("under-limit", 49 * mib, null);
    await sizeCase(
      "nominal-limit-minus-1KiB",
      50 * mib - 1024,
      "Сохранить структуру",
    );
    await sizeCase("over-limit-cancel", 60 * mib, "Отмена");
    await sizeCase("over-limit-structure", 100 * mib, "Сохранить структуру");
    await scaleCase(5_000, 2, 45 * mib);
  }

  if (group === "all" || group === "faults") {
    const empty = await fixture("empty-folder");
    await runCase("empty-folder-input", async (page) => {
      const browserFiles = await openInput(page, empty);
      await waitForImportIdle(page);
      await expect(page.locator('[data-tour="tree"]')).toContainText(
        "нет доступных файлов",
      );
      return { browserFiles, ...(await state(page)) };
    });

    const deep = await fixture("long-windows-path", { count: 1, depth: 32 });
    await runCase("long-windows-path", async (page) => {
      const samplePath = `0/${"nested/".repeat(31)}file-0.txt`;
      const browserFiles = await openInput(page, deep);
      await waitForImportIdle(page);
      return {
        absolutePathLength: join(deep, samplePath).length,
        browserFiles,
        ...(await state(page, samplePath)),
      };
    });

    const shortDeep = await fixture("short-path-deep-tree", {
      count: 1,
      depth: 32,
      segment: "d",
    });
    await runCase("short-path-deep-tree", async (page) => {
      const samplePath = `0/${"d/".repeat(31)}file-0.txt`;
      const browserFiles = await openInput(page, shortDeep);
      await waitForImportIdle(page);
      return {
        absolutePathLength: join(shortDeep, samplePath).length,
        browserFiles,
        ...(await state(page, samplePath)),
      };
    });

    const paths = await fixture("mixed-path-lengths");
    const names = [200, 255, 259, 260, 261, 270].map((length) => ({
      length,
      name: `${length}-${"x".repeat(length - paths.length - 9)}.txt`,
    }));
    await Promise.all(
      names.map(({ name }) => writeFile(join(paths, name), "fixture")),
    );
    await runCase("mixed-path-lengths", async (page) => {
      const browserFiles = await openInput(page, paths, true);
      await waitForImportIdle(page);
      const imported = await page.evaluate(() => window.importedPaths ?? []);
      return {
        browserFiles,
        paths: names.map(({ length, name }) => ({
          length,
          delivered: imported.includes(name),
        })),
        ...(await state(page)),
      };
    });

    const changed = await fixture("source-changed-after-save", {
      count: 1,
      depth: 0,
    });
    await runCase("source-changed-after-save", async (page) => {
      await openInput(page, changed);
      await waitForTree(page, "source-changed-after-save");
      await waitForImportIdle(page);
      const before = await state(page, "file-0.txt");
      await rm(join(changed, "file-0.txt"));
      await page.reload();
      await waitForProject(page);
      const after = await state(page);
      await toggleCheckbox(page, "Выбрать все файлы дерева");
      const exportPaths = await selectedExportPaths(page);
      assert.deepEqual(exportPaths.returned, ["file-0.txt"]);
      assert.equal(
        (await state(page, "file-0.txt")).stored.sample,
        before.stored.sample,
      );
      return {
        before: before.stored,
        after: after.active,
        exportPaths,
      };
    });

    const hidden = await fixture("hidden-folders", { count: 1, depth: 0 });
    await mkdir(join(hidden, ".github"));
    await mkdir(join(hidden, "build"));
    await mkdir(join(hidden, "empty-subfolder"));
    await writeFile(join(hidden, ".github", "workflow.yml"), "workflow");
    await writeFile(join(hidden, "build", "index.txt"), "generated");
    await writeFile(join(hidden, ".gitignore"), "build/\n");
    await runCase("default-vs-full-and-gitignore", async (page) => {
      await openInput(page, hidden);
      await waitForTree(page, "hidden-folders");
      await waitForImportIdle(page);
      const regular = await state(page, ".gitignore");
      await toggleCheckbox(page, "Включать скрытые и служебные файлы и папки");
      await openInput(page, hidden);
      await waitForImportIdle(page);
      const complete = await state(page, ".github/workflow.yml");
      await toggleCheckbox(page, "Выбрать все файлы дерева");
      const selected = (await state(page)).selected;
      assert.equal(regular.stored.files, 2);
      assert.equal(complete.stored.files, 4);
      assert.equal(selected, 3);
      return { regular, complete, selected };
    });

    await runCase(
      "native-handle-read-failure",
      async (page) => {
        await page
          .getByRole("button", { name: "Открыть папку", exact: true })
          .click();
        await waitForImportIdle(page);
        const tree = page.locator('[data-tour="tree"]');
        await expect(tree).toContainText(
          "Не удалось прочитать файл «unreadable.txt»",
        );
        const result = await state(page);
        assert.equal(result.stored, null);
        return { ...result, message: await tree.innerText() };
      },
      () => {
        window.showDirectoryPicker = async () => ({
          name: "native-handle",
          async *values() {
            yield {
              kind: "file",
              name: "readable.txt",
              getFile: async () => new File(["fixture"], "readable.txt"),
            };
            yield {
              kind: "file",
              name: "unreadable.txt",
              getFile: async () => {
                throw new DOMException(
                  "Test file disappeared",
                  "NotFoundError",
                );
              },
            };
          },
        });
      },
    );

    await runCase(
      "native-picker-permission-denied",
      async (page) => {
        await page
          .getByRole("button", { name: "Открыть папку", exact: true })
          .click();
        await page.getByText("Test access denied", { exact: true }).waitFor();
        return { displayedError: true, ...(await state(page)) };
      },
      () => {
        window.showDirectoryPicker = async () => {
          throw new DOMException("Test access denied", "NotAllowedError");
        };
      },
    );

    await runCase(
      "directory-handle-opfs",
      async (page) => {
        await page
          .getByRole("button", { name: "Открыть папку", exact: true })
          .click();
        await waitForTree(page, "opfs-directory");
        await waitForImportIdle(page);
        const result = await state(page, "f-149.txt");
        assert.equal(result.stored.files, 150);
        assert.equal(result.stored.dirs, 1);
        assert.equal(result.stored.withBytes, 150);
        return result;
      },
      () => {
        window.showDirectoryPicker = async () => {
          const root = await navigator.storage.getDirectory();
          const dir = await root.getDirectoryHandle("opfs-directory", {
            create: true,
          });
          await dir.getDirectoryHandle("empty", { create: true });
          for (let index = 0; index < 150; index++) {
            await dir.getFileHandle(`f-${index}.txt`, { create: true });
          }
          return dir;
        };
      },
    );

    await runCase(
      "switch-project-during-directory-scan",
      async (page) => {
        await page
          .getByRole("button", { name: "Открыть папку", exact: true })
          .click();
        await page.waitForFunction(() => window.finishDirectoryScan);
        const before = await page.evaluate(async () => {
          const { activeProject } = await import("/src/stores/index.ts");
          const { createNewProject } =
            await import("/src/utils/projectActions.ts");
          let project;
          activeProject.subscribe((value) => (project = value))();
          const originalId = project.id;
          await createNewProject("Project opened during import");
          activeProject.subscribe((value) => (project = value))();
          window.finishDirectoryScan();
          return { originalId, newId: project.id };
        });
        await waitForImportIdle(page);
        const result = await page.evaluate(async ({ originalId, newId }) => {
          const { loadProject } = await import("/src/utils/projectDb.ts");
          return {
            originalProjectTree:
              (await loadProject(originalId))?.projectTreeSource?.rootName ??
              null,
            newProjectTree:
              (await loadProject(newId))?.projectTreeSource?.rootName ?? null,
            visibleTree: document.querySelector('[data-tour="tree"]').innerText,
          };
        }, before);
        assert.equal(result.originalProjectTree, null);
        assert.equal(result.newProjectTree, null);
        assert.match(result.visibleTree, /был открыт другой проект/);
        return result;
      },
      () => {
        window.showDirectoryPicker = async () => ({
          name: "tree-selected-in-original-project",
          async *values() {
            await new Promise(
              (resolve) => (window.finishDirectoryScan = resolve),
            );
            yield {
              kind: "file",
              name: "test.txt",
              getFile: async () => new File(["fixture"], "test.txt"),
            };
          },
        });
      },
    );

    const quota = await fixture("quota-failure", { bytes: 9 * mib });
    const old = await fixture("previous-tree", { count: 1, depth: 0 });
    async function importWithStorageFault(
      page,
      startFault,
      importFolder = () => openInput(page, quota),
    ) {
      await openInput(page, old);
      await waitForTree(page, "previous-tree");
      await waitForImportIdle(page);
      await startFault();
      const browserFiles = await importFolder();
      await waitForImportIdle(page);
      const result = await state(page);
      const message = (await page.locator('[data-tour="tree"]').innerText())
        .split("\n")
        .slice(0, 8);
      await page.reload();
      await waitForProject(page);
      return {
        browserFiles,
        ...result,
        message,
        afterReload: (await state(page)).active,
      };
    }

    await runCase("indexeddb-quota-override", async (page, context) => {
      const cdp = await context.newCDPSession(page);
      return importWithStorageFault(page, () =>
        cdp.send("Storage.overrideQuotaForOrigin", {
          origin: new URL(appUrl).origin,
          quotaSize: 5 * mib,
        }),
      );
    });

    await runCase(
      "indexeddb-quota-memory-backed-file",
      async (page, context) => {
        const cdp = await context.newCDPSession(page);
        return importWithStorageFault(
          page,
          () =>
            cdp.send("Storage.overrideQuotaForOrigin", {
              origin: new URL(appUrl).origin,
              quotaSize: 5 * mib,
            }),
          () =>
            page.evaluate((size) => {
              const file = new File([new Uint8Array(size)], "memory.txt");
              Object.defineProperty(file, "webkitRelativePath", {
                value: "memory-backed/memory.txt",
              });
              const transfer = new DataTransfer();
              transfer.items.add(file);
              const input = document.querySelector("input[webkitdirectory]");
              input.files = transfer.files;
              input.dispatchEvent(new Event("change", { bubbles: true }));
              return transfer.files.length;
            }, 9 * mib),
        );
      },
    );

    await runCase("indexeddb-transaction-aborted", async (page) => {
      const result = await importWithStorageFault(page, () =>
        page.evaluate(() => {
          const put = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function (...args) {
            const request = put.apply(this, args);
            if (this.name === "trees") {
              request.addEventListener("success", () =>
                this.transaction.abort(),
              );
            }
            return request;
          };
        }),
      );
      assert.equal(result.active.root, "previous-tree");
      assert.equal(result.stored.root, "previous-tree");
      assert.equal(result.afterReload.root, "previous-tree");
      assert.match(result.message.join("\n"), /Не удалось сохранить проект/);
      return result;
    });

    await runCase("wide-metadata-and-stack", async (page) =>
      page.evaluate(async () => {
        const { calculateProjectSize, createEmptyProject } =
          await import("/src/utils/projectDb.ts");
        const rows = [];
        for (const count of [
          50_000, 100_000, 120_000, 125_000, 150_000, 250_000,
        ]) {
          const children = Array.from({ length: count }, (_, index) => {
            const name = `f-${index}.txt`;
            return { name, path: `dir/${name}`, type: "file", children: [] };
          });
          const project = {
            ...createEmptyProject(),
            projectTreeSource: {
              rootName: "generated",
              fileCount: count,
              nodes: [
                { name: "dir", path: "dir", type: "directory", children },
              ],
            },
          };
          try {
            rows.push({ count, bytes: calculateProjectSize(project) });
          } catch (error) {
            rows.push({ count, error: error.message });
          }
        }
        return { rows };
      }),
    );
  }
}

try {
  await run();
} finally {
  await browser.close();
  const resolvedFixture = await realpath(fixtureRoot);
  assert.equal(dirname(resolvedFixture), temp);
  assert.ok(basename(resolvedFixture).startsWith("tomte-folder-import-"));
  await rm(resolvedFixture, { recursive: true, force: true });
}
