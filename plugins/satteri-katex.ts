import katex, { type KatexOptions } from "katex";
import { defineMdastPlugin } from "satteri";

export function satteriKatex(options: KatexOptions = {}) {
  const render = (tex: string, displayMode: boolean) => ({
    // Insert KaTeX's output as HTML, not Markdown to parse a second time.
    type: "html" as const,
    value: katex.renderToString(tex, { output: "htmlAndMathml", ...options, displayMode }),
  });

  return defineMdastPlugin({
    name: "satteri-katex",
    math(node) {
      return render(node.value, true);
    },
    inlineMath(node) {
      return render(node.value, false);
    },
  });
}
