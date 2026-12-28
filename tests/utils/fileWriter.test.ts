// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";

import {
  guardedWrite,
  prepareWrite,
  planFolderWrite,
  readFolderFile,
  writeFolderFile,
  type PlanInput,
} from "../../src/utils/fileWriter";

/** In-memory stub File System Access: папка с файлами и подпапками. */
class StubFileHandle {
  content = "";
  async getFile(): Promise<File> {
    return new File([this.content], "stub");
  }
  createWritable = async () => ({
    write: async (data: string) => {
      this.content = String(data);
    },
    close: async () => {},
    abort: async () => {},
  });
}

class StubDirectory {
  dirs = new Map<string, StubDirectory>();
  files = new Map<string, StubFileHandle>();
  constructor(public name: string) {}

  async getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<StubDirectory> {
    if (!this.dirs.has(name)) {
      if (!options?.create) {
        throw new DOMException("not found", "NotFoundError");
      }
      this.dirs.set(name, new StubDirectory(name));
    }
    return this.dirs.get(name)!;
  }

  async getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<StubFileHandle> {
    if (!this.files.has(name)) {
      if (!options?.create) {
        throw new DOMException("not found", "NotFoundError");
      }
      this.files.set(name, new StubFileHandle());
    }
    return this.files.get(name)!;
  }

  seed(path: string, content: string) {
    const parts = path.split("/");
    const nested: StubDirectory[] = [];
    for (const part of parts.slice(0, -1)) {
      const child = nested.at(-1) ?? this;
      nested.push(child.dirs.get(part) ?? new StubDirectory(part));
    }
    for (let i = 0; i < nested.length; i++) {
      const parent = i === 0 ? this : nested[i - 1];
      parent.dirs.set(parts[i], nested[i]);
    }
    const dir = nested.at(-1) ?? this;
    const handle = new StubFileHandle();
    handle.content = content;
    dir.files.set(parts.at(-1)!, handle);
  }
}

const asHandle = (stub: StubDirectory): FileSystemDirectoryHandle =>
  stub as unknown as FileSystemDirectoryHandle;

describe("fileWriter (10.5)", () => {
  it("план: новый, изменённый с размером правок, без изменений", async () => {
    const stub = new StubDirectory("demo");
    stub.seed("src/b.ts", "export const b = 1;\nold line");
    const files: PlanInput[] = [
      { name: "src/a.ts", code: "export const a = 1;" },
      { name: "src/b.ts", code: "export const b = 1;\nnew line" },
      { name: "src/c.ts", code: "same" },
    ];
    stub.seed("src/c.ts", "same");

    const plan = await planFolderWrite(asHandle(stub), files);
    expect(plan.map((p) => [p.path, p.status])).toEqual([
      ["src/a.ts", "new"],
      ["src/b.ts", "changed"],
      ["src/c.ts", "same"],
    ]);
    expect(plan[1].added).toBe(1);
    expect(plan[1].removed).toBe(1);
    expect(plan[0].status).toBe("new");
  });

  it("нормализует обратные слэши и ведущий слэш", async () => {
    const stub = new StubDirectory("demo");
    stub.seed("src/a.ts", "x");
    expect(await readFolderFile(asHandle(stub), "\\src\\a.ts")).toBe("x");
    expect(await readFolderFile(asHandle(stub), "/src/a.ts")).toBe("x");
    expect(await readFolderFile(asHandle(stub), "missing.ts")).toBeNull();
  });

  it("writeFolderFile создаёт вложенные каталоги и пишет содержимое", async () => {
    const stub = new StubDirectory("demo");
    await writeFolderFile(asHandle(stub), "src/lib/deep/note.md", "# hello");
    expect(await readFolderFile(asHandle(stub), "src/lib/deep/note.md")).toBe(
      "# hello",
    );
    // Перезапись того же файла.
    await writeFolderFile(asHandle(stub), "src/lib/deep/note.md", "# v2");
    expect(await readFolderFile(asHandle(stub), "src/lib/deep/note.md")).toBe(
      "# v2",
    );
  });

  it("пустой путь отклоняется", async () => {
    const stub = new StubDirectory("demo");
    await expect(writeFolderFile(asHandle(stub), "", "x")).rejects.toThrow();
  });
});

it("refuses a stale write and protects later edits during rollback", async () => {
  const dir = asHandle(new StubDirectory("demo"));
  await writeFolderFile(dir, "a.txt", "old");
  const [item] = await planFolderWrite(dir, [{ name: "a.txt", code: "new" }]);
  await guardedWrite(dir, item);
  await guardedWrite(dir, item, true);
  expect(await readFolderFile(dir, "a.txt")).toBe("old");
  await writeFolderFile(dir, "a.txt", "external");
  await expect(guardedWrite(dir, item)).rejects.toThrow();
  await expect(guardedWrite(dir, item, true)).rejects.toThrow();
  expect(await readFolderFile(dir, "a.txt")).toBe("external");
});

