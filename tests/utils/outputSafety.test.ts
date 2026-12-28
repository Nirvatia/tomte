// @vitest-environment happy-dom
import { describe, expect, it, beforeEach } from "vitest";
import {
  assemble,
  mask,
  redactDocument,
} from "../../src/utils/export/assembly";
import { buildPreviewHtml } from "../../src/utils/preview";
import { activeProject } from "../../src/stores";
import { createEmptyProject } from "../../src/utils/projectDb";
import type { PromptContext } from "../../src/types";

const ctx: PromptContext = {
  paths: [],
  ids: [],
  variables: { task: { required: true, value: "", label: "Task" } },
};
beforeEach(() => activeProject.set(createEmptyProject()));
describe("redaction boundaries", () => {
  it.each([
    'password = "correct horse battery staple"',
    "secret: 'one two, three; four'",
    '{"api_key":"one \\"two\\" three"}',
    'token = "one\ntwo\nthree"',
    'password = "abc"',
  ])("hides the entire assignment value in %s", (value) => {
    const result = mask(value + "; next");
    expect(result).toContain("••••");
    expect(result).not.toMatch(/horse|two|three|four|abc/);
    expect(result).toContain("; next");
    expect(mask(result)).toBe(result);
  });
  it("keeps adjacent paragraphs, breaks, cells and formatting outside a match", async () => {
    const html =
      "<p>my to<strong>ken:</strong> example012</p><p><em>Another</em> line<br>password=before12<br>Keep</p><table><tr><td>token=hello11</td><td>Next</td></tr></table>";
    const result = await assemble(html, "md", ctx, true);
    expect(result.html).not.toMatch(/example012|before12|hello11/);
    expect(result.html).toContain("<em>Another</em>");
    expect(result.html).toContain("<br>Keep");
    expect(result.html).toContain("<td>Next</td>");
  });
  it("covers multiline private keys even across paragraphs", () => {
    const doc = new DOMParser().parseFromString(
      "<p>-----BEGIN PRIVATE KEY-----</p><p>secret-body</p><p>-----END PRIVATE KEY-----</p><p>Next</p>",
      "text/html",
    );
    expect(redactDocument(doc)).not.toContain("secret-body");
    expect(doc.body.textContent).toContain("Next");
  });
  it("does not merge separate paragraphs into a false positive", async () => {
    const result = await assemble(
      "<p>pass</p><p>word = something</p>",
      "md",
      ctx,
    );
    expect(result.issues.some((i) => i.secret)).toBe(false);
  });
  it("checks alt, title, source, and names of attached images without editing originals", async () => {
    const p = createEmptyProject();
    p.attachments = [
      {
        id: "im",
        name: "sk-FAKEKEY123456789.png",
        size: 5,
        type: "image",
        dataUrl: "data:image/png;base64,QQ==",
      },
    ];
    activeProject.set(p);
    const input =
      '<p><img alt="password=&quot;hidden caption here&quot;" title="sk-TEST1234567890" src="https://example.test/?token=hiddenvalue"></p>';
    const c = { ...ctx, ids: ["im"] };
    const a = await assemble(input, "md", c);
    expect(a.issues.some((i) => i.secret)).toBe(true);
    const b = await assemble(input, "md", c, true);
    expect(
      [b.html, b.markdown, buildPreviewHtml(b.html, b.files).html].join(""),
    ).not.toMatch(/hidden|caption|TEST123|FAKEKEY/);
    expect(p.attachments[0].name).toContain("FAKEKEY");
  });
  it("previews only masked text around a split formatted value", async () => {
    const html =
      '<p>Example password = "cor<b>rect horse</b> battery staple" end</p>';
    const a = await assemble(html, "md", ctx);
    const warnings = a.issues
      .filter((i) => i.secret)
      .map((i) => i.text)
      .join(" ");
    expect(warnings).toContain("Example");
    expect(warnings).not.toMatch(/horse|battery|staple/);
    const b = await assemble(html, "md", ctx, true);
    expect(b.markdown).not.toMatch(/horse|battery|staple/);
    expect(b.markdown).toContain("end");
  });
});
it("required placeholders block all formats even with masking enabled, optional ones only warn", async () => {
  for (const format of ["md", "docx", "png", "pdf", "docx-gost"] as const) {
    const a = await assemble(
      "<p>{{ta<b>sk}}</b> {{optional}}</p>",
      format,
      ctx,
      true,
    );
    expect(
      a.issues.some((i) => i.fatal && i.variable && i.text.includes("task")),
    ).toBe(true);
    expect(
      a.issues.some(
        (i) => !i.fatal && i.variable && i.text.includes("optional"),
      ),
    ).toBe(true);
  }
});

import { buildPromptsZip } from "../../src/utils/export/prompts";
import { unzipSync, strFromU8 } from "fflate";
it("validates the prompt being archived and masks its Markdown without changing optional variables", () => {
  const file = {
    id: "zip",
    name: "hello",
    context: structuredClone(ctx),
    createdAt: "",
    updatedAt: "",
    content: '<p>{{task}} {{optional}} password="first second third"</p>',
  };
  expect(() => buildPromptsZip([file])).toThrow("{{task}}");
  file.context.variables!.task.value = "done";
  const md = strFromU8(unzipSync(buildPromptsZip([file]))["hello.md"]);
  expect(md).toContain("done {{optional}}");
  expect(md).toContain("••••");
  expect(md).not.toContain("second");
});
it("handles more than one replacement per text node and across hard breaks", () => {
  const doc = new DOMParser().parseFromString(
    '<p>password="foo bar" then s<b>ecret = "one<br>two"</b> and token=hello123</p><p>intact</p>',
    "text/html",
  );
  const html = redactDocument(doc);
  expect(html).not.toMatch(/foo|bar|one|two|hello123/);
  expect(html.match(/••••/g)).toHaveLength(3);
  expect(html).toContain("intact");
});

it("never treats base64 inside embedded images as text to mask", async () => {
  const p = createEmptyProject();
  const dataUrl = "data:image/png;base64,ABAKIA12345678901234";
  p.attachments = [
    { id: "im", name: "img.png", size: 15, type: "image", dataUrl },
  ];
  activeProject.set(p);
  const input = '<img src="' + dataUrl + '" alt="logo">';
  const original = await assemble(input, "md", { ...ctx, ids: ["im"] });
  expect(original.issues.some((i) => i.secret)).toBe(false);
  const safe = await assemble(
    input + "<p>password=example123</p>",
    "md",
    { ...ctx, ids: ["im"] },
    true,
  );
  expect(safe.markdown.split(dataUrl)).toHaveLength(3);
  expect(safe.markdown).not.toContain("example123");
});
it("keeps template tokens and handles typographic quotes", () => {
  expect(mask("password={{ task }}")).toBe("password={{ task }}");
  expect(mask("password=«correct horse» next")).not.toContain("horse");
  expect(mask("password=“correct horse” next")).not.toContain("horse");
});
