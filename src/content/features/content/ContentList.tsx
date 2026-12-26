import clsx from "clsx";
import { EyeOff, FileText, Folder } from "lucide-react";
import { useId, useState } from "react";
import { ActivityDot } from "@/content/ActivityStatus";
import type { CoursePreferences } from "@/lib/storage";
import type { ContentNode, CourseSnapshot } from "@/lib/types";
import { hiddenIdsForCourse } from "../shared/preferences";
import { DisclosureMark, HiddenItemPanel } from "../shared/ui";
import { absoluteUrl } from "../shared/urls";

export function HiddenContentPanel({
  origin,
  preferences,
  snapshot,
  setContentHidden,
}: {
  origin: string;
  preferences: CoursePreferences;
  snapshot: CourseSnapshot;
  setContentHidden: (courseId: string, contentId: string, hidden: boolean) => void;
}) {
  const hiddenIds = hiddenIdsForCourse(preferences.hiddenContentIds, snapshot.course.id);
  const hiddenContent = flattenContent(snapshot.content).filter((node) =>
    hiddenIds.has(node.id),
  );

  if (hiddenContent.length === 0) {
    return null;
  }

  return (
    <HiddenItemPanel
      title="Hidden content"
      items={hiddenContent.map((node) => ({
        id: node.id,
        title: node.title,
        url: node.downloadUrl || node.url,
      }))}
      origin={origin}
      onRestore={(id) => setContentHidden(snapshot.course.id, id, false)}
    />
  );
}

export function ContentList({
  origin,
  nodes,
  onHide,
  depth = 0,
}: {
  origin: string;
  nodes: ContentNode[];
  onHide?: (node: ContentNode) => void;
  depth?: number;
}) {
  if (!nodes.length) {
    return <p className="mute">No content modules published.</p>;
  }

  return (
    <ul className={clsx("content-list", depth > 0 && "nested")}>
      {nodes.map((node) => (
        <ContentItem
          key={node.id}
          origin={origin}
          node={node}
          depth={depth}
          onHide={onHide}
        />
      ))}
    </ul>
  );
}

export function ContentItem({
  origin,
  node,
  depth,
  onHide,
}: {
  origin: string;
  node: ContentNode;
  depth: number;
  onHide?: (node: ContentNode) => void;
}) {
  const [open, setOpen] = useState(depth === 0);
  const contentId = useId();
  const hasChildren = (node.children?.length ?? 0) > 0;

  if (node.type === "topic" || !hasChildren) {
    return (
      <li>
        <div className="content-row">
          <a
            className="content-link"
            href={absoluteUrl(origin, node.downloadUrl || node.url)}
            target="_blank"
            rel="noreferrer"
          >
            <FileText size={12} />
            <span><ActivityDot title={node.title} url={node.url} courseId={node.courseId} />{node.title}</span>
          </a>
          {onHide && (
            <button
              className="row-action-button row-hover-action"
              type="button"
              aria-label={`Hide ${node.title}`}
              title="Hide content"
              onClick={() => onHide(node)}
            >
              <EyeOff size={13} />
            </button>
          )}
        </div>
      </li>
    );
  }

  return (
    <li>
      <div className="content-row">
        <button
          className="content-toggle"
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((current) => !current)}
        >
          <DisclosureMark open={open} />
          <Folder size={12} />
          <span>{node.title}</span>
        </button>
        {onHide && (
          <button
            className="row-action-button row-hover-action"
            type="button"
            aria-label={`Hide ${node.title}`}
            title="Hide content"
            onClick={() => onHide(node)}
          >
            <EyeOff size={13} />
          </button>
        )}
      </div>
      <div id={contentId} hidden={!open}>
      {open && node.children && (
        <ContentList
          origin={origin}
          nodes={node.children}
          depth={depth + 1}
          onHide={onHide}
        />
      )}
      </div>
    </li>
  );
}

export function filterContentNodes(nodes: ContentNode[], hiddenIds: Set<string>): ContentNode[] {
  return nodes
    .filter((node) => !hiddenIds.has(node.id))
    .map((node) => ({
      ...node,
      children: node.children ? filterContentNodes(node.children, hiddenIds) : [],
    }));
}

export function flattenContent(nodes: ContentNode[]): ContentNode[] {
  return nodes.flatMap((node) => [
    node,
    ...(node.children ? flattenContent(node.children) : []),
  ]);
}

export function countContent(nodes: ContentNode[]): number {
  let total = 0;
  for (const node of nodes) {
    total += 1;
    if (node.children) {
      total += countContent(node.children);
    }
  }
  return total;
}