it("isolates unreadable files and allows refreshing the comparison", async () => {
  const stub = new StubDirectory("demo");
  stub.seed("bad", "before\0binary");
  const dir = asHandle(stub);
  const items = [
    { name: "bad", code: "one" },
    { name: "good", code: "two" },
  ];
  const [bad, good] = await planFolderWrite(dir, items);
  expect(bad.status).toBe("conflict");
  await expect(guardedWrite(dir, bad)).rejects.toThrow();
  await guardedWrite(dir, good);
  expect(await readFolderFile(dir, "good")).toBe("two");
  stub.seed("bad", "fixed");
  expect((await planFolderWrite(dir, items)).map((i) => i.status)).toEqual([
    "changed",
    "same",
  ]);
});

describe("подготовка записи и откат", () => {
  it.each(["", " \r\n", "\uFEFF"])(
    "не создаёт новый пустой файл (%j)",
    async (code) => {
      const dir = asHandle(new StubDirectory("demo"));
      const [item] = await planFolderWrite(dir, [{ name: "new.txt", code }]);
      expect(prepareWrite(item)).toBeNull();
      await expect(
        guardedWrite(dir, item, false, { allowClear: true }),
      ).rejects.toThrow();
      expect(await readFolderFile(dir, item.path)).toBeNull();
    },
  );

  it("не очищает существующий файл без явного согласия", async () => {
    const dir = asHandle(new StubDirectory("demo"));
    await writeFolderFile(dir, "main", "original");
    const [item] = await planFolderWrite(dir, [{ name: "main", code: "" }]);
    await expect(guardedWrite(dir, item)).rejects.toThrow();
    expect(await readFolderFile(dir, item.path)).toBe("original");
    await guardedWrite(dir, item, false, { allowClear: true });
    expect(await readFolderFile(dir, item.path)).toBe("");
    await guardedWrite(dir, item, true);
    expect(await readFolderFile(dir, item.path)).toBe("original");
  });

  it("сохраняет BOM, CRLF и отсутствие финального переноса при частичной замене и откате", async () => {
    const dir = asHandle(new StubDirectory("demo"));
    const original = "\uFEFFheader\r\none\r\nmiddle\r\ntwo";
    await writeFolderFile(dir, "main", original);
    const [file] = await planFolderWrite(dir, [
      { name: "main", code: "\uFEFFheader\r\n1\r\nmiddle\r\n2" },
    ]);
    const changes = file.blocks.filter((block) => block.selected);
    expect(changes).toHaveLength(2);
    changes[1].selected = false;
    const result = prepareWrite(file)!;
    expect(result).toMatchObject({
      added: 1,
      removed: 1,
      content: "\uFEFFheader\r\n1\r\nmiddle\r\ntwo",
    });
    await guardedWrite(dir, result);
    await guardedWrite(dir, result, true);
    expect(
      (await planFolderWrite(dir, [{ name: "main", code: original }]))[0]
        .status,
    ).toBe("same");
    changes[0].selected = false;
    expect(prepareWrite(file)).toBeNull();
  });

  it("блокирует совпадающие после нормализации пути", async () => {
    const dir = asHandle(new StubDirectory("demo"));
    const plan = await planFolderWrite(dir, [
      { name: "/src/a", code: "A" },
      { name: "src\\a", code: "B" },
    ]);
    expect(plan).toHaveLength(1);
    expect(plan[0].status).toBe("conflict");
    expect(prepareWrite(plan[0])).toBeNull();
    await expect(guardedWrite(dir, plan[0])).rejects.toThrow();
  });
});

it("не маскирует отказ в чтении под новый файл", async () => {
  const stub = new StubDirectory("demo");
  stub.seed("a", "old");
  stub.files.get("a")!.getFile = async () => {
    throw new DOMException("denied", "NotAllowedError");
  };
  const [item] = await planFolderWrite(asHandle(stub), [
    { name: "a", code: "new" },
  ]);
  expect(item.status).toBe("conflict");
  expect(prepareWrite(item)).toBeNull();
  expect(stub.files.get("a")!.content).toBe("old");
});

it("прерывает поток при сбое записи и оставляет оригинал", async () => {
  const stub = new StubDirectory("demo");
  stub.seed("a", "old");
  let aborted = false;
  stub.files.get("a")!.createWritable = async () => ({
    write: async () => {
      throw new Error("quota");
    },
    close: async () => {
      throw new Error("unexpected close");
    },
    abort: async () => {
      aborted = true;
    },
  });
  const dir = asHandle(stub);
  await expect(writeFolderFile(dir, "a", "new")).rejects.toThrow("quota");
  expect(aborted).toBe(true);
  expect(await readFolderFile(dir, "a")).toBe("old");
});
