import type { ExportFile } from "../../types";
import { resolveExportLabel } from "../files";

/** Отдаёт браузеру файл на скачивание. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function createExportContainer(html: string): HTMLDivElement {
  const container = document.createElement("div");
  container.style.cssText = `
    position: absolute;
    left: -10000px;
    top: 0;
    width: 794px;
    background: #ffffff;
    z-index: -9999;
  `;
  // export-preview переопределяет CSS-переменные темы на светлую палитру:
  // тёмный текст на белом фоне, читаемые таблицы и блоки кода.
  container.innerHTML = `
    <div class="export-preview" style="padding: 40px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; line-height: 1.6; font-size: 14px;">
      <div class="preview-content max-w-none">${html}</div>
    </div>
  `;
  document.body.appendChild(container);
  return container;
}

export function removeContainer(container: HTMLDivElement): void {
  if (document.body.contains(container)) {
    document.body.removeChild(container);
  }
}

export async function waitForImages(container: HTMLElement): Promise<void> {
  const images = Array.from(container.querySelectorAll("img"));
  const promises = images.map((img) => {
    if (img.complete) return Promise.resolve();
    return new Promise<void>((resolve) => {
      img.onload = () => resolve();
      img.onerror = () => resolve();
    });
  });
  await Promise.all(promises);
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Подпись файла в экспорте: «FILE_2: notes.md», а для файлов без метки — просто имя. */
export function exportTitle(file: ExportFile, files: ExportFile[]): string {
  const label = resolveExportLabel(file, files);
  return label ? `${label}: ${file.name}` : file.name;
}

// Both Word and PDF need the logical grid (covered slots included) and
// relative column widths, even when the first row contains merged cells.
export function tableGrid(table: HTMLTableElement) {
  const rows = Array.from(table.rows);
  const grid: (HTMLTableCellElement | null)[][] = rows.map(() => []);
  rows.forEach((row, y) => {
    let x = 0;
    for (const cell of Array.from(row.cells)) {
      while (grid[y][x] !== undefined) x++;
      for (let i = y; i < Math.min(rows.length, y + (cell.rowSpan || 1)); i++)
        for (let j = x; j < x + cell.colSpan; j++) grid[i][j] = null;
      grid[y][x] = cell;
      x += cell.colSpan;
    }
  });
  const count = grid.reduce((m, r) => Math.max(m, r.length), 0);
  const cols = Array.from(
    table.querySelectorAll<HTMLTableColElement>(":scope > colgroup > col"),
  );
  const widths = Array.from(
    { length: count },
    (_, i) => parseFloat(cols[i]?.style.width) || 0,
  );
  const remaining = widths.filter((w) => !w).length;
  const known = widths.reduce((a, b) => a + b, 0);
  const fallback = remaining ? Math.max(50, (700 - known) / remaining) : 0;
  const total = known + remaining * fallback;
  return { grid, widths: widths.map((w) => (100 * (w || fallback)) / total) };
}
