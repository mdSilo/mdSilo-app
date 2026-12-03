import {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef,
  ReactNode,
  memo,
} from "react";
import TreeNodeElement from "./TreeNodeElement";

export type TreeNode = {
  id: string;
  labelNode: ReactNode;
  showArrow?: boolean;
  toIndent?: boolean;
  children?: TreeNode[];
};

export type FlattenedTreeNode = {
  id: string;
  labelNode: ReactNode;
  showArrow?: boolean;
  toIndent?: boolean;
  hasChildren: boolean;
  depth: number;
  collapsed: boolean;
};

type Props = {
  data: TreeNode[];
  className?: string;
  collapseAll?: boolean;
  collapseIds?: string[];
};

const EMPTY_IDS: string[] = [];

function Tree(props: Props) {
  const {
    data,
    className,
    collapseAll = false,
    collapseIds = EMPTY_IDS,
  } = props;
  const [closedNodeIds, setClosedNodeIds] = useState<string[]>(() =>
    collapseAll ? data.map((node) => node.id) : [...collapseIds],
  );
  const lastCollapseIdsRef = useRef<string[]>(collapseIds);

  const onNodeClick = useCallback((node: FlattenedTreeNode) => {
    setClosedNodeIds((prev) =>
      node.collapsed
        ? prev.filter((id) => id !== node.id)
        : prev.includes(node.id)
          ? prev
          : [...prev, node.id],
    );
  }, []);

  // change state only when collapseIds prop actually changes, without mutating it
  useEffect(() => {
    if (collapseIds !== lastCollapseIdsRef.current) {
      lastCollapseIdsRef.current = collapseIds;
      if (collapseIds.length > 0) {
        setClosedNodeIds([...collapseIds]);
      }
    }
  }, [collapseIds]);

  const flattenNode = useCallback(
    (node: TreeNode, depth: number, result: FlattenedTreeNode[]) => {
      const { id, labelNode, children, showArrow, toIndent } = node;
      const collapsed = closedNodeIds.includes(id);
      result.push({
        id,
        labelNode,
        showArrow: showArrow ?? true,
        toIndent: toIndent ?? true,
        hasChildren: (children ?? []).length > 0,
        depth,
        collapsed,
      });

      // collapse trigger:
      // if parent id in collapseIds, the children won't be flattened
      if (!collapsed && children) {
        for (const child of children) {
          flattenNode(child, depth + 1, result);
        }
      }
    },
    [closedNodeIds],
  );

  const flattenedData = useMemo(() => {
    const result: FlattenedTreeNode[] = [];
    for (const node of data) {
      flattenNode(node, 0, result);
    }
    return result;
  }, [data, flattenNode]);

  return (
    <div className={className}>
      {flattenedData.map((node, index) => (
        <TreeNodeElement
          key={`${node.id}-${node.depth}-${index}`}
          node={node}
          onClick={onNodeClick}
        />
      ))}
    </div>
  );
}

export default memo(Tree);
