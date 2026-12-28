import { translate } from "$lib/i18n";
import { notifyError } from "$lib/notify";
import { requestConfirm } from "../stores/confirm";
import { mask, excerpt } from "./redaction";
import { fillCopiedText } from "./templates";

// For direct copy commands without a full prompt review dialog. Keep the
// reviewed string unchanged between confirmation and the clipboard write.
export async function copyText(
  text: string,
  options: { fill?: boolean; message?: string; current?: () => boolean } = {},
) {
  try {
    if (options.fill) {
      const result = fillCopiedText(text);
      if (result.error) {
        notifyError(result.error);
        return false;
      }
      text = result.text;
    }
    const safe = mask(text);
    if (
      safe !== text &&
      !(await requestConfirm({
        message:
          (options.message ?? translate("studio.maskText")) +
          "\n\n" +
          excerpt(safe),
      }))
    )
      return false;
    if (options.current && !options.current()) return false;
    await navigator.clipboard.writeText(safe);
    return true;
  } catch {
    notifyError(translate("common.copyFailed"));
    return false;
  }
}
