// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from "vitest";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { openDB } from "idb";

import type { AttachedFile, Project } from "../../src/types";
import type { TreeNode } from "../../src/utils/projectTree";

type ProjectDb = typeof import("../../src/utils/projectDb");

const DB_NAME = "tomte-projects-db";

/** Каждый тест получает чистую базу и свежий модуль (у модуля свой кэш соединения). */
async function freshDb(): Promise<ProjectDb> {
  vi.resetModules();
  // После resetModules словарь заново определяет язык по окружению — возвращаем русский.
  (await import("../../src/lib/i18n")).locale.set("ru");
  return import("../../src/utils/projectDb");
}

function attachment(id: string, content = `content of ${id}`): AttachedFile {
  return {
    id,
    name: `${id}.txt`,
    size: content.length,
    type: "text",
    content,
    ext: "txt",
  };
}

function githubNode(path: string, token?: string): TreeNode {
  return {
    name: path.split("/").pop()!,
    path,
    type: "file",
    children: [],
    githubRef: {
      owner: "me",
      repo: "repo",
      branch: "main",
      ...(token ? { token } : {}),
    } as TreeNode["githubRef"],
  };
}

function makeProject(overrides: Partial<Project> = {}): Project {
  const now = "2024-01-01T00:00:00.000Z";
  return {
    id: "p1",
    name: "Test",
    files: [
      {
        id: "f1",
        name: "main",
        content: "<p>hi</p>",
        createdAt: now,
        updatedAt: now,
      },
    ],
    attachments: [],
    totalSize: 100,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

/** Читает сырые записи хранилищ, минуя projectDb. */
async function rawStores() {
  const db = await openDB(DB_NAME);
  const result = {
    projects: await db.getAll("projects"),
    attachments: await db.getAll("attachments"),
    trees: await db.getAll("trees"),
  };
  db.close();
  return result;
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

describe("projectDb: хранение по частям", () => {
  it("сохраняет и загружает проект целиком", async () => {
    const db = await freshDb();
    const project = makeProject({
      attachments: [attachment("a1"), attachment("a2")],
      projectTreeSource: {
        rootName: "repo",
        nodes: [githubNode("src/a.ts")],
        fileCount: 1,
      },
    });

    await db.saveProject(project);

    expect(await db.loadProject("p1")).toEqual(project);
  });

  it("раскладывает проект по трём хранилищам", async () => {
    const db = await freshDb();
    await db.saveProject(
      makeProject({
        attachments: [attachment("a1")],
        projectTreeSource: { rootName: "repo", nodes: [], fileCount: 0 },
      }),
    );

    const raw = await rawStores();
    expect(raw.projects).toHaveLength(1);
    expect(raw.projects[0]).not.toHaveProperty("attachments");
    expect(raw.projects[0]).not.toHaveProperty("projectTreeSource");
    expect(raw.projects[0].attachmentIds).toEqual(["a1"]);
    expect(raw.attachments).toEqual([
      expect.objectContaining({ id: "a1", projectId: "p1" }),
    ]);
    expect(raw.trees).toEqual([expect.objectContaining({ projectId: "p1" })]);
  });

  it("SAVE_META не трогает вложения и дерево", async () => {
    const db = await freshDb();
    const project = makeProject({
      attachments: [attachment("a1")],
      projectTreeSource: { rootName: "repo", nodes: [], fileCount: 0 },
    });
    await db.saveProject(project);

    // Подсовываем изменённые вложения: при SAVE_META они не должны записаться.
    await db.saveProject(
      {
        ...project,
        name: "Renamed",
        attachments: [attachment("a1", "CHANGED")],
        projectTreeSource: undefined,
      },
      db.SAVE_META,
    );

    const raw = await rawStores();
    expect(raw.projects[0].name).toBe("Renamed");
    expect(raw.attachments[0].content).toBe("content of a1");
    expect(raw.trees).toHaveLength(1);
  });

  it("put/delete вложений меняет только указанные записи", async () => {
    const db = await freshDb();
    const a1 = attachment("a1");
    const a2 = attachment("a2");
    const a3 = attachment("a3");
    await db.saveProject(makeProject({ attachments: [a1, a2] }));

    await db.saveProject(makeProject({ attachments: [a2, a3] }), {
      attachments: { put: [a3], delete: ["a1"] },
    });

    const loaded = await db.loadProject("p1");
    expect(loaded?.attachments.map((a) => a.id)).toEqual(["a2", "a3"]);
  });

  it("сохраняет порядок вложений", async () => {
    const db = await freshDb();
    const ids = ["z", "a", "m", "b"];
    await db.saveProject(
      makeProject({ attachments: ids.map((id) => attachment(id)) }),
    );

    const loaded = await db.loadProject("p1");
    expect(loaded?.attachments.map((a) => a.id)).toEqual(ids);
  });

  it('attachments: "all" удаляет лишние записи', async () => {
    const db = await freshDb();
    await db.saveProject(
      makeProject({ attachments: [attachment("a1"), attachment("a2")] }),
    );

    await db.saveProject(makeProject({ attachments: [] }), {
      attachments: "all",
    });

    expect((await rawStores()).attachments).toEqual([]);
  });

  it("tree: true удаляет дерево, если его больше нет", async () => {
    const db = await freshDb();
    const project = makeProject({
      projectTreeSource: { rootName: "repo", nodes: [], fileCount: 0 },
    });
    await db.saveProject(project);

    await db.saveProject(
      { ...project, projectTreeSource: undefined },
      { tree: true },
    );

    expect((await db.loadProject("p1"))?.projectTreeSource).toBeUndefined();
    expect((await rawStores()).trees).toEqual([]);
  });

  it("не сохраняет GitHub-токен в узлах дерева", async () => {
    const db = await freshDb();
    await db.saveProject(
      makeProject({
        githubConfig: {
          owner: "me",
          repo: "repo",
          branch: "main",
          token: "ghp_secret",
        },
        projectTreeSource: {
          rootName: "repo",
          nodes: [
            {
              name: "src",
              path: "src",
              type: "directory",
              children: [githubNode("src/a.ts", "ghp_secret")],
            },
          ],
          fileCount: 1,
        },
      }),
    );

    const raw = await rawStores();
    expect(JSON.stringify(raw.trees)).not.toContain("ghp_secret");
    // В настройках проекта токен остаётся.
    expect(raw.projects[0].githubConfig.token).toBe("ghp_secret");
  });

  it("бросает понятную ошибку, если запись не удалась", async () => {
    const db = await freshDb();
    const broken = makeProject({ name: (() => {}) as unknown as string });

    await expect(db.saveProject(broken)).rejects.toThrow(
      "Не удалось сохранить проект",
    );
  });

  it("loadProject возвращает null для несуществующего проекта", async () => {
    const db = await freshDb();
    expect(await db.loadProject("missing")).toBeNull();
  });

  it("deleteProject удаляет проект, его вложения и дерево", async () => {
    const db = await freshDb();
    await db.saveProject(
      makeProject({
        attachments: [attachment("a1")],
        projectTreeSource: { rootName: "repo", nodes: [], fileCount: 0 },
      }),
    );
    await db.saveProject(
      makeProject({ id: "p2", attachments: [attachment("b1")] }),
    );

    await db.deleteProject("p1");

    const raw = await rawStores();
    expect(raw.projects.map((p) => p.id)).toEqual(["p2"]);
    expect(raw.attachments.map((a) => a.id)).toEqual(["b1"]);
    expect(raw.trees).toEqual([]);
  });
});

describe("projectDb: список проектов", () => {
  it("loadProjectSummaries отдаёт счётчики без содержимого, свежие сверху", async () => {
    const db = await freshDb();
    await db.saveProject(
      makeProject({ id: "old", updatedAt: "2024-01-01T00:00:00Z" }),
    );
    await db.saveProject(
      makeProject({
        id: "new",
        updatedAt: "2024-02-01T00:00:00Z",
        attachments: [attachment("a1"), attachment("a2")],
        projectTreeSource: { rootName: "repo", nodes: [], fileCount: 0 },
      }),
    );

    const summaries = await db.loadProjectSummaries();

    expect(summaries.map((s) => s.id)).toEqual(["new", "old"]);
    expect(summaries[0]).toMatchObject({
      fileCount: 1,
      attachmentCount: 2,
      hasTree: true,
    });
    expect(summaries[1]).toMatchObject({ attachmentCount: 0, hasTree: false });
    expect(summaries[0]).not.toHaveProperty("attachments");
  });
});

describe("projectDb: initializeActiveProject", () => {
  it("создаёт и сохраняет новый проект, если база пуста", async () => {
    const db = await freshDb();
    const result = await db.initializeActiveProject();

    expect(result.name).toBe("Проект без названия");
    expect(result.files).toHaveLength(1);
    expect(await db.loadProject(result.id)).toEqual(result);
  });

  it("возвращает самый свежий проект целиком", async () => {
    const db = await freshDb();
    await db.saveProject(
      makeProject({ id: "old", updatedAt: "2024-01-01T00:00:00Z" }),
    );
    await db.saveProject(
      makeProject({
        id: "new",
        updatedAt: "2024-02-01T00:00:00Z",
        attachments: [attachment("a1")],
      }),
    );

    const result = await db.initializeActiveProject();
    expect(result.id).toBe("new");
    expect(result.attachments.map((a) => a.id)).toEqual(["a1"]);
    expect(await db.loadProjectSummaries()).toHaveLength(2);
  });

  it("открывает последний открытый проект, даже если он не самый свежий", async () => {
    const db = await freshDb();
    await db.saveProject(
      makeProject({ id: "old", updatedAt: "2024-01-01T00:00:00Z" }),
    );
    await db.saveProject(
      makeProject({ id: "new", updatedAt: "2024-02-01T00:00:00Z" }),
    );

    expect((await db.initializeActiveProject("old")).id).toBe("old");
  });

  it("если последнего открытого больше нет, берёт самый свежий", async () => {
    const db = await freshDb();
    await db.saveProject(
      makeProject({ id: "new", updatedAt: "2024-02-01T00:00:00Z" }),
    );

    expect((await db.initializeActiveProject("deleted")).id).toBe("new");
  });

  it("создаёт проект в памяти, если база недоступна", async () => {
    const db = await freshDb();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.indexedDB = {
      open: () => {
        throw new Error("DB Error");
      },
    } as unknown as IDBFactory;

    const result = await db.initializeActiveProject();

    expect(result.name).toBe("Проект без названия");
    spy.mockRestore();
  });
});

describe("projectDb: миграция v1 → v2", () => {
  async function seedV1(projects: Project[]) {
    const db = await openDB(DB_NAME, 1, {
      upgrade(database) {
        database.createObjectStore("projects", { keyPath: "id" });
      },
    });
    for (const project of projects) {
      await db.put("projects", project);
    }
    db.close();
  }

  it("раскладывает старые проекты по хранилищам без потерь", async () => {
    const legacy = makeProject({
      attachments: [attachment("a2"), attachment("a1")],
      githubConfig: {
        owner: "me",
        repo: "repo",
        branch: "main",
        token: "ghp_secret",
      },
      projectTreeSource: {
        rootName: "repo",
        nodes: [githubNode("README.md", "ghp_secret")],
        fileCount: 1,
      },
    });
    await seedV1([legacy, makeProject({ id: "p2", name: "Second" })]);

    const db = await freshDb();
    const loaded = await db.loadProject("p1");

    expect(loaded?.attachments).toEqual(legacy.attachments);
    expect(loaded?.files).toEqual(legacy.files);
    expect(loaded?.githubConfig).toEqual(legacy.githubConfig);
    expect(loaded?.projectTreeSource?.nodes[0].githubRef).toEqual({
      owner: "me",
      repo: "repo",
      branch: "main",
    });
    expect((await db.loadProject("p2"))?.name).toBe("Second");

    const raw = await rawStores();
    expect(raw.projects.every((p) => !("attachments" in p))).toBe(true);
    expect(JSON.stringify(raw.trees)).not.toContain("ghp_secret");
  });
});

describe("utf8ByteLength", () => {
  it("считает байты как TextEncoder", async () => {
    const db = await freshDb();
    for (const text of [
      "",
      "abc",
      "привет",
      "日本語",
      "emoji 😀 and 𝄞",
      "mixed é ü ж",
    ]) {
      expect(db.utf8ByteLength(text)).toBe(
        new TextEncoder().encode(text).length,
      );
    }
  });
});

describe("независимые вкладки", () => {
  it("устаревший снимок не затирает соседний промпт при последовательных записях", async () => {
    const db = await freshDb();
    const initial = makeProject();
    initial.files.push({ ...initial.files[0], name: "B", id: "b" });
    await db.saveProject(initial);
    const a = (await db.loadProject(initial.id))!;
    const b = (await db.loadProject(initial.id))!;
    a.files = a.files.map((file, i) =>
      i === 0 ? { ...file, content: "A2" } : file,
    );
    await db.saveProject(a, db.SAVE_META);
    for (const content of ["B2", "B3"]) {
      b.files = b.files.map((file, i) =>
        i === 1 ? { ...file, content } : file,
      );
      await db.saveProject(b, db.SAVE_META);
    }
    expect(
      (await db.loadProject(initial.id))?.files.map((f) => f.content),
    ).toEqual(["A2", "B3"]);
  });
  it("при конфликте сохраняются оба текста", async () => {
    const db = await freshDb();
    const initial = makeProject();
    await db.saveProject(initial);
    const a = (await db.loadProject(initial.id))!;
    const b = (await db.loadProject(initial.id))!;
    await db.saveProject(
      { ...a, files: [{ ...a.files[0], content: "first" }] },
      db.SAVE_META,
    );
    await db.saveProject(
      { ...b, files: [{ ...b.files[0], content: "second" }] },
      db.SAVE_META,
    );
    const texts = (await db.loadProject(initial.id))!.files.map(
      (f) => f.content,
    );
    expect(texts.sort()).toEqual(["first", "second"]);
  });
});

describe("concurrent versions and counters", () => {
  const ver = (n: number, auto = false) => ({
    id: String(n),
    createdAt: new Date(n * 1000).toISOString(),
    content: String(n),
    auto,
  });
  it("merges individual deletions and additions by ID, preserving limits per kind", async () => {
    const db = await freshDb();
    const initial = makeProject({
      fileVersions: { f1: [ver(0), ver(1), ver(2)] },
    });
    await db.saveProject(initial);
    const a = (await db.loadProject(initial.id))!,
      b = (await db.loadProject(initial.id))!;
    a.fileVersions = { f1: [ver(0), ver(2), ver(3)] };
    b.fileVersions = { f1: [ver(0), ver(1), ver(4)] };
    await db.saveProject(a, db.SAVE_META);
    await db.saveProject(b, db.SAVE_META);
    expect(
      (await db.loadProject(initial.id))?.fileVersions?.f1.map((v) => v.id),
    ).toEqual(["0", "3", "4"]);
    const list = (start: number) =>
      Array.from({ length: 15 }, (_, i) => ver(start + i));
    a.fileVersions = { f1: [...a.fileVersions.f1, ...list(5), ver(90, true)] };
    b.fileVersions = { f1: [...b.fileVersions.f1, ...list(20), ver(91, true)] };
    await Promise.all([
      db.saveProject(a, db.SAVE_META),
      db.saveProject(b, db.SAVE_META),
    ]);
    const versions = (await db.loadProject(initial.id))!.fileVersions!.f1;
    expect(versions.filter((v) => !v.auto).map((v) => v.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => String(i + 15)),
    );
    expect(versions.filter((v) => v.auto).map((v) => v.id)).toEqual([
      "90",
      "91",
    ]);
  });
  it("allocates separate counters when concurrent writers add batches and one later deletes its files", async () => {
    const db = await freshDb();
    const initial = makeProject();
    await db.saveProject(initial);
    const a = (await db.loadProject(initial.id))!,
      b = (await db.loadProject(initial.id))!;
    for (const p of [a, b]) {
      const key = p === a ? "a" : "b";
      p.attachments = [
        { ...attachment(key), refNumber: 1 },
        { ...attachment("im-" + key), type: "image", refNumber: 1 },
      ];
      p.attachmentCounters = { FILE: 1, IMAGE: 1 };
    }
    await Promise.all(
      [a, b].map((p) =>
        db.saveProject(p, { attachments: { put: p.attachments } }),
      ),
    );
    const saved = (await db.loadProject(initial.id))!;
    expect(saved.attachments.map((f) => f.refNumber)).toEqual([1, 1, 2, 2]);
    expect(b.attachments.map((f) => f.refNumber)).toEqual([2, 2]);
    a.attachments = [];
    await db.saveProject(a, { attachments: { delete: ["a", "im-a"] } });
    expect((await db.loadProject(initial.id))?.attachmentCounters).toEqual({
      FILE: 2,
      IMAGE: 2,
    });
  });
});

it("does not interpret an autosave overlapping an attachment write as a removal", async () => {
  const db = await freshDb();
  const initial = makeProject();
  await db.saveProject(initial);
  const opened = (await db.loadProject(initial.id))!;
  const added = { ...attachment("added"), refNumber: 1 };
  const next = {
    ...opened,
    attachments: [added],
    attachmentCounters: { FILE: 1, IMAGE: 0 },
  };
  const writing = {
    ...opened,
    files: [{ ...opened.files[0], content: "typing" }],
  };
  await Promise.all([
    db.saveProject(next, { attachments: { put: [added] } }),
    db.saveProject(writing, db.SAVE_META),
  ]);
  const saved = (await db.loadProject(initial.id))!;
  expect(saved.files[0].content).toEqual("typing");
  expect(saved.attachments).toEqual([added]);
  expect(saved.attachmentCounters?.FILE).toBe(1);
});

it("does not mistake a new number for undo after an overlapping metadata save", async () => {
  const db = await freshDb();
  const initial = makeProject();
  await db.saveProject(initial);
  const a = (await db.loadProject(initial.id))!,
    b = (await db.loadProject(initial.id))!;
  const add = (p: Project, id: string) => {
    const file = { ...attachment(id), refNumber: 1 };
    return db.saveProject(
      { ...p, attachmentCounters: { FILE: 1, IMAGE: 0 }, attachments: [file] },
      { attachments: { put: [file] } },
    );
  };
  await add(a, "first");
  await Promise.all([
    db.saveProject({ ...b, name: "renamed" }, db.SAVE_META),
    add(b, "second"),
  ]);
  const result = (await db.loadProject(initial.id))!;
  expect(result.attachments.map((f) => f.refNumber)).toEqual([1, 2]);
  expect(result.name).toBe("renamed");
});
