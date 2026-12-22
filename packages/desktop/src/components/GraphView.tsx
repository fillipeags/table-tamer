import { ArrowSquareOutIcon, GraphIcon } from '@phosphor-icons/react';
import { Background, Controls, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, type Edge, type Node, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { useMemo } from 'react';
import type { Schema } from '../generated/Schema';
import { layoutAll, layoutAround, NODE_WIDTH } from '../lib/graph';
import { gridColumns, type GridColumn } from '../lib/values';
import { useLinks, useSchemas, type Link } from '../state/relations';
import { openTable, patchTab, type GraphTab, type Session } from '../state/store';
import { KindIcon } from './KindIcon';

const HEAD_HEIGHT = 34;
const LINE_HEIGHT = 24;
const PADDING = 8;
const SHOWN_COLUMNS = 8;

interface TableNode extends Node<{ name: string; count: number; columns: GridColumn[]; more: number }> {
  type: 'table';
}

const NODE_TYPES = { table: TableCard };

const NO_LINKS: Link[] = [];

export default function GraphView({ session, tab }: { session: Session; tab: GraphTab }) {
  const schemas = useSchemas(session);
  const links = useLinks(schemas) ?? NO_LINKS;
  // A table can go away between two refreshes
  const table = session.tables.some((item) => item.name === tab.table) ? tab.table : null;
  const choose = (name: string | null) => patchTab<GraphTab>(session.key, tab.id, { table: name });

  const { nodes, edges } = useMemo(() => {
    if (!schemas) return { nodes: [], edges: [] };
    const names = schemas.map((schema) => schema.tableName);
    const counts = new Map(session.tables.map((item) => [item.name, item.recordCount]));
    const shown = new Map(schemas.map((schema) => [schema.tableName, shownColumns(schema, names)]));
    const heightOf = (name: string) => {
      const { columns, more } = shown.get(name)!;
      return HEAD_HEIGHT + PADDING + (columns.length + (more > 0 ? 1 : 0)) * LINE_HEIGHT;
    };
    const at = table ? layoutAround(table, links, heightOf) : layoutAll(names, links, heightOf);
    const nodes = Object.entries(at).map(
      ([name, position]): TableNode => ({
        id: name,
        type: 'table',
        position,
        width: NODE_WIDTH,
        height: heightOf(name),
        selected: name === table,
        data: { name, count: counts.get(name) ?? 0, ...shown.get(name)! },
      }),
    );
    const edges = links
      .filter((link) => link.from in at && link.to in at)
      .map(
        (link): Edge => ({
          id: `${link.from} ${link.column}`,
          source: link.from,
          target: link.to,
          className: table && (link.from === table || link.to === table) ? 'near' : undefined,
        }),
      );
    return { nodes, edges };
  }, [schemas, links, session.tables, table]);

  return (
    <>
      <div className="tools">
        <div className="segments" role="tablist" aria-label="Tables shown">
          <button role="tab" aria-selected={table !== null} disabled={table === null} title={table === null ? 'Choose a table first' : undefined}>
            Related tables
          </button>
          <button role="tab" aria-selected={table === null} onClick={() => choose(null)}>
            All {session.tables.length}
          </button>
        </div>
        <span className="spacer" />
        {table && (
          <button className="btn" onClick={() => openTable(session.key, table)}>
            <ArrowSquareOutIcon /> Open {table}
          </button>
        )}
      </div>
      <section className="graph" aria-label="Schema graph">
        {schemas ? (
          <ReactFlowProvider key={table ?? ''}>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={NODE_TYPES}
              nodesDraggable={false}
              nodesFocusable={false}
              nodesConnectable={false}
              edgesFocusable={false}
              minZoom={0.05}
              fitView
              fitViewOptions={{ maxZoom: 1, padding: 0.15 }}
              onlyRenderVisibleElements={nodes.length > 60}
              onNodeClick={(_event, node) => choose(node.id)}
            >
              <Background gap={20} color="var(--line-strong)" />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable nodeColor={(node) => (node.selected ? 'var(--accent)' : 'var(--line-strong)')} />
            </ReactFlow>
          </ReactFlowProvider>
        ) : (
          <div className="empty">
            <GraphIcon />
            <span>{session.online ? 'Reading the tables' : 'The app is disconnected'}</span>
          </div>
        )}
      </section>
    </>
  );
}

/** The key and the links come first, because the lines are about them. */
function shownColumns(schema: Schema, tables: string[]) {
  const columns = gridColumns(schema.columns.map((column) => column.name), schema, tables);
  const main = columns.filter((column) => column.kind === 'key' || column.kind === 'link');
  const others = columns.filter((column) => !main.includes(column));
  const shown = [...main, ...others].slice(0, Math.max(SHOWN_COLUMNS, main.length));
  return { columns: shown, more: columns.length - shown.length };
}

function TableCard({ data, selected }: NodeProps<TableNode>) {
  const { name, count, columns, more } = data;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${name}, ${count.toLocaleString()} records`}
      className={`table-card${selected ? ' on' : ''}`}
      onKeyDown={(event) => (event.key === 'Enter' || event.key === ' ') && event.currentTarget.click()}
    >
      {/* A table is on the right of the ones it points to */}
      <Handle type="source" position={Position.Left} />
      <Handle type="target" position={Position.Right} />
      <header>
        <strong className="ellipsis">{name}</strong>
        <span className="dim">{count.toLocaleString()}</span>
      </header>
      {columns.map((column) => (
        <div key={column.name} className="mono">
          <KindIcon kind={column.kind} /> <span className="ellipsis">{column.name}</span>
        </div>
      ))}
      {more > 0 && <div className="dim">{more} more</div>}
    </div>
  );
}
