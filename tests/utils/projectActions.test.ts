import { describe, it, expect, vi, beforeEach } from "vitest";
import { get } from "svelte/store";

import {
  activeProject,
  openFileIds,
  activeFileId,
  previewFileId,
  selectedFileIds,
  selectedProjectFiles,
  previewFileFromTree,
  editorHtml,
  pendingSaveController,
} from "../../src/stores";

import {
  createPromptFile,
  renamePromptFile,
  deletePromptFile,
  deletePromptFiles,
  activatePromptFile,
  previewPromptFile,
  pinPromptFile,
  closePromptFileTab,
  addAttachmentsToProject,
  removeAttachmentFromProject,
  removeSelectedAttachmentsFromProject,
  duplicateProjectById,
  deletePromptFileWithUndo,
  removeAttachmentWithUndo,
  duplicatePromptFile,
  closeOtherTabs,
  activateAdjacentTab,
  movePromptFile,
  movePromptFileBy,
  moveTab,
  moveTabBy,
  setProjectDecisions,
  setProjectTreeSource,
} from "../../src/utils/projectActions";

import {
  saveProject,
  loadProject,
  checkProjectSize,
  calculateProjectSize,
} from "../../src/utils/projectDb";

// Оставляем импорт для использования ВНУТРИ самих тестов (в it-блоках)
import { PROJECT_SIZE_LIMIT } from "../../src/types";
import type { AttachedFile, Project, PromptFile } from "../../src/types";

// ИСПРАВЛЕНИЕ: Создаем переменную через vi.hoisted, чтобы она была доступна внутри vi.mock
const { MOCK_LIMIT } = vi.hoisted(() => ({ MOCK_LIMIT: 50 * 1024 * 1024 }));

vi.mock("../../src/utils/projectDb", async (importOriginal) => {
  const actual = await importOriginal<any>();

  return {
    ...actual,
    saveProject: vi.fn().mockResolvedValue(undefined),
    loadProject: vi.fn(),
    deleteProject: vi.fn(),
    loadAllProjects: vi.fn().mockResolvedValue([]),

    checkProjectSize: vi.fn().mockReturnValue({
      ok: true,
      size: 100,
      limit: MOCK_LIMIT, // Используем переменную из vi.hoisted
    }),

    calculateProjectSize: vi.fn().mockReturnValue(100),
  };
});

// Вопросы пользователю — через интерфейс решений (этап 15.1).
const decisions = {
  addAttachmentsAsMetadata: vi.fn(),
  saveTreeStructureOnly: vi.fn(),
  copyGithubToken: vi.fn(),
};

function promptFile(id: string, name: string, content = ""): PromptFile {
  const now = new Date().toISOString();

  return {
    id,
    name,
    content,
    createdAt: now,
    updatedAt: now,
  };
}

