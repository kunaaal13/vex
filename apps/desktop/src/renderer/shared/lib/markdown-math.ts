import type { Options } from "react-markdown"
import rehypeKatex from "rehype-katex"
import remarkMath from "remark-math"

/** Adds math only to authored markdown that may contain dollar-delimited notation. */
export function withMath(options: Options): Options {
  return {
    ...options,
    remarkPlugins: [...(options.remarkPlugins ?? []), [remarkMath, { singleDollarTextMath: true }]],
    rehypePlugins: [
      [rehypeKatex, { output: "htmlAndMathml", strict: false, throwOnError: false }],
      ...(options.rehypePlugins ?? []),
    ],
  }
}
