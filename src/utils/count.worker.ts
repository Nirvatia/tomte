import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
self.onmessage = ({ data }) => {
  try {
    self.postMessage({
      id: data.id,
      n: countTokens(data.text, { disallowedSpecial: new Set() }),
    });
  } catch {
    self.postMessage({ id: data.id });
  }
};
