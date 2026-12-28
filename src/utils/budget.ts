import { estimateTokens } from "./tokens";
import { writable } from "svelte/store";
import type { Assembly } from "./export/assembly";
let worker: Worker | undefined,
  id = 0;
const waiting = new Map<number, (value?: number) => void>();
export const summary = writable<Assembly | null>(null);
export const counting = writable(false);
export async function count(text: string, model: string) {
  if (model.startsWith("gpt-") && typeof Worker !== "undefined") {
    try {
      if (!worker) {
        worker = new Worker(new URL("./count.worker.ts", import.meta.url), {
          type: "module",
        });
        worker.onmessage = ({ data }) => waiting.get(data.id)?.(data.n);
        worker.onerror = () => {
          worker?.terminate();
          worker = undefined;
          for (const done of waiting.values()) done();
        };
      }
      const n = await new Promise<number | undefined>((resolve) => {
        const key = ++id;
        const timer = setTimeout(() => waiting.get(key)?.(), 15000);
        waiting.set(key, (n) => {
          clearTimeout(timer);
          waiting.delete(key);
          resolve(n);
        });
        worker!.postMessage({ id: key, text });
      });
      if (n !== undefined) return { used: n, exact: true };
    } catch {
      /* fall through to local estimate */
    }
  }
  return { used: estimateTokens(text), exact: false };
}
