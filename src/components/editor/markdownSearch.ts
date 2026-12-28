import { writable } from "svelte/store";

// Search the actual draft, including Markdown syntax and pending whitespace.
export const markdownSearch = writable<{
  area: HTMLTextAreaElement;
  text: string;
  update: (text: string) => Promise<void>;
} | null>(null);
