import type { CSSProperties, MouseEvent } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { isDesktop } from "../host/services/ipc";
import { useUIStore } from "../host/store";

marked.setOptions({ gfm: true, breaks: false });
const renderer = new marked.Renderer();
renderer.html = ({ text }) => text;
marked.use({ renderer });

export function renderMarkdown(source: string): string {
  const html = marked.parse(source, { async: false }) as string;
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ["h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "hr", "strong", "em", "del", "blockquote", "ul", "ol", "li", "pre", "code", "a", "table", "thead", "tbody", "tr", "th", "td", "img"],
    ALLOWED_ATTR: ["href", "title", "src", "alt", "width", "height", "colspan", "rowspan", "align"],
    ALLOW_DATA_ATTR: false,
  });
}

export function MarkdownView({ source, className = "", style }: { source: string; className?: string; style?: CSSProperties }) {
  const toast = useUIStore((state) => state.toast);
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as Element).closest("a");
    const href = anchor?.getAttribute("href");
    if (!anchor || !href || !/^(https?:\/\/|mailto:)/i.test(href)) return;
    event.preventDefault();
    if (!window.confirm(`要在系统浏览器中打开外部链接吗？\n\n${href}`)) return;
    const open = async () => {
      try {
        if (isDesktop) {
          const { openUrl } = await import("@tauri-apps/plugin-opener");
          await openUrl(href);
        } else {
          window.open(href, "_blank", "noopener,noreferrer");
        }
      } catch (error) {
        toast(`无法打开外部链接：${error instanceof Error ? error.message : String(error)}`);
      }
    };
    void open();
  };
  return <div className={`markdown-preview ${className}`} style={style} dangerouslySetInnerHTML={{ __html: renderMarkdown(source) }} onClick={onClick} />;
}