function makeProject(overrides: Partial<Project> = {}): Project {
  const now = new Date().toISOString();

  return {
    id: "project-1",
    name: "Test Project",
    files: [promptFile("file-1", "main.md", "hello")],
    attachments: [],
    totalSize: 100,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function attachment(overrides: Partial<AttachedFile> = {}): AttachedFile {
  return {
    id: "att-1",
    name: "notes.txt",
    size: 10,
    type: "text",
    content: "hello",
    ...overrides,
  };
}

function resetStores(): void {
  activeProject.set(null);
  openFileIds.set([]);
  activeFileId.set(null);
  previewFileId.set(null);
  selectedFileIds.set(new Set());
  selectedProjectFiles.set([]);
  previewFileFromTree.set(null);
  editorHtml.set("");
  pendingSaveController.set(null);
}

describe("projectActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStores();

    decisions.addAttachmentsAsMetadata.mockResolvedValue(true);
    decisions.saveTreeStructureOnly.mockResolvedValue(true);
    decisions.copyGithubToken.mockResolvedValue(true);
    setProjectDecisions(decisions);
    vi.mocked(saveProject).mockResolvedValue(undefined);

    vi.mocked(checkProjectSize).mockReturnValue({
      ok: true,
      size: 100,
      limit: PROJECT_SIZE_LIMIT,
    });

    vi.mocked(calculateProjectSize).mockReturnValue(100);
  });

  it.each([false, true])(
    "сохраняет дерево без содержимого только после согласия (%s)",
    async (confirmed) => {
      const project = makeProject();
      activeProject.set(project);
      vi.mocked(calculateProjectSize).mockReturnValue(PROJECT_SIZE_LIMIT - 1);
      decisions.saveTreeStructureOnly.mockResolvedValue(confirmed);
      const file = new File(["hello"], "notes.txt");

      const saved = await setProjectTreeSource({
        rootName: "folder",
        fileCount: 1,
        nodes: [
          {
            name: file.name,
            path: file.name,
            type: "file",
            children: [],
            fileRef: file,
          },
        ],
      });

      expect(decisions.saveTreeStructureOnly).toHaveBeenCalledOnce();
      expect(saved).toBe(confirmed);
      if (confirmed) {
        expect(saveProject).toHaveBeenCalledOnce();
        expect(get(activeProject)?.projectTreeSource?.nodes[0]).toMatchObject({
          path: "notes.txt",
          fileRef: undefined,
        });
      } else {
        expect(saveProject).not.toHaveBeenCalled();
        expect(get(activeProject)).toBe(project);
      }
    },
  );

  describe("импорт дерева", () => {
    function sourceFor(fileRef: File | FileSystemFileHandle) {
      return {
        rootName: "folder",
        fileCount: 1,
        nodes: [
          {
            name: "notes.txt",
            path: "notes.txt",
            type: "file" as const,
            children: [],
            fileRef,
          },
        ],
      };
    }

    it("отменяет замену дерева при ошибке чтения", async () => {
      const project = makeProject();
      activeProject.set(project);
      const brokenHandle: FileSystemFileHandle = {
        kind: "file",
        name: "notes.txt",
        createWritable: vi.fn(),
        isSameEntry: vi.fn(),
        getFile: async () => {
          throw new Error("read failure");
        },
      };
      await expect(
        setProjectTreeSource(sourceFor(brokenHandle)),
      ).rejects.toThrow("notes.txt");
      expect(saveProject).not.toHaveBeenCalled();
      expect(get(activeProject)).toBe(project);
    });

    it("не записывает дерево в другой проект", async () => {
      const project = makeProject({ id: "another-project" });
      activeProject.set(project);
      const source = sourceFor(new File(["hello"], "notes.txt"));
      await expect(
        setProjectTreeSource(source, { projectId: "original-project" }),
      ).rejects.toThrow("другой проект");
      expect(saveProject).not.toHaveBeenCalled();
      expect(get(activeProject)).toBe(project);
    });

    it("оставляет текущее дерево на экране при отказе записи в базу", async () => {
      const project = makeProject();
      activeProject.set(project);
      vi.mocked(saveProject).mockRejectedValueOnce(new Error("save failure"));
      const source = sourceFor(new File(["hello"], "notes.txt"));
      await expect(setProjectTreeSource(source)).rejects.toThrow(
        "save failure",
      );
      expect(get(activeProject)).toBe(project);
    });

    it("сохраняет независимую копию содержимого", async () => {
      activeProject.set(makeProject());
      const original = new File(["hello"], "notes.txt");
      await expect(setProjectTreeSource(sourceFor(original))).resolves.toBe(
        true,
      );
      const stored = get(activeProject)?.projectTreeSource?.nodes[0].fileRef;
      expect(stored).toBeInstanceOf(File);
      expect(stored).not.toBe(original);
      expect(await (stored as File).text()).toBe("hello");
    });
  });

  describe("createPromptFile", () => {
    it("создаёт файл, открывает его и делает активным", async () => {
      activeProject.set(makeProject());

      const newFileId = await createPromptFile("new-file.md");

      expect(newFileId).toBeTruthy();

      const project = get(activeProject);
      expect(project).toBeTruthy();
      expect(project!.files).toHaveLength(2);

      const createdFile = project!.files[project!.files.length - 1];
      expect(createdFile.id).toBe(newFileId);
      expect(createdFile.name).toBe("new-file.md");
      expect(createdFile.content).toBe("");

      expect(get(openFileIds)).toContain(newFileId);
      expect(get(activeFileId)).toBe(newFileId);
      expect(get(previewFileId)).toBeNull();

      expect(saveProject).toHaveBeenCalledTimes(1);
    });

    it("генерирует уникальное имя, если файл с таким именем уже есть", async () => {
      activeProject.set(
        makeProject({
          files: [promptFile("file-1", "prompt-1.md")],
        }),
      );

      await createPromptFile("prompt-1.md");

      const project = get(activeProject);
      const createdFile = project!.files[project!.files.length - 1];

      expect(createdFile.name).toBe("prompt-1 (2).md");
    });

    it("возвращает null, если нет активного проекта", async () => {
      const result = await createPromptFile("file.md");
      expect(result).toBeNull();
      expect(saveProject).not.toHaveBeenCalled();
    });
  });

  describe("renamePromptFile", () => {
    it("переименовывает файл и сохраняет проект", async () => {
      activeProject.set(makeProject());
      openFileIds.set(["file-1"]);
      activeFileId.set("file-1");

      const result = await renamePromptFile("file-1", "renamed.md");

      expect(result).toBe(true);

      const project = get(activeProject);
      expect(project!.files[0].name).toBe("renamed.md");
      expect(saveProject).toHaveBeenCalledTimes(1);
    });

    it("не сохраняет проект, если имя не изменилось", async () => {
      activeProject.set(makeProject());
      openFileIds.set(["file-1"]);
      activeFileId.set("file-1");

      const result = await renamePromptFile("file-1", "main.md");

      expect(result).toBe(true);
      expect(saveProject).not.toHaveBeenCalled();
    });

    it("возвращает false, если проект не найден", async () => {
      const result = await renamePromptFile("file-1", "new.md");
      expect(result).toBe(false);
      expect(saveProject).not.toHaveBeenCalled();
    });
  });

  describe("deletePromptFile", () => {
    it("при удалении последнего файла создаёт новый main.md", async () => {
      activeProject.set(
        makeProject({
          files: [promptFile("file-1", "only.md")],
        }),
      );

      openFileIds.set(["file-1"]);
      activeFileId.set("file-1");

      const result = await deletePromptFile("file-1");

      expect(result).toBe(true);

      const project = get(activeProject);
      expect(project!.files).toHaveLength(1);

      const newFile = project!.files[0];
      expect(newFile.id).not.toBe("file-1");
      expect(newFile.name).toBe("main");

      expect(get(openFileIds)).toEqual([newFile.id]);
      expect(get(activeFileId)).toBe(newFile.id);
      expect(get(previewFileId)).toBeNull();

      expect(saveProject).toHaveBeenCalledTimes(1);
    });

    it("удаляет один из нескольких файлов и выбирает соседнюю вкладку", async () => {
      activeProject.set(
        makeProject({
          files: [
            promptFile("f1", "one.md"),
            promptFile("f2", "two.md"),
            promptFile("f3", "three.md"),
          ],
        }),
      );

      openFileIds.set(["f1", "f2", "f3"]);
      activeFileId.set("f2");

      await deletePromptFile("f2");

      const project = get(activeProject);
      expect(project!.files.map((f) => f.id)).toEqual(["f1", "f3"]);

      expect(get(openFileIds)).toEqual(["f1", "f3"]);
      expect(get(activeFileId)).toBe("f3");
    });

    it("возвращает false, если файла нет в проекте", async () => {
      activeProject.set(makeProject());

      const result = await deletePromptFile("missing-id");

      expect(result).toBe(false);
      expect(saveProject).not.toHaveBeenCalled();
    });
  });

  describe("deletePromptFiles", () => {
    it("удаляет несколько файлов одним сохранением и переключает на соседнюю вкладку", async () => {
      activeProject.set(
        makeProject({
          files: [
            promptFile("f1", "one"),
            promptFile("f2", "two"),
            promptFile("f3", "three"),
            promptFile("f4", "four"),
          ],
        }),
      );
      openFileIds.set(["f1", "f2", "f3"]);
      activeFileId.set("f2");

      const result = await deletePromptFiles(["f2", "f3"]);

      expect(result).toBe(true);
      expect(saveProject).toHaveBeenCalledTimes(1);
      expect(get(activeProject)!.files.map((f) => f.id)).toEqual(["f1", "f4"]);
      expect(get(openFileIds)).toEqual(["f1"]);
      expect(get(activeFileId)).toBe("f1");
    });

    it("при удалении всех файлов создаёт пустой main", async () => {
      activeProject.set(
        makeProject({
          files: [promptFile("f1", "one"), promptFile("f2", "two")],
        }),
      );
      openFileIds.set(["f1", "f2"]);
      activeFileId.set("f1");

      await deletePromptFiles(["f1", "f2"]);

      const files = get(activeProject)!.files;
      expect(files).toHaveLength(1);
      expect(files[0].name).toBe("main");
      expect(get(activeFileId)).toBe(files[0].id);
      expect(get(openFileIds)).toEqual([files[0].id]);
    });

    it("ничего не делает, если таких файлов нет", async () => {
      activeProject.set(makeProject());

      expect(await deletePromptFiles(["missing"])).toBe(false);
      expect(saveProject).not.toHaveBeenCalled();
    });
  });

  describe("activatePromptFile", () => {
    it("делает файл активным", async () => {
      activeProject.set(
        makeProject({
          files: [promptFile("f1", "one.md"), promptFile("f2", "two.md")],
        }),
      );

      openFileIds.set(["f1", "f2"]);
      activeFileId.set("f1");

      await activatePromptFile("f2");

      expect(get(activeFileId)).toBe("f2");
    });

    it("ничего не делает, если файла нет в проекте", async () => {
      activeProject.set(makeProject());
      activeFileId.set("file-1");

      await activatePromptFile("missing");

      expect(get(activeFileId)).toBe("file-1");
    });
  });

  describe("previewPromptFile", () => {
    it("открывает файл в режиме предпросмотра, если он не закреплён", async () => {
      activeProject.set(
        makeProject({
          files: [promptFile("f1", "one.md"), promptFile("f2", "two.md")],
        }),
      );

      openFileIds.set(["f1"]);
      activeFileId.set("f1");

      await previewPromptFile("f2");

      expect(get(previewFileId)).toBe("f2");
      expect(get(activeFileId)).toBe("f2");
    });

    it("не устанавливает preview, если файл уже открыт", async () => {
      activeProject.set(
        makeProject({
          files: [promptFile("f1", "one.md"), promptFile("f2", "two.md")],
        }),
      );

      openFileIds.set(["f1", "f2"]);
      activeFileId.set("f1");

      await previewPromptFile("f2");

      expect(get(previewFileId)).toBeNull();
      expect(get(activeFileId)).toBe("f2");
    });

    it("при быстрых кликах побеждает последний, даже если его flush закончился раньше", async () => {
      activeProject.set(
        makeProject({
          files: [
            promptFile("f1", "one.md"),
            promptFile("f2", "two.md"),
            promptFile("f3", "three.md"),
          ],
        }),
      );
      openFileIds.set(["f1"]);
      activeFileId.set("f1");

      // Первый flush медленный (идёт сохранение), второй мгновенный.
      let releaseSlowFlush!: () => void;
      const slowFlush = new Promise<void>((resolve) => {
        releaseSlowFlush = resolve;
      });
      const flush = vi
        .fn<() => Promise<void>>()
        .mockReturnValueOnce(slowFlush)
        .mockResolvedValue(undefined);
      pendingSaveController.set({ flush });

      const firstClick = previewPromptFile("f2");
      const secondClick = previewPromptFile("f3");
      await secondClick;
      releaseSlowFlush();
      await firstClick;

      expect(get(activeFileId)).toBe("f3");
      expect(get(previewFileId)).toBe("f3");
    });
  });

  describe("pinPromptFile", () => {
    it("закрепляет файл во вкладках и снимает статус предпросмотра", async () => {
      activeProject.set(
        makeProject({
          files: [promptFile("f1", "one.md"), promptFile("f2", "two.md")],
        }),
      );

      openFileIds.set(["f1"]);
      previewFileId.set("f2");
      activeFileId.set("f2");

      await pinPromptFile("f2");

      expect(get(openFileIds)).toEqual(["f1", "f2"]);
      expect(get(previewFileId)).toBeNull();
      expect(get(activeFileId)).toBe("f2");
    });
  });

  describe("closePromptFileTab", () => {
    it("закрывает вкладку и активирует соседний файл", async () => {
      activeProject.set(
        makeProject({
          files: [
            promptFile("f1", "one.md"),
            promptFile("f2", "two.md"),
            promptFile("f3", "three.md"),
          ],
        }),
      );

      openFileIds.set(["f1", "f2", "f3"]);
      activeFileId.set("f2");

      await closePromptFileTab("f2");

      expect(get(openFileIds)).toEqual(["f1", "f3"]);
      expect(get(activeFileId)).toBe("f3");
    });

    it("корректно закрывает вкладку, которая находится в предпросмотре", async () => {
      activeProject.set(
        makeProject({
          files: [promptFile("f1", "one.md"), promptFile("f2", "two.md")],
        }),
      );

      openFileIds.set(["f1"]);
      previewFileId.set("f2");
      activeFileId.set("f2");

      await closePromptFileTab("f2");

      expect(get(previewFileId)).toBeNull();
      expect(get(activeFileId)).toBe("f1");
    });
  });

  describe("addAttachmentsToProject", () => {
    it("добавляет вложения в проект", async () => {
      activeProject.set(makeProject());

      const file = attachment();

      await addAttachmentsToProject([file]);

      const project = get(activeProject);
      expect(project!.attachments).toHaveLength(1);
      expect(project!.attachments[0]).toMatchObject({
        id: "att-1",
        name: "notes.txt",
        type: "text",
      });

      expect(saveProject).toHaveBeenCalledTimes(1);
    });

    it("при превышении лимита предлагает добавить файлы только как метаданные", async () => {
      activeProject.set(makeProject());

      vi.mocked(checkProjectSize)
        .mockReturnValueOnce({
          ok: false,
          size: PROJECT_SIZE_LIMIT + 1,
          limit: PROJECT_SIZE_LIMIT,
        })
        .mockReturnValueOnce({
          ok: true,
          size: 1200,
          limit: PROJECT_SIZE_LIMIT,
        });

      decisions.addAttachmentsAsMetadata.mockResolvedValueOnce(true);

      const file = attachment({
        content: "very large content",
      });

      await addAttachmentsToProject([file]);

      const project = get(activeProject);

      expect(decisions.addAttachmentsAsMetadata).toHaveBeenCalledTimes(1);
      expect(project!.attachments).toHaveLength(1);

      const savedAttachment = project!.attachments[0];
      expect(savedAttachment.content).toBeUndefined();
      expect(savedAttachment.dataUrl).toBeUndefined();
      expect(project!.totalSize).toBe(1200);

      expect(saveProject).toHaveBeenCalledTimes(1);
    });

    it("без зарегистрированных решений ответ — «нет»", async () => {
      setProjectDecisions(null);
      activeProject.set(makeProject());
      vi.mocked(checkProjectSize).mockReturnValueOnce({
        ok: false,
        size: PROJECT_SIZE_LIMIT + 1,
        limit: PROJECT_SIZE_LIMIT,
      });

      await expect(addAttachmentsToProject([attachment()])).rejects.toThrow();
      expect(saveProject).not.toHaveBeenCalled();
    });

    it("отменяет добавление вложений, если пользователь отказался", async () => {
      activeProject.set(makeProject());

      vi.mocked(checkProjectSize).mockReturnValueOnce({
        ok: false,
        size: PROJECT_SIZE_LIMIT + 1,
        limit: PROJECT_SIZE_LIMIT,
      });

      decisions.addAttachmentsAsMetadata.mockResolvedValueOnce(false);

      const file = attachment();

      await expect(addAttachmentsToProject([file])).rejects.toThrow(
        /Файлы не добавлены/,
      );

      const project = get(activeProject);
      expect(project!.attachments).toHaveLength(0);
      expect(saveProject).not.toHaveBeenCalled();
    });
  });

  describe("что именно пишется в базу", () => {
    it("добавление вложений пишет только новые вложения", async () => {
      activeProject.set(
        makeProject({ attachments: [attachment({ id: "old" })] }),
      );
      const added = attachment({ id: "new" });

      await addAttachmentsToProject([added]);

      expect(saveProject).toHaveBeenCalledWith(expect.anything(), {
        attachments: { put: [{ ...added, refNumber: 2 }] },
      });
    });

    it("удаление вложения удаляет только его", async () => {
      activeProject.set(
        makeProject({ attachments: [attachment({ id: "a1" })] }),
      );

      await removeAttachmentFromProject("a1");

      expect(saveProject).toHaveBeenCalledWith(expect.anything(), {
        attachments: { delete: new Set(["a1"]), put: [] },
      });
    });

    it("операции с промптами не трогают вложения и дерево", async () => {
      activeProject.set(makeProject());

      await createPromptFile("new.md");
      await renamePromptFile("file-1", "renamed.md");

      for (const call of vi.mocked(saveProject).mock.calls) {
        expect(call[1]).toEqual({});
      }
    });
  });

  describe("removeAttachmentFromProject", () => {
    it("удаляет вложение и убирает его из выбранных", async () => {
      activeProject.set(
        makeProject({
          attachments: [
            attachment({ id: "att-1", name: "one.txt" }),
            attachment({ id: "att-2", name: "two.txt" }),
          ],
        }),
      );

      selectedFileIds.set(new Set(["att-1", "att-2"]));

      await removeAttachmentFromProject("att-1");

      const project = get(activeProject);
      expect(project!.attachments).toHaveLength(1);
      expect(project!.attachments[0].id).toBe("att-2");

      const selected = get(selectedFileIds);
      expect(selected.has("att-1")).toBe(false);
      expect(selected.has("att-2")).toBe(true);

      expect(saveProject).toHaveBeenCalledTimes(1);
    });
  });

  describe("removeSelectedAttachmentsFromProject", () => {
    it("удаляет только выбранные вложения", async () => {
      activeProject.set(
        makeProject({
          attachments: [
            attachment({ id: "att-1", name: "one.txt" }),
            attachment({ id: "att-2", name: "two.txt" }),
          ],
        }),
      );

      selectedFileIds.set(new Set(["att-1"]));

      const deletedCount = await removeSelectedAttachmentsFromProject();

      expect(deletedCount).toBe(1);

      const project = get(activeProject);
      expect(project!.attachments).toHaveLength(1);
      expect(project!.attachments[0].id).toBe("att-2");

      const selected = get(selectedFileIds);
      expect(selected.size).toBe(0);

      expect(saveProject).toHaveBeenCalledTimes(1);
    });

    it("возвращает 0, если выбранных файлов нет", async () => {
      activeProject.set(
        makeProject({
          attachments: [attachment()],
        }),
      );

      selectedFileIds.set(new Set());

      const deletedCount = await removeSelectedAttachmentsFromProject();

      expect(deletedCount).toBe(0);
      expect(saveProject).not.toHaveBeenCalled();
    });
  });

  describe("duplicateProjectById", () => {
    const github = {
      owner: "me",
      repo: "repo",
      branch: "main",
      token: "ghp_secret",
    };

    function savedCopy(): Project {
      return vi.mocked(saveProject).mock.calls.at(-1)![0] as Project;
    }

    it("без согласия копирует настройки GitHub без токена", async () => {
      decisions.copyGithubToken.mockResolvedValue(false);
      activeProject.set(makeProject({ githubConfig: github }));

      await duplicateProjectById("project-1");

      expect(decisions.copyGithubToken).toHaveBeenCalledWith({
        repo: "me/repo",
      });
      expect(savedCopy().githubConfig).toEqual({
        owner: "me",
        repo: "repo",
        branch: "main",
      });
      expect(savedCopy().id).not.toBe("project-1");
    });

    it("с согласием копирует токен", async () => {
      decisions.copyGithubToken.mockResolvedValue(true);
      activeProject.set(makeProject({ githubConfig: github }));

      await duplicateProjectById("project-1");

      expect(savedCopy().githubConfig?.token).toBe("ghp_secret");
    });

    it("без токена ничего не спрашивает", async () => {
      activeProject.set(
        makeProject({
          githubConfig: { owner: "me", repo: "repo", branch: "main" },
        }),
      );

      await duplicateProjectById("project-1");

      expect(decisions.copyGithubToken).not.toHaveBeenCalled();
      expect(savedCopy().name).toBe("Test Project (копия)");
    });
  });

  describe("удаление с отменой", () => {
    it("отмена возвращает файл на место, во вкладки и делает активным", async () => {
      activeProject.set(
        makeProject({
          files: [
            promptFile("f1", "one"),
            promptFile("f2", "two"),
            promptFile("f3", "three"),
          ],
        }),
      );
      openFileIds.set(["f1", "f2", "f3"]);
      activeFileId.set("f2");

      const undo = await deletePromptFileWithUndo("f2");
      expect(get(activeProject)!.files.map((f) => f.id)).toEqual(["f1", "f3"]);

      await undo!();

      expect(get(activeProject)!.files.map((f) => f.id)).toEqual([
        "f1",
        "f2",
        "f3",
      ]);
      expect(get(openFileIds)).toEqual(["f1", "f2", "f3"]);
      expect(get(activeFileId)).toBe("f2");
    });

    it("отмена удаления последнего файла убирает созданный пустой main", async () => {
      activeProject.set(
        makeProject({ files: [promptFile("f1", "only", "<p>текст</p>")] }),
      );
      openFileIds.set(["f1"]);
      activeFileId.set("f1");

      const undo = await deletePromptFileWithUndo("f1");
      expect(get(activeProject)!.files[0].name).toBe("main");

      await undo!();

      expect(get(activeProject)!.files.map((f) => f.id)).toEqual(["f1"]);
      expect(get(activeFileId)).toBe("f1");
    });

    it("возвращает null, если файла нет", async () => {
      activeProject.set(makeProject());
      expect(await deletePromptFileWithUndo("missing")).toBeNull();
    });

    it("отмена возвращает вложение на место и восстанавливает выбор", async () => {
      const a = attachment({ id: "a" });
      const b = attachment({ id: "b" });
      const c = attachment({ id: "c" });
      activeProject.set(makeProject({ attachments: [a, b, c] }));
      selectedFileIds.set(new Set(["b"]));

      const undo = await removeAttachmentWithUndo("b");
      expect(get(selectedFileIds).has("b")).toBe(false);

      await undo!();

      expect(get(activeProject)!.attachments.map((f) => f.id)).toEqual([
        "a",
        "b",
        "c",
      ]);
      expect(get(selectedFileIds).has("b")).toBe(true);
      expect(saveProject).toHaveBeenLastCalledWith(expect.anything(), {
        attachments: { put: [{ ...b, refNumber: 2 }] },
      });
    });

    it("отмена после смены проекта восстанавливает файл в исходный проект через базу", async () => {
      const original = makeProject({
        id: "p-old",
        files: [promptFile("f1", "one"), promptFile("f2", "two")],
      });
      activeProject.set(original);
      const undo = await deletePromptFileWithUndo("f2");
      const afterDelete = get(activeProject)!;

      // Пользователь переключился на другой проект.
      activeProject.set(makeProject({ id: "p-new" }));
      vi.mocked(loadProject).mockResolvedValue(afterDelete);

      await undo!();

      const saved = vi.mocked(saveProject).mock.calls.at(-1)![0] as Project;
      expect(saved.id).toBe("p-old");
      expect(saved.files.map((f) => f.id)).toEqual(["f1", "f2"]);
      expect(get(activeProject)!.id).toBe("p-new");
    });
  });

  describe("действия контекстного меню и вкладок", () => {
    beforeEach(() => {
      activeProject.set(
        makeProject({
          files: [
            promptFile("f1", "one", "<p>1</p>"),
            promptFile("f2", "two"),
            promptFile("f3", "three"),
          ],
        }),
      );
      openFileIds.set(["f1", "f2"]);
      activeFileId.set("f1");
    });

    it("дублирует файл рядом с оригиналом и открывает копию справа", async () => {
      const id = await duplicatePromptFile("f1");

      const files = get(activeProject)!.files;
      expect(files.map((f) => f.name)).toEqual([
        "one",
        "one (копия)",
        "two",
        "three",
      ]);
      expect(files[1].content).toBe("<p>1</p>");
      expect(get(openFileIds)).toEqual(["f1", id, "f2"]);
      expect(get(activeFileId)).toBe(id);
    });

    it("закрывает остальные вкладки", async () => {
      previewFileId.set("f3");
      await closeOtherTabs("f2");

      expect(get(openFileIds)).toEqual(["f2"]);
      expect(get(previewFileId)).toBeNull();
      expect(get(activeFileId)).toBe("f2");
    });

    it("переключает вкладки по кругу, включая вкладку предпросмотра", async () => {
      previewFileId.set("f3");

      await activateAdjacentTab(1);
      expect(get(activeFileId)).toBe("f2");
      await activateAdjacentTab(1);
      expect(get(activeFileId)).toBe("f3");
      await activateAdjacentTab(1);
      expect(get(activeFileId)).toBe("f1");
      await activateAdjacentTab(-1);
      expect(get(activeFileId)).toBe("f3");
    });
  });

  describe("перестановка", () => {
    beforeEach(() => {
      activeProject.set(
        makeProject({
          files: [
            promptFile("f1", "one"),
            promptFile("f2", "two"),
            promptFile("f3", "three"),
          ],
        }),
      );
      openFileIds.set(["f1", "f2"]);
      activeFileId.set("f1");
    });

    it("порядок файлов в панели сохраняется в проект и не трогает вкладки", async () => {
      await movePromptFile("f3", "f1", "before");

      expect(get(activeProject)!.files.map((f) => f.id)).toEqual([
        "f3",
        "f1",
        "f2",
      ]);
      expect(saveProject).toHaveBeenCalledTimes(1);
      expect(get(openFileIds)).toEqual(["f1", "f2"]);
    });

    it("Alt+стрелка двигает файл на одну позицию; у края — ничего", async () => {
      await movePromptFileBy("f1", 1);
      expect(get(activeProject)!.files.map((f) => f.id)).toEqual([
        "f2",
        "f1",
        "f3",
      ]);

      vi.mocked(saveProject).mockClear();
      await movePromptFileBy("f2", -1);
      expect(saveProject).not.toHaveBeenCalled();
    });

    it("вкладки переставляются без записи в базу; вкладка предпросмотра закрепляется", async () => {
      previewFileId.set("f3");

      moveTab("f3", "f1", "before");

      expect(get(openFileIds)).toEqual(["f3", "f1", "f2"]);
      expect(get(previewFileId)).toBeNull();
      expect(saveProject).not.toHaveBeenCalled();

      moveTabBy("f3", 1);
      expect(get(openFileIds)).toEqual(["f1", "f3", "f2"]);
    });
  });
});
