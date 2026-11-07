import { cn } from "cn"
import ReactMarkdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"

/**
 * Every element styled with the theme's own tokens, so replies read the same in light and dark.
 * Wide tables and code scroll inside the message; links open in a new tab.
 */
const COMPONENTS: Components = {
  p: ({ node: _node, ...props }) => <p className="my-2 first:mt-0 last:mb-0" {...props} />,
  strong: ({ node: _node, ...props }) => <strong className="font-semibold" {...props} />,
  img: ({ node: _node, alt, ...props }) => (
    <img
      className="my-2 max-h-[32rem] w-auto max-w-full rounded-lg border"
      alt={alt ?? ""}
      loading="lazy"
      {...props}
    />
  ),
  a: ({ node: _node, children, ...props }) => (
    <a
      className="font-medium underline underline-offset-4 hover:opacity-80"
      target="_blank"
      rel="noreferrer"
      {...props}
    >
      {children}
    </a>
  ),
  ul: ({ node: _node, ...props }) => <ul className="my-2 list-disc space-y-1 pl-5" {...props} />,
  ol: ({ node: _node, ...props }) => <ol className="my-2 list-decimal space-y-1 pl-5" {...props} />,
  li: ({ node: _node, ...props }) => (
    <li className="pl-1 marker:text-muted-foreground" {...props} />
  ),
  h1: ({ node: _node, children, ...props }) => (
    <h3 className="mt-4 mb-2 text-base font-semibold" {...props}>
      {children}
    </h3>
  ),
  h2: ({ node: _node, children, ...props }) => (
    <h3 className="mt-4 mb-2 text-base font-semibold" {...props}>
      {children}
    </h3>
  ),
  h3: ({ node: _node, children, ...props }) => (
    <h4 className="mt-3 mb-1.5 font-semibold" {...props}>
      {children}
    </h4>
  ),
  h4: ({ node: _node, children, ...props }) => (
    <h4 className="mt-3 mb-1.5 font-semibold" {...props}>
      {children}
    </h4>
  ),
  blockquote: ({ node: _node, ...props }) => (
    <blockquote className="my-2 border-l-2 pl-3 text-muted-foreground" {...props} />
  ),
  hr: () => <hr className="my-4 border-border" />,
  code: ({ node: _node, className, ...props }) =>
    className ? (
      <code className={cn(className, "font-mono text-xs")} {...props} />
    ) : (
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em]" {...props} />
    ),
  pre: ({ node: _node, ...props }) => (
    <pre
      className="my-3 overflow-x-auto rounded-lg border bg-muted p-3 text-xs leading-relaxed"
      {...props}
    />
  ),
  table: ({ node: _node, ...props }) => (
    <div className="my-3 overflow-x-auto rounded-lg border">
      <table className="w-full border-collapse text-left text-sm" {...props} />
    </div>
  ),
  thead: ({ node: _node, ...props }) => <thead className="bg-muted/60" {...props} />,
  th: ({ node: _node, ...props }) => (
    <th className="border-b px-3 py-2 text-xs font-medium text-muted-foreground" {...props} />
  ),
  td: ({ node: _node, ...props }) => (
    <td className="border-b px-3 py-2 align-top [tr:last-child>&]:border-b-0" {...props} />
  ),
}

const PLUGINS = [remarkGfm]

/** A model's reply as GitHub-flavoured markdown. Raw HTML in the text is not rendered. */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="text-sm leading-relaxed break-words text-foreground">
      <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  )
}
